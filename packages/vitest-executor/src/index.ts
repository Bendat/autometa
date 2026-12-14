import { AsyncLocalStorage } from "node:async_hooks";

import type { ExecutorConfig } from "@autometa/config";
import type { ScopeExecutionAdapter } from "@autometa/scopes";
import type { TestPlan } from "@autometa/test-builder";

import type { ExecutorRuntime } from "@autometa/executor";
import { registerFeaturePlan, type ExecuteFeatureOptions } from "@autometa/executor";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

/** The running test's context, so a scenario that ends pending can ask the host to report it as skipped. */
const running = new AsyncLocalStorage<{ skip(note?: string): void }>();

const VARIANTS = ["skip", "only", "concurrent", "sequential"] as const;

/** `it`, or one of its variants, running each handler where `running` holds the test's context. */
const withContext = (base: unknown): ExecutorRuntime["test"] => {
  const original = base as ((title: string, handler: (context: never) => unknown, timeout?: number) => void) & Record<string, unknown>;
  const wrapped = ((title: string, handler: () => void | Promise<void>, timeout?: number) => {
    original(title, (context: { skip(note?: string): void }) => running.run(context, handler), timeout);
  }) as ExecutorRuntime["test"];
  for (const name of VARIANTS) {
    if (typeof original[name] === "function") {
      let variant: ExecutorRuntime["test"] | undefined;
      Object.defineProperty(wrapped, name, { get: () => (variant ??= withContext(original[name])), enumerable: true });
    }
  }
  if (typeof original["todo"] === "function") {
    wrapped.todo = original["todo"] as NonNullable<ExecutorRuntime["test"]["todo"]>;
  }
  return wrapped;
};

const runtime: ExecutorRuntime = {
  suite: describe as ExecutorRuntime["suite"],
  test: withContext(it),
  skipCurrentTest: (reason) => {
    running.getStore()?.skip(reason);
  },
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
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
