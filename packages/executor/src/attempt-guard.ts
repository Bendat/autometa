import { getEventEmitter } from "@autometa/events";
import type { ScenarioExecution } from "@autometa/test-builder";

type Emitter = ReturnType<typeof getEventEmitter>;

// Attempts that have ended. A key is the per-attempt view of an execution (see `createAttemptExecution`).
const ended = new WeakSet<object>();
// What each attempt aborts when it ends: a step that is still running in it ends at once (see `runInStepScope`).
const controllers = new WeakMap<object, AbortController>();
// What each attempt's result was when it ended (see `endAttempt`).
const snapshots = new WeakMap<object, ScenarioExecution<unknown>["result"]>();

/**
 * The execution as one attempt sees it. A scenario that is retried runs on one execution, and an attempt that timed out
 * keeps running (a timeout abandons its result, it cannot stop its code). Whatever that attempt does late would land on the
 * next attempt: a step that resolves and fails the scenario, an attachment on a step that has been reported, a Before
 * hook that finally returns and runs the steps again. So each attempt gets a view that writes through to the execution
 * until {@link endAttempt} is called on it, and writes nothing after.
 */
export function createAttemptExecution<World>(execution: ScenarioExecution<World>): ScenarioExecution<World> {
  const view: ScenarioExecution<World> = Object.create(execution) as ScenarioExecution<World>;
  // The attempt's own result. Two runs of one scenario can be open at once in one process (a load's virtual users, VU
  // check L1), and each writes through to the one execution, so the execution's result is whichever run wrote last. The
  // attempt reads what it wrote itself: each write is read back at once, before the other run can write.
  let own = execution.result;
  const guarded =
    <Args extends unknown[]>(write: (...args: Args) => void) =>
    (...args: Args): void => {
      if (!ended.has(view)) {
        write(...args);
        own = execution.result;
      }
    };
  controllers.set(view, new AbortController());
  // Once the attempt has ended it reads the result it ended with (a timeout, for one that was abandoned), so what its
  // After hooks are told is its own.
  Object.defineProperty(view, "result", {
    get: () => snapshots.get(view) ?? own,
  });
  Object.defineProperties(view, {
    reset: { value: guarded(() => execution.reset()) },
    markPassed: { value: guarded(() => execution.markPassed()) },
    markFailed: { value: guarded((error: unknown) => execution.markFailed(error)) },
    markSkipped: { value: guarded((reason?: string) => execution.markSkipped(reason)) },
    markPending: { value: guarded((reason?: string) => execution.markPending(reason)) },
    markEnded: {
      value: guarded((...args: Parameters<ScenarioExecution<World>["markEnded"]>) => execution.markEnded(...args)),
    },
  });
  return view;
}

/**
 * Ends an attempt: from now on nothing it does changes the result or reaches a listener, and the step it is in (if it
 * timed out inside one) ends at once with `reason`, so its step-end finalizers run now and not when the step settles.
 * Safe to call twice.
 */
export function endAttempt<World>(view: ScenarioExecution<World>, reason?: unknown): void {
  if (ended.has(view)) {
    return;
  }
  snapshots.set(view, view.result);
  ended.add(view);
  controllers.get(view)?.abort(reason ?? new Error("The attempt has ended"));
}

/** Aborted when the attempt ends. Internal: the step scope ends a running step on it. */
export function attemptSignal(view: object): AbortSignal | undefined {
  return controllers.get(view)?.signal;
}

/** Whether the attempt this view belongs to has ended. */
export function isAttemptEnded(view: object | undefined): boolean {
  return view !== undefined && ended.has(view);
}

/**
 * The event emitter for one attempt: it emits like the shared one until the attempt ends, and after that every event it is
 * given is dropped, so a late step or hook of an abandoned attempt does not report into the attempt that replaced it.
 */
export function attemptEmitter(view: object | undefined): Emitter {
  const emitter = getEventEmitter();
  if (view === undefined) {
    return emitter;
  }
  return new Proxy(emitter, {
    get(target, property) {
      const member: unknown = Reflect.get(target, property, target);
      if (typeof member !== "function") {
        return member;
      }
      return (...args: unknown[]): unknown =>
        isAttemptEnded(view) ? Promise.resolve() : (member as (...a: unknown[]) => unknown).apply(target, args);
    },
  });
}
