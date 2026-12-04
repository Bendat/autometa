import { CucumberRunner } from "@autometa/runner";

export interface BaseWorld {
  readonly state: Record<string, unknown>;
  /** Ordered record of the hooks that ran in this scenario. */
  readonly lifecycle: string[];
}

export const baseRunner = CucumberRunner.builder<BaseWorld>()
  .withWorld<BaseWorld>({ state: {}, lifecycle: [] })
  .derivable();
