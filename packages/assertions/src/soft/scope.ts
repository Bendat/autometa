import { AsyncLocalStorage } from "node:async_hooks";

import { sharedState } from "@autometa/errors";

import { EnsureError } from "../assertion-error";
import {
  EnsureAggregateError,
  pendingFailuresOf,
  toPendingFailure,
  type PendingSoftFailure,
  type SoftFailure,
} from "./failures";

/**
 * Where a collecting chain sends the failures it catches.
 */
export interface FailureSink {
  /**
   * Takes ownership of `error`. A sink that cannot hold it (its scope already ended,
   * or there is no scope) throws it instead, so a failure is never dropped.
   */
  record(error: EnsureError): void;
  /**
   * Takes a verdict that has not arrived yet, keeping its place among the failures (the order the calls were made in).
   * The promise it returns settles once the verdict has been recorded, and rejects when the verdict ended in something
   * that is not an assertion failure, so a host that waits on it reports that. A sink that cannot wait has no `track`.
   */
  track?(verdict: Promise<unknown>): Promise<void>;
}

/** A sink for code that runs outside every scope: the failure is simply thrown. */
export const HARD_SINK: FailureSink = {
  record(error) {
    throw error;
  },
};

/**
 * Collects the failures of one scope: an `ensure.all` block or a step.
 */
export class Collector implements FailureSink {
  /** One slot per failure, in the order they were recorded or, for an asynchronous verdict, started. */
  private readonly slots: (PendingSoftFailure | undefined)[] = [];
  private open = true;
  /** Verdicts of asynchronous custom matchers that have started in this scope and not yet settled. */
  private readonly inflight = new Set<Promise<void>>();
  /** What an asynchronous custom matcher failed with that was not an assertion failure. The block rethrows it. */
  private crash: { readonly error: unknown } | undefined;

  public get failures(): readonly SoftFailure[] {
    const present = this.slots.filter((slot): slot is PendingSoftFailure => slot !== undefined);
    return present.map((failure, index) => ({ ...failure, index }));
  }

  public get isOpen(): boolean {
    return this.open;
  }

  public close(): void {
    this.open = false;
  }

  public record(error: EnsureError): void {
    if (!this.open) {
      throw error;
    }
    this.add(toPendingFailure(error));
  }

  /** A failure this scope already holds is not listed again: `.value` of a chain that failed throws the recorded failure. */
  public add(failure: PendingSoftFailure): void {
    if (this.slots.some((slot) => slot !== undefined && slot.error === failure.error)) {
      return;
    }
    this.slots.push(failure);
  }

  /**
   * Takes a verdict that has not arrived yet (an asynchronous custom matcher, see `extendEnsure`). When it fails with
   * an assertion failure the failure is recorded here like any other, in the place the call had; a block waits for it
   * before it reports. The promise returned settles when the verdict has been recorded (a host that cannot drain this
   * scope, a step, waits on it) and rejects with what a verdict crashed with.
   */
  public track(verdict: Promise<unknown>): Promise<void> {
    const slot = this.slots.length;
    this.slots.push(undefined);
    let crashed: { readonly error: unknown } | undefined;
    const entry: Promise<void> = verdict.then(
      () => undefined,
      (error: unknown) => {
        if (error instanceof EnsureError && this.open) {
          this.slots[slot] = toPendingFailure(error);
          return;
        }
        crashed = { error };
        this.crash ??= crashed;
      }
    );
    this.inflight.add(entry);
    void entry.then(() => this.inflight.delete(entry));
    const settled = entry.then(() => {
      if (crashed) {
        throw crashed.error;
      }
    });
    // Observed now: the host may hold this promise until the step ends, and a crash must not be unhandled before then.
    // Whoever waits on `settled` still sees the rejection.
    settled.catch(() => undefined);
    return settled;
  }

  public get hasPending(): boolean {
    return this.inflight.size > 0;
  }

  /** Waits until every verdict tracked so far, and every one tracked while waiting, has settled. */
  public async drain(): Promise<void> {
    while (this.inflight.size > 0) {
      await Promise.all([...this.inflight]);
    }
  }

  /** The non-assertion error an asynchronous verdict ended with, if one did. */
  public get crashed(): { readonly error: unknown } | undefined {
    return this.crash;
  }
}

interface AllFrame {
  readonly collector: Collector;
  readonly parent: AllFrame | undefined;
}

const allScope = sharedState<AsyncLocalStorage<AllFrame>>("@autometa/assertions/all-scope", 1, "@autometa/assertions");

function allStorage(): AsyncLocalStorage<AllFrame> {
  return allScope.getOrCreate(() => new AsyncLocalStorage<AllFrame>());
}

/** The innermost `ensure.all` block that is still running, if any. */
export function currentAllCollector(): Collector | undefined {
  return openCollectorFrom(allStorage().getStore());
}

/**
 * Whether the caller is inside an `ensure.all` block that is still running. A host that collects in a scope of its own
 * (the suite tree's soft nodes) asks, so a block the user opened is the innermost scope and reports its own failures.
 *
 * @example
 * ```ts
 * import { ensure, insideAll } from "@autometa/assertions";
 *
 * ensure.all(() => {
 *   const collecting: boolean = insideAll();
 * });
 * ```
 */
export function insideAll(): boolean {
  return currentAllCollector() !== undefined;
}

/**
 * What the executor installs for each step and each hook (`@autometa/executor` `runInStepScope`). Declared
 * here, not imported, so `@autometa/assertions` stays usable on its own: the two packages meet
 * only in a state they share by name (`sharedState`, D-114).
 */
export interface StepScopeLike {
  /** `hook` for the scope of a hook. */
  readonly kind: "step" | "hook";
  /** True once the step or hook is over, for code it left running. */
  readonly ended: boolean;
  onStepEnd(
    finalizer: (outcome: { readonly threw: boolean; readonly error?: unknown }) => unknown
  ): void;
}

const stepScope = sharedState<AsyncLocalStorage<StepScopeLike>>("@autometa/executor/step-scope", 2, "@autometa/assertions");

/** The scope the executor installed around the running step or hook, or `undefined` outside one. */
export function currentStepScope(): StepScopeLike | undefined {
  const scope = stepScope.read()?.getStore();
  return scope?.ended ? undefined : scope;
}

const stepCollectors = new WeakMap<StepScopeLike, Collector>();

function currentStepCollector(): Collector | undefined {
  const scope = currentStepScope();
  // A hook's scope collects nothing: `ensure.soft` is hard there.
  if (!scope || scope.kind === "hook") {
    return undefined;
  }
  const existing = stepCollectors.get(scope);
  if (existing) {
    return existing.isOpen ? existing : undefined;
  }
  const collector = new Collector();
  stepCollectors.set(scope, collector);
  scope.onStepEnd((outcome) => {
    collector.close();
    if (collector.failures.length === 0) {
      return undefined;
    }
    const failures = [...collector.failures];
    if (outcome.threw) {
      for (const failure of pendingFailuresOf(outcome.error)) {
        // Already collected (the step read `.value` from a chain whose check failed): listed once.
        if (!failures.some((held) => held.error === failure.error)) {
          failures.push({ ...failure, index: failures.length });
        }
      }
    }
    return new EnsureAggregateError(failures, outcome.threw ? { cause: outcome.error } : {});
  });
  return collector;
}

/**
 * The sink `ensure.soft(...)` uses: the enclosing `ensure.all` block, else the running
 * step, else (standalone, no scope at all) a hard sink that throws at once.
 */
export function softSink(): FailureSink {
  return currentAllCollector() ?? currentStepCollector() ?? HARD_SINK;
}

/**
 * Runs `fn` outside every `ensure.all` block, so a hard `ensure(...)` inside it throws instead
 * of being collected. Matchers that run a caller's callback and need to know whether it failed
 * (`toSatisfyAny`) use it: a collected failure would read as a pass.
 */
export function withoutCollection<R>(fn: () => R): R {
  return allStorage().exit(fn);
}

/**
 * The sink plain `ensure(...)` uses: only an enclosing `ensure.all` block collects hard
 * assertions. Steps stay hard by default.
 */
export function hardSink(): FailureSink | undefined {
  return currentAllCollector();
}

function isThenable(candidate: unknown): candidate is PromiseLike<unknown> {
  return (
    (typeof candidate === "object" || typeof candidate === "function") &&
    candidate !== null &&
    typeof (candidate as { then?: unknown }).then === "function"
  );
}

/**
 * Block form: runs `callback`, collecting every failed assertion inside it (hard `ensure(...)`
 * chains as well as `ensure.soft(...)`) instead of stopping at the first. At the end of the
 * block it throws one `EnsureAggregateError` listing every failure in order. When nothing
 * failed it returns the callback's value. A callback that returns a promise gives a promise.
 *
 * - An error that is not an assertion ends the block at once. With nothing collected it is
 *   rethrown as is; otherwise it is listed last in the aggregated error (`kind: "error"`).
 * - Inside another `ensure.all`, a block does not throw: its failures join the outer block's
 *   list and it returns its value, so the outer block reports everything once.
 * - A matcher added with `extendEnsure` may be asynchronous. Its verdict belongs to the block it started in, and the
 *   block waits for it before it reports, so a failure that arrives late is listed with the rest. That makes the
 *   block return a promise, even when its callback is synchronous: await it.
 */
export function all<R>(callback: () => Promise<R>): Promise<R>;
export function all<R>(callback: () => R): R;
export function all<R>(callback: () => R | Promise<R>): R | Promise<R> {
  const storage = allStorage();
  const parent = storage.getStore();
  const collector = new Collector();
  const frame: AllFrame = { collector, parent };

  const finish = (outcome: { threw: false; value: R } | { threw: true; error: unknown }): R => {
    collector.close();
    const outer = openCollectorFrom(parent);

    if (!outcome.threw) {
      const failures = collector.failures;
      if (failures.length === 0) {
        return outcome.value;
      }
      if (outer) {
        // Nested in another block: report through it, once, at its end.
        failures.forEach((failure) => outer.add(failure));
        return outcome.value;
      }
      throw new EnsureAggregateError(failures);
    }

    const { error } = outcome;
    const crash = !isAssertionFailure(error);
    if (outer) {
      // The thrown error ends this block. Hand over what was collected before it and let the
      // error propagate: the outer block lists it itself.
      collector.failures.forEach((failure) => outer.add(failure));
      throw error;
    }
    if (crash && collector.failures.length === 0) {
      throw error;
    }
    pendingFailuresOf(error).forEach((failure) => collector.add(failure));
    throw new EnsureAggregateError(collector.failures, crash ? { cause: error } : {});
  };

  type Outcome = { threw: false; value: R } | { threw: true; error: unknown };
  // Verdicts still running are waited for first, so a failure that arrives late is listed too.
  // What an asynchronous verdict crashed with is never lost, whether it settled before the callback ended or after.
  const conclude = (outcome: Outcome): R => {
    const crashed = collector.crashed;
    if (crashed === undefined) {
      return finish(outcome);
    }
    if (outcome.threw && isAssertionFailure(outcome.error)) {
      // The callback's own assertion failures are listed with the crash.
      pendingFailuresOf(outcome.error).forEach((failure) => collector.add(failure));
    }
    return finish(outcome.threw && !isAssertionFailure(outcome.error) ? outcome : { threw: true, error: crashed.error });
  };
  const report = (outcome: Outcome): R | Promise<R> =>
    collector.hasPending ? collector.drain().then(() => conclude(outcome)) : conclude(outcome);

  let result: R | Promise<R>;
  try {
    result = storage.run(frame, callback);
  } catch (error) {
    return report({ threw: true, error });
  }
  if (isThenable(result)) {
    return Promise.resolve(result).then(
      (value) => report({ threw: false, value }),
      (error: unknown) => report({ threw: true, error })
    ) as Promise<R>;
  }
  return report({ threw: false, value: result });
}

function isAssertionFailure(error: unknown): boolean {
  return error instanceof EnsureError || error instanceof EnsureAggregateError;
}

function openCollectorFrom(start: AllFrame | undefined): Collector | undefined {
  let frame = start;
  while (frame && !frame.collector.isOpen) {
    frame = frame.parent;
  }
  return frame?.collector;
}
