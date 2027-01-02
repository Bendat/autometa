// Fixtures at run time: one store per scope instance, lazy creation on first read, one instance per record per store,
// and teardown when the scope ends, last in first out (E3, D-69, D-79, D-80).
//
// A store is the scope: a scenario's, a feature file's, a virtual user's, a worker's, the run's. The records a node declares are keys into
// it. The executor decides which stores a world can reach (a worker hook reaches the worker's and the run's), and this
// file enforces what that means: a fixture reads only fixtures of its own scope or a wider one.
import { AsyncLocalStorage } from "node:async_hooks";

import { redact } from "@autometa/env";
import type { HookKind } from "@autometa/events";

import {
  SuiteTreeError,
  cleanupAfterEnd,
  fixtureAbandoned,
  fixtureFailed,
  fixtureNotReady,
  fixtureNotVisible,
  invalid,
  readsShadowedFixture,
  runValueNotData,
  scopeEnded,
  scopeViolation,
} from "./errors";
import { wideEnough } from "./fixtures";
import { firstNonData, freezeData } from "./run-data";
import { originsOn, withTeardownOrigins, type TeardownOrigin } from "./teardown-failure";
import { inTeardownOf } from "./teardown-progress";
import { wordsIn } from "./words";
import type { FixtureRecord, FixtureView, LaterFixture } from "./registry";
import type { RuntimeScope } from "./types";

/** A cleanup, the label of which names it in a failure. */
export interface Teardown {
  readonly label: string;
  readonly fn: () => unknown;
  /** The fixture whose cleanups these are, when they are a fixture's. */
  readonly fixture?: string;
}

/** The hook each scope ends in: what a failed cleanup that is no fixture's is said under. */
const ENDS_IN: Record<RuntimeScope, { readonly name: string; readonly hook: HookKind }> = {
  run: { name: "AfterRun", hook: "afterRun" },
  worker: { name: "AfterAll", hook: "afterAll" },
  vu: { name: "AfterAll", hook: "afterAll" },
  feature: { name: "AfterFeature", hook: "afterFeature" },
  scenario: { name: "After", hook: "afterScenario" },
};

type Instance =
  | { readonly state: "creating" }
  | { readonly state: "pending"; readonly promise: Promise<unknown> }
  | { readonly state: "ready"; readonly value: unknown }
  | { readonly state: "failed"; readonly error: unknown };

/** How long `end()` waits for a fixture that is still being created before it gives up on it, unless the store says otherwise. */
export const DEFAULT_SETTLE_GRACE_MS = 2_000;

/** The most failures of undoing failed builds one scope keeps to report. */
const MAX_UNDO_ERRORS = 10;

/**
 * The fixtures of one scope instance, and what to undo when it ends. `teardowns` may be shared with something that
 * already owns a list of cleanups (a scenario's `cleanup.add`), so both run last in first out, in one order.
 *
 * A scope is open, then ending (its teardowns run: they can still read the fixtures that are ready, which is how a
 * cleanup uses the client it cleans up with), then ended (nothing is read, nothing is registered).
 */
export class ScopeStore {
  readonly scope: RuntimeScope;
  /** In words, for messages: `scenario "Add milk"`, `the worker`. */
  readonly label: string;
  readonly teardowns: Teardown[];
  /** Aborts when the scope starts to end: what a factory is given as its `signal`, so it belongs to the scope, not to the step that read it. */
  readonly signal: AbortSignal;
  private readonly instances = new Map<FixtureRecord, Instance>();
  private readonly abandoned = new Set<FixtureRecord>();
  /** For each fixture still being created: what its factory registered with `cleanup.add` so far, to close if it is abandoned. */
  private readonly opened = new Map<FixtureRecord, () => Promise<void>>();
  /** For each fixture whose factory is done and registered cleanups: the teardown that undoes them. */
  private readonly built = new Map<FixtureRecord, Teardown>();
  /** What failed while a failed build was undone, to report when the scope ends. */
  private readonly undoErrors: Error[] = [];
  private readonly controller = new AbortController();
  private readonly graceMs: number;
  private phase: "open" | "ending" | "ended" = "open";
  private finishing: Promise<void> | undefined;

  constructor(
    scope: RuntimeScope,
    label: string = scope,
    teardowns: Teardown[] = [],
    graceMs: number = DEFAULT_SETTLE_GRACE_MS,
    /** The virtual user whose scope this is, for a `vu` scope. */
    private readonly virtualUser?: string
  ) {
    this.scope = scope;
    this.label = label;
    this.teardowns = teardowns;
    this.graceMs = graceMs;
    this.signal = this.controller.signal;
  }

  /** True once the teardowns have run: nothing can be read or registered any more. */
  get ended(): boolean {
    return this.phase === "ended";
  }

  /** True while the teardowns run: a fixture that is ready can be read, nothing new is created. */
  get ending(): boolean {
    return this.phase === "ending";
  }

  /** True when `record` cannot be created or read here any more: the scope ended, or is ending and the record is not ready. */
  closedTo(record: FixtureRecord): boolean {
    if (this.phase === "open") {
      return false;
    }
    const known = this.instances.get(record);
    return this.phase === "ended" || (known?.state !== "ready" && known?.state !== "failed");
  }

  /** True when `end()` gave up on this fixture while it was still being created. */
  abandonedRecord(record: FixtureRecord): boolean {
    return this.abandoned.has(record);
  }

  /** Remembers how to close what a factory that is still running has opened. */
  trackOpened(record: FixtureRecord, close: () => Promise<void>): void {
    this.opened.set(record, close);
  }

  untrackOpened(record: FixtureRecord): void {
    this.opened.delete(record);
  }

  get(record: FixtureRecord): Instance | undefined {
    return this.instances.get(record);
  }

  set(record: FixtureRecord, instance: Instance): void {
    this.instances.set(record, instance);
  }

  /** Forgets an instance, so the next read creates it again. With `instance`, only when it is still that one. */
  forget(record: FixtureRecord, instance?: Instance): void {
    if (instance === undefined || this.instances.get(record) === instance) {
      this.instances.delete(record);
    }
  }

  /**
   * What the fixtures created so far registered, to run when the scope ends. A cleanup registered once the scope
   * ended cannot run, so it is refused (AM2516) instead of being lost: the resource it would close is still open.
   */
  addTeardown(label: string, fn: () => unknown, fixture?: string): Teardown {
    if (typeof fn !== "function") {
      throw invalid(`cleanup.add("${label}", fn) needs a function as its second argument.`);
    }
    if (this.phase === "ended") {
      throw cleanupAfterEnd(label, this.scope);
    }
    const teardown = { label, fn, ...(fixture === undefined ? {} : { fixture }) };
    this.teardowns.push(teardown);
    return teardown;
  }

  /** Remembers which teardown undoes what `record`'s factory opened. */
  trackBuilt(record: FixtureRecord, teardown: Teardown): void {
    this.built.set(record, teardown);
  }

  /**
   * Undoes what the factories that failed had opened, the last registered first, and forgets them, so the next read
   * builds each again: what a virtual user does between its iterations (PF15). What fails here is reported at the end.
   */
  async retryFailed(): Promise<void> {
    if (this.phase !== "open") {
      return;
    }
    const opened = new Set<Teardown>();
    for (const [record, instance] of this.instances) {
      if (instance.state === "failed") {
        this.instances.delete(record);
        const teardown = this.built.get(record);
        this.built.delete(record);
        if (teardown !== undefined) {
          opened.add(teardown);
        }
      }
    }
    if (opened.size === 0) {
      return;
    }
    // In the order they were registered, so they are undone the last first; the array is shared, so it is kept.
    const undo = this.teardowns.filter((teardown) => opened.has(teardown));
    this.teardowns.splice(0, this.teardowns.length, ...this.teardowns.filter((teardown) => !opened.has(teardown)));
    // Kept short: a factory that fails in every iteration of a long load says the same thing each time.
    const errors = await unwindAll(undo, this.originOf);
    this.undoErrors.push(...errors.slice(0, MAX_UNDO_ERRORS - this.undoErrors.length));
  }

  /** What a failed cleanup of this scope was: `thrown` is what it said, `error` the report of it with its label. */
  private readonly originOf: OriginOf = (fixture, thrown, error) => ({
    ...(fixture !== undefined && this.scope !== "scenario"
      ? { kind: "fixture", name: fixture, scope: this.scope, error: thrown }
      : { kind: "hook", ...ENDS_IN[this.scope], error }),
    ...(this.virtualUser === undefined ? {} : { virtualUser: this.virtualUser }),
  });

  /**
   * Ends the scope: aborts its `signal`, waits a bounded time for fixtures still being created, then undoes what the
   * scope holds, last in first out. Every teardown runs; the ones that failed are reported together afterwards, with the
   * fixtures that never finished and were abandoned. Ending twice shares the one ending.
   */
  end(): Promise<void> {
    if (this.phase === "ended") {
      return Promise.resolve();
    }
    this.finishing ??= this.finish();
    return this.finishing;
  }

  private async finish(): Promise<void> {
    this.phase = "ending";
    this.controller.abort();
    const pending = [...this.instances].flatMap(([record, instance]) =>
      instance.state === "pending" ? [{ record, promise: instance.promise }] : []
    );
    const stuck = await waitFor(pending, this.graceMs);
    for (const { record } of stuck) {
      this.abandoned.add(record);
    }
    // What an abandoned factory opened before it hung is undone first: it is the newest thing the scope holds.
    const abandonedErrors: unknown[] = [];
    const described = (name: string, error: unknown): Error => {
      const failure = error instanceof Error ? error : new Error(String(error));
      return withTeardownOrigins(failure, [this.originOf(name, failure.message, failure.message)]) as Error;
    };
    for (const { record } of [...stuck].reverse()) {
      const close = this.opened.get(record);
      this.opened.delete(record);
      try {
        await close?.();
      } catch (error) {
        abandonedErrors.push(described(record.name, error));
      }
    }
    const errors = await unwindAll(this.teardowns, this.originOf, () => {
      // Sealed in the same turn as the last teardown ran: a later `cleanup.add` is refused, never dropped.
      this.phase = "ended";
      this.instances.clear();
    });
    raise([
      ...this.undoErrors,
      ...(abandonedErrors as Error[]),
      ...errors,
      ...stuck.map(({ record }) => described(record.name, fixtureAbandoned(record.name, record.scope, this.graceMs))),
    ]);
  }
}

/** Waits for the promises to settle, for at most `ms`; the ones still pending after that are returned. */
async function waitFor<T extends { promise: Promise<unknown> }>(pending: readonly T[], ms: number): Promise<T[]> {
  if (pending.length === 0) {
    return [];
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled = new Set<T>();
  const all = Promise.allSettled(pending.map((entry) => entry.promise.then(() => settled.add(entry), () => settled.add(entry))));
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([all, timeout]);
  } finally {
    clearTimeout(timer);
  }
  return pending.filter((entry) => !settled.has(entry));
}

/** Says what a failed cleanup was, for the error that reports it to carry. */
type OriginOf = (fixture: string | undefined, thrown: string, error: string) => TeardownOrigin;

/** Runs the teardowns last in first out, all of them, and returns the failures. `drained` is called when none is left. */
async function unwindAll(teardowns: Teardown[], originOf?: OriginOf, drained?: () => void): Promise<Error[]> {
  const errors: Error[] = [];
  for (let entry = teardowns.pop(); entry; entry = teardowns.pop()) {
    try {
      // A fixture's cleanups are its own: a watched tear-down says which fixture it is in (D-228).
      const { fn, fixture } = entry;
      await (fixture !== undefined ? inTeardownOf({ kind: "fixture", name: fixture }, fn) : fn());
    } catch (error) {
      const thrown = error instanceof Error ? error.message : String(error);
      const failure = new Error(`cleanup "${entry.label}" failed: ${thrown}`);
      errors.push(originOf ? (withTeardownOrigins(failure, [originOf(entry.fixture, thrown, failure.message)]) as Error) : failure);
    }
  }
  drained?.();
  return errors;
}

/** Runs the teardowns, and throws the failures together. */
async function unwind(teardowns: Teardown[]): Promise<void> {
  raise(await unwindAll(teardowns));
}

/** Throws the failures as one error: the message of a single failure, or a list of them. */
function raise(errors: readonly Error[]): void {
  if (errors.length === 0) {
    return;
  }
  if (errors.length === 1) {
    throw errors[0];
  }
  const combined = new Error(`${errors.length} cleanups failed:\n${errors.map((error) => `  - ${error.message}`).join("\n")}`);
  // What this one scope failed at, each thing once: a scope is one virtual user, or one process.
  const origins = new Map(errors.flatMap((error) => originsOn(error) ?? []).map((origin) => [JSON.stringify(origin), origin]));
  throw origins.size === 0 ? combined : withTeardownOrigins(combined, [...origins.values()]);
}

/** Who is reading a fixture, in words, and at which scope: a step, a hook, or another fixture. */
export interface Reader {
  readonly label: string;
  readonly scope: RuntimeScope;
}

/** What a read needs from the world it happens in. */
export interface FixtureContext {
  /** The store of a scope this world can reach. Only a scope at least as wide as the reader's is ever asked for. */
  store(scope: RuntimeScope): ScopeStore;
  /**
   * The world a factory receives: `env`, `log`, `ensure` and the rest, for the scope the fixture lives in, with the
   * fixtures it reads (`surface`, which carries the scope rule) and the `cleanup` to give it, which registers a
   * teardown for the fixture on its own scope.
   */
  world(
    record: FixtureRecord,
    surface: FixtureSurface,
    cleanup: { add(label: string, fn: () => unknown): void },
    /** The signal of the fixture's own scope: it aborts when that scope ends, not when the step that read the fixture ends. */
    signal: AbortSignal
  ): object;
  /**
   * A run fixture's value from the process that holds the run, where this one does not (a standalone worker, D-147 item 4).
   * With it, no run fixture's factory runs here, and nothing it reads is created for it.
   */
  readonly remote?: (record: FixtureRecord) => Promise<unknown>;
}

/** How this world gets a fixture from another process, when `record` is one it does not build itself. */
const remoteOf = (context: FixtureContext, record: FixtureRecord): FixtureContext["remote"] =>
  record.scope === "run" ? context.remote : undefined;

/** The part of a factory's world that is fixtures: `app`, and the package fixtures that sit at the top. */
export interface FixtureSurface {
  readonly app: object;
  readonly top: object;
  /** `world.ready(name)`: creates the fixture if need be, waits for it, and resolves with its value (D-106). */
  readonly ready: (name: string) => Promise<unknown>;
}

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  (typeof value === "object" || typeof value === "function") && value !== null && typeof (value as { then?: unknown }).then === "function";

const describeRecord = (record: FixtureRecord): string => `the fixture "${record.name}"`;

const check = (record: FixtureRecord, reader: Reader): void => {
  if (!wideEnough(record.scope, reader.scope)) {
    throw scopeViolation(reader.label, reader.scope, record.name, record.scope, record.node);
  }
};

/**
 * What a fixture registered with `cleanup.add` while its factory ran is undone as one step, when the fixture is
 * done being created: so it is undone before the fixtures it read (created, and so registered, earlier) wherever in
 * the factory the call was made. Registered afterwards, a cleanup joins the scope's own list.
 */
interface Group {
  readonly teardowns: Teardown[];
  closed: boolean;
}

function closeGroup(store: ScopeStore, record: FixtureRecord, group: Group): void {
  if (group.closed) {
    return;
  }
  group.closed = true;
  store.untrackOpened(record);
  if (group.teardowns.length === 0) {
    return;
  }
  if (store.ended || store.abandonedRecord(record)) {
    // The scope stopped waiting for this fixture before it finished, and has already closed what the factory had
    // registered by then: what it registered since is closed now. Nobody is waiting for the result, so a failure is
    // reported as a process warning, the way the event dispatcher reports a listener that failed.
    unwind(group.teardowns).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error);
      // Nothing wraps this path in `redacting` (no step or hook is running), so a registered secret is masked here.
      process.emitWarning(
        redact(`The ${record.scope}-scoped fixture "${record.name}" finished after its scope ended, and closing what it opened failed: ${reason}`),
        { code: "AM2515" }
      );
    });
    return;
  }
  store.trackBuilt(record, store.addTeardown(`fixture "${record.name}"`, () => unwind(group.teardowns), record.name));
}

/**
 * An AM2517 a factory threw says a dependency was not ready yet, which is a fact about the moment of the read, not about
 * the fixture: it is not kept, so the next read (once the dependency is ready) creates the fixture again.
 */
const isNotReady = (cause: unknown): boolean => cause instanceof SuiteTreeError && cause.code === "AM2517";

/**
 * What a fixture holds once its factory is done. A `run` fixture's value is data (D-155): checked, so that anything else is
 * AM2535 (the fixture's failure, whoever reads it), and frozen. What the factory opened with `cleanup.add` is still closed.
 */
function valueOf(record: FixtureRecord, produced: unknown): unknown {
  if (record.scope !== "run") {
    return produced;
  }
  const problem = firstNonData(produced, record.name);
  if (problem !== undefined) {
    throw runValueNotData(record.name, record.node, problem);
  }
  return freezeData(produced);
}

/** Settles a fixture's instance from what its factory returned. */
function settle(store: ScopeStore, record: FixtureRecord, group: Group, produced: unknown): unknown {
  if (isThenable(produced)) {
    const promise = Promise.resolve(produced).then(
      (resolved) => {
        closeGroup(store, record, group);
        try {
          const value = valueOf(record, resolved);
          store.set(record, { state: "ready", value });
          return value;
        } catch (cause) {
          const error = failed(record, cause);
          store.set(record, { state: "failed", error });
          throw error;
        }
      },
      (cause: unknown) => {
        closeGroup(store, record, group);
        const error = failed(record, cause);
        const current = store.get(record);
        if (isNotReady(cause)) {
          if (current?.state === "pending" && current.promise === promise) {
            store.forget(record, current);
          }
        } else {
          store.set(record, { state: "failed", error });
        }
        throw error;
      }
    );
    // Observed here: a read that never comes back to it must not become an unhandled rejection.
    promise.catch(() => undefined);
    store.set(record, { state: "pending", promise });
    store.trackOpened(record, () => unwind(group.teardowns));
    return promise;
  }
  closeGroup(store, record, group);
  // A value that is not data throws here: the caller keeps it as the fixture's failure.
  const value = valueOf(record, produced);
  store.set(record, { state: "ready", value });
  return value;
}

/** What a failure of the factory is: an AM-coded error of this package says what it says; anything else is the fixture's. */
const failed = (record: FixtureRecord, cause: unknown): unknown =>
  cause instanceof SuiteTreeError ? cause : fixtureFailed(record.name, record.scope, record.node, cause);

/** A factory that was called and has not finished: returned, or, when it returned a promise, settled. */
export interface FactoryRun {
  readonly record: FixtureRecord;
  done: boolean;
}

/** The factory a call belongs to follows the call's async context, as an invocation does: an asynchronous factory keeps it across its awaits. */
const factoryRuns = new AsyncLocalStorage<FactoryRun>();

/**
 * The factory this code runs in, when one is running: what `current()` and the state handles ask before they answer for
 * the step (D-107). A factory is not a step: the step's world would let it read what its own world refuses. Once the
 * factory is done, a callback it left behind is no longer the factory's.
 */
export const runningFactory = (): FactoryRun | undefined => {
  const run = factoryRuns.getStore();
  return run === undefined || run.done ? undefined : run;
};

/**
 * A run fixture read where the run is not: asked of the run's process, then checked and frozen here as it arrives, as a
 * value built here is. It is pending until it arrives, so it is read as an asynchronous fixture is (D-106). A failure is
 * the one the run's process made, kept as it is: the factory failed there, and every reader is told the same thing.
 */
function fetchFixture(remote: (record: FixtureRecord) => Promise<unknown>, record: FixtureRecord, store: ScopeStore): Promise<unknown> {
  const promise = Promise.resolve()
    .then(() => remote(record))
    .then((value) => valueOf(record, value))
    .then(
      (value) => {
        store.set(record, { state: "ready", value });
        return value;
      },
      (error: unknown) => {
        store.set(record, { state: "failed", error });
        throw error;
      }
    );
  promise.catch(() => undefined);
  store.set(record, { state: "pending", promise });
  return promise;
}

/** Calls the factory with its world. A throw is the fixture's failure, kept so every later read says the same thing. */
function produce(context: FixtureContext, record: FixtureRecord, store: ScopeStore): unknown {
  const remote = remoteOf(context, record);
  if (remote !== undefined) {
    return fetchFixture(remote, record, store);
  }
  const surface = fixtureSurface(context, record.view, { label: describeRecord(record), scope: record.scope }, record.later, record);
  const group: Group = { teardowns: [], closed: false };
  const cleanup = {
    add: (label: string, fn: () => unknown): void => {
      if (typeof fn !== "function") {
        throw invalid(`cleanup.add("${label}", fn) needs a function as its second argument.`);
      }
      if (group.closed) {
        store.addTeardown(label, fn);
      } else {
        group.teardowns.push({ label, fn });
      }
    },
  };
  let run: FactoryRun | undefined;
  try {
    store.set(record, { state: "creating" });
    const world = context.world(record, surface, cleanup, store.signal);
    const started: FactoryRun = { record, done: false };
    run = started;
    // A thenable is made a promise once, here, and shared: a thenable of the user's own may do its work in `then` (a
    // query builder does), so calling its `then` twice would do the work twice. It is made one inside the run, so
    // that work is the factory's too and is refused what the factory is refused.
    const produced = factoryRuns.run(started, () => {
      const returned = record.factory(world);
      return isThenable(returned) ? Promise.resolve(returned) : returned;
    });
    const finish = (): void => {
      started.done = true;
    };
    if (produced instanceof Promise) {
      // Before `settle` attaches its own: the factory is done by the time anybody who waited for it goes on.
      produced.then(finish, finish);
    } else {
      finish();
    }
    return settle(store, record, group, produced);
  } catch (cause) {
    if (run !== undefined) {
      run.done = true;
    }
    closeGroup(store, record, group);
    const error = failed(record, cause);
    if (isNotReady(cause)) {
      store.forget(record);
    } else {
      store.set(record, { state: "failed", error });
    }
    throw error;
  }
}

/**
 * Reads a fixture, creating it on the first read in its scope (synchronously: a factory that returns a promise is
 * awaited by {@link prepare} before the code that names it runs, and is an AM2517 here when it was not; `ready` is the
 * read that waits).
 */
export function readFixture(context: FixtureContext, record: FixtureRecord, reader: Reader): unknown {
  check(record, reader);
  const store = context.store(record.scope);
  if (store.closedTo(record)) {
    throw scopeEnded(reader.label, record.name, record.scope);
  }
  const known = store.get(record);
  switch (known?.state) {
    case "ready":
      return known.value;
    case "failed":
      throw known.error;
    case "creating":
      throw fixtureNotVisible(reader.label, record.name, "which is still being created: a fixture cannot read itself.");
    case "pending":
      throw fixtureNotReady(reader.label, record.name, remoteOf(context, record) !== undefined);
    default: {
      const produced = produce(context, record, store);
      if (store.get(record)?.state === "pending") {
        // The creation went on without an await point to hold it: the fixture was started, and is read once it is ready.
        throw fixtureNotReady(reader.label, record.name, remoteOf(context, record) !== undefined);
      }
      return produced;
    }
  }
}

export { wordsIn };

/**
 * The fixtures of `view` that `source` names, at a scope its reader may read: what to wait for before the code runs.
 * It reads the text, so it can over-name (a variable called like a fixture): a fixture it names and the code never
 * reads is created for nothing, and one it cannot see (read through a helper) is created on the read, if it can be.
 * What it over-names is not promised, and differs between compilers (D-106): only a read of `app.name` or a destructured
 * key is waited for.
 */
export function namedFixtures(source: (...args: never[]) => unknown, view: FixtureView, reader: Reader): FixtureRecord[] {
  const words = wordsIn(source);
  const found: FixtureRecord[] = [];
  for (const space of [view.app, view.top]) {
    for (const [name, record] of space) {
      if (words.has(name) && wideEnough(record.scope, reader.scope)) {
        found.push(record);
      }
    }
  }
  return found;
}

/**
 * Creates and waits for the fixtures `source` names, and those their own factories name, so the read that follows
 * finds them ready (D-79: a factory sees only what it declared against). A failure surfaces on the read, not here.
 */
export async function prepare(
  context: FixtureContext,
  source: (...args: never[]) => unknown,
  view: FixtureView,
  reader: Reader
): Promise<void> {
  for (const record of namedFixtures(source, view, reader)) {
    await ensure(context, record, reader).catch(() => undefined);
  }
}

export function resolveFixture(context: FixtureContext, record: FixtureRecord, reader: Reader): Promise<unknown> {
  return ensure(context, record, reader);
}

async function ensure(context: FixtureContext, record: FixtureRecord, reader: Reader): Promise<unknown> {
  check(record, reader);
  const store = context.store(record.scope);
  if (store.closedTo(record)) {
    throw scopeEnded(reader.label, record.name, record.scope);
  }
  const known = store.get(record);
  if (known?.state === "ready") {
    return known.value;
  }
  if (known?.state === "failed") {
    throw known.error;
  }
  if (known?.state === "pending") {
    return known.promise;
  }
  if (known?.state === "creating") {
    throw fixtureNotVisible(reader.label, record.name, "which is still being created: a fixture cannot read itself.");
  }
  // What its factory names comes first, so the factory finds it ready (and an asynchronous dependency can be awaited).
  // A factory that runs in another process reads nothing here.
  const own: Reader = { label: describeRecord(record), scope: record.scope };
  const dependencies = remoteOf(context, record) !== undefined ? [] : (record.reads ?? namedFixtures(record.factory, record.view, own));
  for (const dependency of dependencies) {
    await ensure(context, dependency, own).catch(() => undefined);
  }
  // The scope may have ended, or another caller may have started (or failed) this fixture, while the dependencies were awaited.
  if (store.closedTo(record)) {
    throw scopeEnded(reader.label, record.name, record.scope);
  }
  const again = store.get(record);
  if (again?.state === "ready") {
    return again.value;
  }
  if (again?.state === "failed") {
    throw again.error;
  }
  if (again?.state === "pending") {
    return again.promise;
  }
  return produce(context, record, store);
}

/**
 * The fixtures of `view` as a world carries them: `app` for your own, and the package fixtures that sit at the top of the
 * world. Each is a getter that creates the fixture on the first read. A name this node declares in the reader's own layer
 * or a later one (`later`) is a getter that says so, instead of `undefined` (D-81).
 */
export function fixtureSurface(
  context: FixtureContext,
  view: FixtureView,
  reader: Reader,
  later: ReadonlyMap<string, LaterFixture> = new Map(),
  owner?: FixtureRecord
): FixtureSurface {
  const app = {};
  const top = {};
  const define = (target: object, name: string, get: () => unknown): void => {
    // Not enumerable: spreading or printing a world must not build every fixture it can reach.
    Object.defineProperty(target, name, { enumerable: false, configurable: false, get });
  };
  // D-85: the inherited value of a name the factory's own layer overrides is not what its author means to read.
  const read = (name: string, record: FixtureRecord): unknown => {
    if (owner?.shadowed.has(name)) {
      throw readsShadowedFixture(reader.label, name, owner.node, owner.layer);
    }
    return readFixture(context, record, reader);
  };
  for (const [name, record] of view.app) {
    define(app, name, () => read(name, record));
  }
  for (const [name, record] of view.top) {
    define(top, name, () => read(name, record));
  }
  const declaredLater = (layer: number): string =>
    `which this node declares in layer ${layer + 1}: a factory reads the fixtures its node inherits and those of the layers above its own, not its own layer or a later one.`;
  for (const [name, { layer, space }] of later) {
    const why = declaredLater(layer);
    define(space === "app" ? app : top, name, () => {
      throw fixtureNotVisible(reader.label, name, why);
    });
  }
  // The awaited read (D-106): the same rules as a read of `app.name`, and it waits where that read would be AM2517. It
  // does not depend on anybody's text, so it is how a helper, a page object or a wrapped handler reaches a fixture.
  const ready = async (name: string): Promise<unknown> => {
    if (typeof name !== "string") {
      throw invalid(`ready(name) needs the name of a fixture, and was given ${name === null ? "null" : typeof name}.`);
    }
    if (owner?.shadowed.has(name)) {
      throw readsShadowedFixture(reader.label, name, owner.node, owner.layer);
    }
    const hidden = later.get(name);
    if (hidden !== undefined) {
      throw fixtureNotVisible(reader.label, name, declaredLater(hidden.layer));
    }
    const record = view.app.get(name) ?? view.top.get(name);
    if (record === undefined) {
      const known = [...view.app.keys(), ...view.top.keys()];
      throw fixtureNotVisible(reader.label, name, `which is not a fixture it can see. It sees ${known.length === 0 ? "none" : known.join(", ")}.`);
    }
    return ensure(context, record, reader);
  };
  return Object.freeze({ app: Object.preventExtensions(app), top: Object.preventExtensions(top), ready });
}
