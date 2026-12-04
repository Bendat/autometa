import { AsyncLocalStorage } from "node:async_hooks";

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
 * Runs when a step ends, after its handler has finished and before the step is reported.
 * Return an error to fail the step with it (replacing whatever the handler threw: the
 * finalizer receives that error in `outcome` and can include it); return nothing to leave
 * the outcome as it is. May be async.
 */
export type StepFinalizer = (outcome: StepOutcome) => unknown | Promise<unknown>;

/**
 * The per-step context the executor installs around each step handler. Libraries that
 * want to do something when the step ends (for example `@autometa/assertions` collecting
 * soft failures) register a finalizer. It is generic: the executor knows nothing about
 * what finalizers do.
 */
export interface StepScope {
  /** Register work to run when the current step ends. Finalizers run in registration order. */
  onStepEnd(finalizer: StepFinalizer): void;
}

const STEP_SCOPE_KEY = "__AUTOMETA_EXECUTOR_STEP_SCOPE__";

type GlobalWithStepScope = typeof globalThis & {
  [STEP_SCOPE_KEY]?: AsyncLocalStorage<StepScope>;
};

const globalTarget = globalThis as GlobalWithStepScope;

// Kept on globalThis under a well-known key, like the world context, so packages that
// cannot import the executor (or that load a second copy of it) still find the same scope.
const getOrCreateStepScopeStorage = (): AsyncLocalStorage<StepScope> => {
  const existing = globalTarget[STEP_SCOPE_KEY];
  if (existing) {
    return existing;
  }
  const created = new AsyncLocalStorage<StepScope>();
  globalTarget[STEP_SCOPE_KEY] = created;
  return created;
};

const stepScopeStorage = getOrCreateStepScopeStorage();

/** The scope of the step that is running, or `undefined` outside a step. */
export function tryGetStepScope(): StepScope | undefined {
  return stepScopeStorage.getStore();
}

/**
 * Runs `handler` as one step: it executes inside a fresh {@link StepScope}, and when it
 * ends (returns, throws or rejects) the registered finalizers run. A finalizer that returns
 * an error fails the step with that error. Otherwise the handler's result is returned, or
 * its error rethrown.
 */
export async function runInStepScope<T>(handler: () => T | Promise<T>): Promise<T> {
  const finalizers: StepFinalizer[] = [];
  let ended = false;
  const scope: StepScope = {
    onStepEnd(finalizer) {
      if (ended) {
        throw new Error("The step has already ended; cannot register a step-end finalizer.");
      }
      finalizers.push(finalizer);
    },
  };

  let outcome: StepOutcome;
  let result: T | undefined;
  try {
    result = await stepScopeStorage.run(scope, handler);
    outcome = { threw: false };
  } catch (error) {
    outcome = { threw: true, error };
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

  if (failure) {
    throw failure.error;
  }
  if (outcome.threw) {
    throw outcome.error;
  }
  return result as T;
}
