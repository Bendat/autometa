import type { StepRuntimeHelpers } from "@autometa/executor";
import type { RunnerStepsSurface } from "@autometa/runner";

import type { JsonLiteral } from "./parameter-types";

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

export interface Order {
  quantity?: number;
  unitPrice?: number;
  customer?: string;
  status?: string;
  giftWrap?: boolean;
  due?: Date;
  trackingCode?: string;
}

export interface PlaybookWorld {
  readonly flags: Map<string, boolean>;
  readonly settings: Map<string, JsonLiteral>;
  readonly order: Order;
  releaseDate?: Date;
  queuePosition?: number;
  banner?: string;
  isolated?: IsolatedRunnerState;
  readonly runtime: StepRuntimeHelpers;
}

export function createPlaybookWorld(): Omit<PlaybookWorld, "runtime"> {
  return {
    flags: new Map(),
    settings: new Map(),
    order: {},
  };
}
