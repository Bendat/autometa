import { AsyncLocalStorage } from "node:async_hooks";

import { sharedState } from "@autometa/errors";

import { finishedOverLimit } from "./timeouts";

/**
 * What a step finishes with, handed to every finalizer.
 */
export interface StepOutcome {
  /** True when the step's handler threw (or rejected). */
  readonly threw: boolean;
  /** What the handler threw; only meaningful when `threw` is true. */
  readonly error?: unknown;
}

/**
 * Runs when a step (or a hook, see {@link StepScope.kind}) ends, after its handler has finished and before it is reported.
 * Return an error to fail the step with it (replacing whatever the handler threw: the
 * finalizer receives that error in `outcome` and can include it); return nothing to leave
 * the outcome as it is. May be async.
 */
export type StepFinalizer = (outcome: StepOutcome) => unknown | Promise<unknown>;

/**
 * Turns the error a step fails with into the one that leaves the step. See {@link StepScope.mapStepError}.
 *
 * A mapper that throws fails closed: the step leaves with a replacement error, not with the error the mapper was
 * given, because a mapper is how a secret is kept out of what leaves the step, and the error it could not prepare may
 * hold one. The replacement says "The step failed, and its error could not be prepared for reporting." and keeps the
 * original's `name` and `code` when they can be read without throwing; it has no `cause`, stack text or other field of
 * the original.
 */
export type StepErrorMapper = (error: unknown) => unknown;

/**
 * The context the executor installs around each step handler, and around each hook. Libraries that
 * want to do something when it ends (for example `@autometa/assertions` collecting soft failures, or
 * finding an assertion nobody awaited) register a finalizer. It is generic: the executor knows nothing
 * about what finalizers do.
 */
export interface StepScope {
  /**
   * What the scope is around. A hook has a scope so its step-end work runs when it ends; what belongs to steps only
   * (collecting `ensure.soft` failures, for one) looks at this and leaves a hook alone.
   */
  readonly kind: "step" | "hook";
  /** True once the handler has settled, or was abandoned: a callback it left behind has no scope any more. */
  readonly ended: boolean;
  /** Register work to run when the current step ends. Finalizers run in registration order. */
  onStepEnd(finalizer: StepFinalizer): void;
  /**
   * Register a function the error of this step passes through on its way out, whatever made it: the handler, or a
   * finalizer (a finalizer's error is made after the handler has returned, so nothing the handler wraps sees it).
   * The result is what the step fails with. Mappers run in registration order, on the one error the step ends with,
   * once the finalizers are done. A mapper that throws fails closed: see {@link StepErrorMapper}.
   */
  mapStepError(mapper: StepErrorMapper): void;
}

// Shared state (D-114), like the world context, so packages that cannot import the executor (or that load a second
// copy of it) still find the same scope: `@autometa/assertions` reads it by name. Version 2: a scope is installed around
// hooks too and says so (`kind`, `ended`), which a reader of version 1 would take for a step's.
const stepScopeStorage = sharedState<AsyncLocalStorage<StepScope>>("@autometa/executor/step-scope", 2, "@autometa/executor").getOrCreate(
  () => new AsyncLocalStorage<StepScope>()
);

// On the scope object and not in the interface, so another copy of this package can read it and it is no public API.
const DEADLINE = Symbol.for("@autometa/executor/step-deadline");

/**
 * When the running step or hook will be ended by its own timeout, on `performance.now()`'s clock; `undefined` when it has
 * none or none is running. Internal.
 */
export function stepDeadline(): number | undefined {
  return (tryGetStepScope() as { readonly [DEADLINE]?: number } | undefined)?.[DEADLINE];
}

/** The scope of the step or hook that is running, or `undefined` outside one (and in what one left running behind it). */
export function tryGetStepScope(): StepScope | undefined {
  const scope = stepScopeStorage.getStore();
  return scope?.ended ? undefined : scope;
}

/** Removes any link in `error`'s cause chain that points at `target`, so `target` can wrap it. */
function unlinkCause(error: unknown, target: unknown): void {
  const seen = new Set<unknown>();
  let current = error;
  while (current instanceof Error && !seen.has(current)) {
    seen.add(current);
    const next = (current as { cause?: unknown }).cause;
    if (next === target) {
      delete (current as { cause?: unknown }).cause;
      return;
    }
    current = next;
  }
}

/**
 * True for a time limit of a hook that a host kept inside the hook's scope (the suite tree times its own hooks), so the
 * scope did not set the timer. By name, so it holds for a second copy of this package.
 */
function isHookTimeout(error: unknown): boolean {
  return error instanceof Error && error.name === "ExecutionTimeoutError" && (error as { subject?: unknown }).subject === "hook";
}

/** The message of the error a step leaves with when a mapper could not prepare its error. */
export const UNPREPARED_STEP_ERROR_MESSAGE = "The step failed, and its error could not be prepared for reporting.";

/** {@link UNPREPARED_STEP_ERROR_MESSAGE}, for a hook. */
export const UNPREPARED_HOOK_ERROR_MESSAGE = "The hook failed, and its error could not be prepared for reporting.";

/** Reads a field of a value that may be hostile: a string, or `undefined` when it is not one or reading it throws. */
function readText(value: unknown, field: "name" | "code"): string | undefined {
  try {
    const text = (value as Record<string, unknown> | null | undefined)?.[field];
    return typeof text === "string" ? text : undefined;
  } catch {
    return undefined;
  }
}

/** The error a step leaves with when a mapper threw: the original's name and code, a fixed message and nothing else of it. */
function unpreparedError(original: unknown, kind: StepScope["kind"]): Error {
  const replacement = new Error(kind === "hook" ? UNPREPARED_HOOK_ERROR_MESSAGE : UNPREPARED_STEP_ERROR_MESSAGE);
  const name = readText(original, "name");
  const code = readText(original, "code");
  if (name !== undefined) {
    replacement.name = name;
  }
  if (code !== undefined) {
    (replacement as { code?: string }).code = code;
  }
  return replacement;
}

/** Optional step time limit for {@link runInStepScope}. */
export interface StepScopeTimeout {
  /** Milliseconds the handler may run before the step is abandoned. */
  readonly milliseconds: number;
  /** Builds the error the step fails with when the limit is reached. */
  readonly createError: () => Error;
}

/**
 * Runs `handler` as one step: it executes inside a fresh {@link StepScope}, and when it
 * ends (returns, throws or rejects) the registered finalizers run. A finalizer that returns
 * an error fails the step with that error. Otherwise the handler's result is returned, or
 * its error rethrown.
 *
 * With `timeout`, a handler that outlives the limit is abandoned (it cannot be cancelled) but
 * the step still ends normally: finalizers run, so polls are aborted and collected failures
 * are reported. A handler that never awaits and settles only after the limit has passed (a
 * synchronous overrun) has timed out too. The step then fails with the timeout error as the
 * primary error; an error from the finalizers is attached to it as its `cause` (unless it
 * already has one).
 */
export function runInStepScope<T>(
  handler: () => T | Promise<T>,
  timeout?: StepScopeTimeout
): Promise<T> {
  return runStepScope(handler, timeout);
}

/**
 * {@link runInStepScope} with a signal that ends the step too: when it aborts, the step ends as if it had timed out, with
 * the signal's reason as its error. The finalizers run then, once, and not again when the abandoned handler settles. The
 * executor uses it for an attempt that timed out, so a poll the step started stops with the attempt. Internal.
 */
export async function runStepScope<T>(
  handler: () => T | Promise<T>,
  timeout?: StepScopeTimeout,
  signal?: AbortSignal,
  kind: StepScope["kind"] = "step"
): Promise<T> {
  const finalizers: StepFinalizer[] = [];
  const mappers: StepErrorMapper[] = [];
  let ended = false;
  const scope: StepScope = {
    kind,
    get ended() {
      return ended;
    },
    onStepEnd(finalizer) {
      if (ended) {
        throw new Error(`The ${kind} has already ended; cannot register a step-end finalizer.`);
      }
      finalizers.push(finalizer);
    },
    mapStepError(mapper) {
      mappers.push(mapper);
    },
  };
  /** The error the step leaves with: what it failed with, after every mapper. A mapper that throws ends the chain with a replacement. */
  const leaving = (error: unknown): unknown => {
    let current = error;
    for (const mapper of mappers) {
      try {
        current = mapper(current);
      } catch {
        return unpreparedError(current, kind);
      }
    }
    return current;
  };

  let outcome: StepOutcome;
  let result: T | undefined;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopListening: (() => void) | undefined;
  // Rejects when the signal aborts. Raced with the handler, which cannot be cancelled and is left to settle on its own.
  const aborted = signal
    ? new Promise<never>((_resolve, reject) => {
        const onAbort = (): void => reject(signal.reason);
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
        stopListening = () => signal.removeEventListener("abort", onAbort);
      })
    : undefined;
  aborted?.catch(() => undefined);
  try {
    if (timeout === undefined) {
      if (aborted) {
        const running = (async (): Promise<T> => stepScopeStorage.run(scope, handler))();
        running.catch(() => undefined);
        result = await Promise.race([running, aborted]);
      } else {
        result = await stepScopeStorage.run(scope, handler);
      }
    } else {
      // The timer starts before the handler is invoked, so synchronous work at the start of
      // the handler counts towards the limit. It cannot be interrupted, but the timeout fires
      // as soon as the event loop is free.
      const began = performance.now();
      Object.defineProperty(scope, DEADLINE, { value: began + timeout.milliseconds });
      const limit = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(timeout.createError());
        }, timeout.milliseconds);
      });
      limit.catch(() => undefined);
      const running = (async (): Promise<T> => {
        let settled: { readonly value: T } | { readonly error: unknown };
        try {
          settled = { value: await stepScopeStorage.run(scope, handler) };
        } catch (error) {
          settled = { error };
        }
        // The timer alone is not enough: a handler that never awaits settles in a microtask, which runs before the
        // timer's macrotask, so the race is already won when the timer could fire. The clock is read again when the
        // handler settles, and a handler that finishes over its limit has timed out, whatever it returned or threw.
        if (finishedOverLimit(began, timeout.milliseconds)) {
          timedOut = true;
          throw timeout.createError();
        }
        if ("error" in settled) {
          throw settled.error;
        }
        return settled.value;
      })();
      // The abandoned handler may still reject later; that must not be an unhandled rejection.
      running.catch(() => undefined);
      result = await Promise.race(aborted ? [running, limit, aborted] : [running, limit]);
    }
    outcome = { threw: false };
  } catch (error) {
    outcome = { threw: true, error };
    timedOut ||= kind === "hook" && isHookTimeout(error);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    stopListening?.();
  }
  ended = true;

  let failure: { readonly error: unknown } | undefined;
  for (const finalizer of finalizers) {
    // A finalizer that itself throws is an error in the step, like any other.
    try {
      const replacement = await finalizer(outcome);
      if (replacement !== undefined && failure === undefined) {
        failure = { error: replacement };
      }
    } catch (error) {
      failure ??= { error };
    }
  }

  if (timedOut) {
    const timeoutError = outcome.error;
    if (
      failure &&
      timeoutError instanceof Error &&
      !("cause" in timeoutError) &&
      failure.error !== timeoutError
    ) {
      // Finalizers such as soft-failure collection build their error with the step's error
      // (here the timeout) as its cause. Cut that link before pointing the timeout at the
      // finalizer error, or the chain would loop. The finalizer error's own message already
      // names the timeout, so nothing is lost.
      unlinkCause(failure.error, timeoutError);
      (timeoutError as { cause?: unknown }).cause = failure.error;
    }
    throw leaving(timeoutError);
  }
  if (failure) {
    throw leaving(failure.error);
  }
  if (outcome.threw) {
    throw leaving(outcome.error);
  }
  return result as T;
}

/**
 * {@link runInStepScope} around a hook: what a step's end finds (an assertion nobody awaited) fails the hook the same way,
 * and a poll the hook left running stops with it. Internal: the executor runs its hooks with it, and so does a package that
 * runs a hook of its own (the suite tree's process hooks).
 */
export function runHookScope<T>(handler: () => T | Promise<T>, timeout?: StepScopeTimeout): Promise<T> {
  return runStepScope(handler, timeout, undefined, "hook");
}
