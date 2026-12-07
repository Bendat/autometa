// Fixtures at run time: one store per scope instance, lazy creation on first read, one instance per record per store,
// and teardown when the scope ends, last in first out (E3, D-69, D-79, D-80).
//
// A store is the scope: a scenario's, a feature file's, a worker's, the run's. The records a node declares are keys into
// it. The executor decides which stores a world can reach (a worker hook reaches the worker's and the run's), and this
// file enforces what that means: a fixture reads only fixtures of its own scope or a wider one.
import { SuiteTreeError, fixtureFailed, fixtureNotReady, fixtureNotVisible, scopeEnded, scopeViolation, invalid } from "./errors";
import { wideEnough } from "./fixtures";
import type { FixtureRecord, FixtureView, LaterFixture } from "./registry";
import type { Scope } from "./types";

/** A cleanup, the label of which names it in a failure. */
export interface Teardown {
  readonly label: string;
  readonly fn: () => unknown;
}

type Instance =
  | { readonly state: "creating" }
  | { readonly state: "pending"; readonly promise: Promise<unknown> }
  | { readonly state: "ready"; readonly value: unknown }
  | { readonly state: "failed"; readonly error: unknown };

/**
 * The fixtures of one scope instance, and what to undo when it ends. `teardowns` may be shared with something that
 * already owns a list of cleanups (a scenario's `cleanup.add`), so both run last in first out, in one order.
 */
export class ScopeStore {
  readonly scope: Scope;
  /** In words, for messages: `scenario "Add milk"`, `the worker`. */
  readonly label: string;
  readonly teardowns: Teardown[];
  private readonly instances = new Map<FixtureRecord, Instance>();
  private over = false;

  constructor(scope: Scope, label: string = scope, teardowns: Teardown[] = []) {
    this.scope = scope;
    this.label = label;
    this.teardowns = teardowns;
  }

  get ended(): boolean {
    return this.over;
  }

  get(record: FixtureRecord): Instance | undefined {
    return this.instances.get(record);
  }

  set(record: FixtureRecord, instance: Instance): void {
    this.instances.set(record, instance);
  }

  /** What the fixtures created so far registered, to run when the scope ends. */
  addTeardown(label: string, fn: () => unknown): void {
    if (typeof fn !== "function") {
      throw invalid(`cleanup.add("${label}", fn) needs a function as its second argument.`);
    }
    this.teardowns.push({ label, fn });
  }

  /**
   * Waits for fixtures still being created, then undoes what the scope holds, last in first out, and ends the scope.
   * Every teardown runs; the ones that failed are reported together afterwards. Ending twice does nothing.
   */
  async end(): Promise<void> {
    if (this.over) {
      return;
    }
    this.over = true;
    await Promise.allSettled(
      [...this.instances.values()].flatMap((instance) => (instance.state === "pending" ? [instance.promise] : []))
    );
    this.instances.clear();
    await unwind(this.teardowns);
  }
}

/** Runs the teardowns last in first out, all of them, and reports the ones that failed together. */
async function unwind(teardowns: Teardown[]): Promise<void> {
  const errors: Error[] = [];
  for (let entry = teardowns.pop(); entry; entry = teardowns.pop()) {
    try {
      await entry.fn();
    } catch (error) {
      errors.push(new Error(`cleanup "${entry.label}" failed: ${error instanceof Error ? error.message : String(error)}`));
    }
  }
  if (errors.length > 0) {
    throw errors.length === 1
      ? errors[0]
      : new Error(`${errors.length} cleanups failed:\n${errors.map((error) => `  - ${error.message}`).join("\n")}`);
  }
}

/** Who is reading a fixture, in words, and at which scope: a step, a hook, or another fixture. */
export interface Reader {
  readonly label: string;
  readonly scope: Scope;
}

/** What a read needs from the world it happens in. */
export interface FixtureContext {
  /** The store of a scope this world can reach. Only a scope at least as wide as the reader's is ever asked for. */
  store(scope: Scope): ScopeStore;
  /**
   * The world a factory receives: `env`, `log`, `ensure` and the rest, for the scope the fixture lives in, with the
   * fixtures it reads (`surface`, which carries the scope rule) and the `cleanup` to give it, which registers a
   * teardown for the fixture on its own scope.
   */
  world(record: FixtureRecord, surface: FixtureSurface, cleanup: { add(label: string, fn: () => unknown): void }): object;
}

/** The part of a factory's world that is fixtures: `app`, and the package fixtures that sit at the top. */
export interface FixtureSurface {
  readonly app: object;
  readonly top: object;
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
  group.closed = true;
  if (group.teardowns.length > 0) {
    store.addTeardown(`fixture "${record.name}"`, () => unwind(group.teardowns));
  }
}

/** Settles a fixture's instance from what its factory returned. */
function settle(store: ScopeStore, record: FixtureRecord, group: Group, produced: unknown): unknown {
  if (isThenable(produced)) {
    const promise = Promise.resolve(produced).then(
      (value) => {
        closeGroup(store, record, group);
        store.set(record, { state: "ready", value });
        return value;
      },
      (cause: unknown) => {
        closeGroup(store, record, group);
        const error = failed(record, cause);
        store.set(record, { state: "failed", error });
        throw error;
      }
    );
    // Observed here: a read that never comes back to it must not become an unhandled rejection.
    promise.catch(() => undefined);
    store.set(record, { state: "pending", promise });
    return promise;
  }
  closeGroup(store, record, group);
  store.set(record, { state: "ready", value: produced });
  return produced;
}

/** What a failure of the factory is: an AM-coded error of this package says what it says; anything else is the fixture's. */
const failed = (record: FixtureRecord, cause: unknown): unknown =>
  cause instanceof SuiteTreeError ? cause : fixtureFailed(record.name, record.scope, record.node, cause);

/** Calls the factory with its world. A throw is the fixture's failure, kept so every later read says the same thing. */
function produce(context: FixtureContext, record: FixtureRecord, store: ScopeStore): unknown {
  const surface = fixtureSurface(context, record.view, { label: describeRecord(record), scope: record.scope }, record.later);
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
  try {
    store.set(record, { state: "creating" });
    return settle(store, record, group, record.factory(context.world(record, surface, cleanup)));
  } catch (cause) {
    closeGroup(store, record, group);
    const error = failed(record, cause);
    store.set(record, { state: "failed", error });
    throw error;
  }
}

/**
 * Reads a fixture, creating it on the first read in its scope (synchronously: a factory that returns a promise is
 * awaited by {@link prepare} before the code that names it runs, and is an AM2517 here when it was not).
 */
export function readFixture(context: FixtureContext, record: FixtureRecord, reader: Reader): unknown {
  check(record, reader);
  const store = context.store(record.scope);
  if (store.ended) {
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
      throw fixtureNotReady(reader.label, record.name);
    default: {
      const produced = produce(context, record, store);
      if (store.get(record)?.state === "pending") {
        // The creation went on without an await point to hold it: the fixture was started, and is read once it is ready.
        throw fixtureNotReady(reader.label, record.name);
      }
      return produced;
    }
  }
}

/** Identifier-like words in a function's text, found once. A fixture is read by name, so the words are what to look for. */
const wordsCache = new WeakMap<object, ReadonlySet<string>>();
// Any character above ASCII counts as part of a word, so a fixture named `café` is found whole.
const isWordCharacter = (character: string): boolean =>
  (character >= "a" && character <= "z") ||
  (character >= "A" && character <= "Z") ||
  (character >= "0" && character <= "9") ||
  character === "_" ||
  character === "$" ||
  character > "\u007f";

export function wordsIn(fn: (...args: never[]) => unknown): ReadonlySet<string> {
  const known = wordsCache.get(fn);
  if (known) {
    return known;
  }
  const text = Function.prototype.toString.call(fn);
  const words = new Set<string>();
  let start = -1;
  for (let at = 0; at <= text.length; at += 1) {
    const inside = at < text.length && isWordCharacter(text.charAt(at));
    if (inside && start === -1) {
      start = at;
    } else if (!inside && start !== -1) {
      words.add(text.slice(start, at));
      start = -1;
    }
  }
  wordsCache.set(fn, words);
  return words;
}

/**
 * The fixtures of `view` that `source` names, at a scope its reader may read: what to wait for before the code runs.
 * It reads the text, so it can over-name (a variable called like a fixture): a fixture it names and the code never
 * reads is created for nothing, and one it cannot see (read through a helper) is created on the read, if it can be.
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

async function ensure(context: FixtureContext, record: FixtureRecord, reader: Reader): Promise<unknown> {
  check(record, reader);
  const store = context.store(record.scope);
  if (store.ended) {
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
  const own: Reader = { label: describeRecord(record), scope: record.scope };
  for (const dependency of namedFixtures(record.factory, record.view, own)) {
    await ensure(context, dependency, own).catch(() => undefined);
  }
  // The scope may have ended, or another caller may have started (or failed) this fixture, while the dependencies were awaited.
  if (store.ended) {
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
  later: ReadonlyMap<string, LaterFixture> = new Map()
): FixtureSurface {
  const app = {};
  const top = {};
  const define = (target: object, name: string, get: () => unknown): void => {
    // Not enumerable: spreading or printing a world must not build every fixture it can reach.
    Object.defineProperty(target, name, { enumerable: false, configurable: false, get });
  };
  for (const [name, record] of view.app) {
    define(app, name, () => readFixture(context, record, reader));
  }
  for (const [name, record] of view.top) {
    define(top, name, () => readFixture(context, record, reader));
  }
  for (const [name, { layer, space }] of later) {
    const why = `which this node declares in layer ${layer + 1}: a factory reads the fixtures its node inherits and those of the layers above its own, not its own layer or a later one.`;
    define(space === "app" ? app : top, name, () => {
      throw fixtureNotVisible(reader.label, name, why);
    });
  }
  return Object.freeze({ app: Object.preventExtensions(app), top: Object.preventExtensions(top) });
}
