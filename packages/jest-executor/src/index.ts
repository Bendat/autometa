import type { ExecutorConfig } from "@autometa/config";
import type { ScopeExecutionAdapter } from "@autometa/scopes";
import type { TestPlan } from "@autometa/test-builder";

import type { ExecutorRuntime } from "@autometa/executor";
import { registerFeaturePlan, type ExecuteFeatureOptions } from "@autometa/executor";

declare const describe: ExecutorRuntime["suite"];
declare const it: ExecutorRuntime["test"];
declare const beforeAll: ExecutorRuntime["beforeAll"];
declare const afterAll: ExecutorRuntime["afterAll"];
declare const beforeEach: ExecutorRuntime["beforeEach"];
declare const afterEach: ExecutorRuntime["afterEach"];
declare const expect: { getState(): { currentTestName?: string } };

const runtime: ExecutorRuntime = {
  suite: describe,
  test: it,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  // A `describe.only` whose tests are all skipped focuses nothing in Jest.
  focusRequiresRunnableTest: true,
  currentTestName: () => expect.getState().currentTestName,
  warn: (message: string) => {
    console.warn(message);
  },
  logError: (error: Error) => {
    console.error(error);
  },
};

export interface ExecuteOptions<World> {
  readonly plan: TestPlan<World>;
  readonly adapter: ScopeExecutionAdapter<World>;
  readonly config: ExecutorConfig;
  /** The quarantine entries that hold in this feature (`FeatureEntry.quarantine`): a scenario one names is held, not failed. */
  readonly quarantine?: ExecuteFeatureOptions<World>["quarantine"];
}

export function execute<World>(options: ExecuteOptions<World>): void {
  registerFeaturePlan({
    plan: options.plan,
    adapter: options.adapter,
    config: options.config,
    ...(options.quarantine ? { quarantine: options.quarantine } : {}),
    runtime,
  });
}

export default { execute };