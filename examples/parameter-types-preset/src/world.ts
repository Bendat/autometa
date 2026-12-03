import type { StepRuntimeHelpers } from "@autometa/executor";
import type { RunnerStepsSurface } from "@autometa/runner";

/** What an isolated runner probe reports back (see `support/isolated-runner.ts`). */
export interface ProbeOutcome {
  readonly status: string;
  readonly error: string | undefined;
  readonly args: readonly unknown[] | undefined;
}

export interface IsolatedRunnerState {
  /** Human-readable label of the setup, used in failure messages. */
  label: string;
  /** Deferred so that scenarios can assert on what `.steps()` throws. */
  create: () => RunnerStepsSurface<unknown>;
  steps?: RunnerStepsSurface<unknown>;
  creationError?: unknown;
  expressions: string[];
  outcome?: ProbeOutcome;
}

export interface PlaybookWorld {
  readonly flags: Map<string, boolean>;
  releaseDate?: Date;
  queuePosition?: number;
  banner?: string;
  isolated?: IsolatedRunnerState;
  readonly runtime: StepRuntimeHelpers;
}

export function createPlaybookWorld(): Omit<PlaybookWorld, "runtime"> {
  return {
    flags: new Map(),
  };
}
