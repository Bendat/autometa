import type { StepRuntimeHelpers } from "@autometa/executor";

export interface PlaybookWorld {
  readonly flags: Map<string, boolean>;
  releaseDate?: Date;
  queuePosition?: number;
  banner?: string;
  readonly runtime: StepRuntimeHelpers;
}

export function createPlaybookWorld(): Omit<PlaybookWorld, "runtime"> {
  return {
    flags: new Map(),
  };
}
