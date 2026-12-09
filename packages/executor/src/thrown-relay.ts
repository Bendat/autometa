import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Carries what a step or a hook actually threw past the code that makes the error safe to report.
 *
 * The host a project runs on masks secrets in what leaves a step or a hook, and does it on a copy: the error the
 * executor receives is the masked one. The hooks that run afterwards are told the value as it was thrown, so the host
 * reports it here, and the executor reads it back when the step or the hook has ended. Nothing here changes what is
 * reported: the error that leaves is still the one the host made.
 */
export interface ThrownRelay {
  /** What was thrown, and the error the host made of it for the report. A later report of a new error replaces both. */
  report(thrown: unknown, reported: unknown): void;
  /** What was thrown when `error` is the one reported for it, else nothing: an error some other code made is not it. */
  thrownFor(error: unknown): { readonly value: unknown } | undefined;
}

export function createThrownRelay(): ThrownRelay {
  let held: { readonly thrown: unknown; reported: unknown } | undefined;
  return {
    report(thrown, reported) {
      // The host may be asked again about the error it already made (a door further out): that is not a new throw.
      if (held !== undefined && Object.is(held.reported, thrown)) {
        held.reported = reported;
        return;
      }
      held = { thrown, reported };
    },
    thrownFor(error) {
      return held !== undefined && Object.is(held.reported, error) ? { value: held.thrown } : undefined;
    },
  };
}

const RELAY_KEY = "__AUTOMETA_EXECUTOR_THROWN_RELAY__";

type GlobalWithRelay = typeof globalThis & {
  [RELAY_KEY]?: AsyncLocalStorage<ThrownRelay>;
};

const globalTarget = globalThis as GlobalWithRelay;

// Kept on globalThis under a well-known key, like the step scope, so a host that loads a second copy of the executor
// still reports to the relay the executor that runs the step reads.
const storage = (globalTarget[RELAY_KEY] ??= new AsyncLocalStorage<ThrownRelay>());

/** Runs `run` with `relay` as the one a host reports to. */
export function runWithThrownRelay<T>(relay: ThrownRelay, run: () => T): T {
  return storage.run(relay, run);
}

/**
 * For a host that masks what a step or a hook throws: tells the executor what was thrown and the error made of it.
 * Does nothing outside a step or a hook.
 */
export function reportThrown(thrown: unknown, reported: unknown): void {
  storage.getStore()?.report(thrown, reported);
}
