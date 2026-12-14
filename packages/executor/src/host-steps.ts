import type { ExecutorRuntime, HostStep } from "./types";

/**
 * What the executor asks of a host that can show steps (D-135): the two optional members of the runtime, as one value to
 * hand to the code that runs a step, a hook or an attempt.
 */
export interface HostSteps {
  /** Runs `body` inside the host's step, or directly where the host has none. */
  run<T>(step: HostStep, body: () => Promise<T>): Promise<T>;
  /** Shows each of `steps` as skipped, where the host can. */
  skipped(steps: readonly HostStep[]): Promise<void>;
}

/** The host that has no steps: the work runs as it always did. */
export const NO_HOST_STEPS: HostSteps = {
  run: (_step, body) => body(),
  skipped: () => Promise.resolve(),
};

/** What the runtime offers, or {@link NO_HOST_STEPS} when it has no `step`. */
export function hostStepsOf(runtime: Pick<ExecutorRuntime, "step" | "skippedStep"> | undefined): HostSteps {
  if (runtime?.step === undefined) {
    return NO_HOST_STEPS;
  }
  return {
    run: (step, body) => (runtime.step ? runtime.step(step, body) : body()),
    skipped: async (steps) => {
      for (const step of steps) {
        // eslint-disable-next-line no-await-in-loop
        await runtime.skippedStep?.(step);
      }
    },
  };
}

/** The label a hook of this kind has in a report: `beforeScenario` is `Before`, `beforeStep` is `BeforeStep`. */
export function hookTitle(kind: string, name: string | undefined): string {
  const label = kind === "beforeScenario" ? "Before" : kind === "afterScenario" ? "After" : `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
  return name !== undefined && name.length > 0 ? `${label}: ${name}` : label;
}
