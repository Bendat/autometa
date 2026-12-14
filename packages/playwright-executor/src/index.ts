/**
 * Playwright Executor for Autometa
 *
 * Provides an ExecutorRuntime that maps Playwright's test primitives
 * to the common Autometa execution interface.
 */

import type { ExecutorConfig } from "@autometa/config";
import type { ScopeExecutionAdapter } from "@autometa/scopes";
import type { TestPlan } from "@autometa/test-builder";
import type { ExecutorRuntime, SuiteFn, TestFn } from "@autometa/executor";
import { registerFeaturePlan, type ExecuteFeatureOptions } from "@autometa/executor";
import { test as base } from "@playwright/test";

/** What a worker gets for the end-of-worker work (see `afterWorker`): closing a pool of connections can take a while. */
const WORKER_END_TIMEOUT_MS = 60_000;

// What ends with the worker (D-111). Playwright tears a worker-scoped fixture down when it ends the worker process: after
// the last test it ran, or after a failed one, when it starts another worker. One automatic fixture carries the end of
// everything the suite tree keeps for a worker, so every test of this runtime declares it and every worker ends it.
const workerEnd = new Set<() => unknown>();
const test = base.extend<object, { autometaWorkerEnd: void }>({
  autometaWorkerEnd: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      await use();
      for (const handler of [...workerEnd]) {
        await handler();
      }
    },
    { scope: "worker", auto: true, timeout: WORKER_END_TIMEOUT_MS },
  ],
});

// Re-export Playwright's own `test` and `expect`, unchanged: the worker fixture above belongs to the tests this runtime
// declares, and a spec file's own `test` keeps the fixtures it had.
export { test, expect } from "@playwright/test";

/**
 * Create an ExecutorRuntime for Playwright.
 *
 * Playwright has a different structure than Vitest/Jest:
 * - test.describe() for suites
 * - test() for tests
 * - test.beforeAll(), test.afterAll(), test.beforeEach(), test.afterEach() for hooks
 */
function createPlaywrightRuntime(): ExecutorRuntime {
  // Create suite function with skip/only variants
  const baseSuite = function suite(
    title: string,
    handler: () => void,
    _timeout?: number
  ): void {
    test.describe(title, handler);
  };

  const skipSuite = function skip(
    title: string,
    handler: () => void,
    _timeout?: number
  ): void {
    test.describe.skip(title, handler);
  };

  const onlySuite = function only(
    title: string,
    handler: () => void,
    _timeout?: number
  ): void {
    test.describe.only(title, handler);
  };

  // Build the suite object with circular references
  const suite = Object.assign(baseSuite, {
    skip: Object.assign(skipSuite, {
      skip: skipSuite as SuiteFn,
      only: onlySuite as SuiteFn,
    }),
    only: Object.assign(onlySuite, {
      skip: skipSuite as SuiteFn,
      only: onlySuite as SuiteFn,
    }),
  }) as SuiteFn;

  // Create test function with skip/only variants
  const baseTest = function testFn(
    title: string,
    handler: () => void | Promise<void>,
    timeout?: number
  ): void {
    if (timeout) {
      test(title, async () => {
        test.setTimeout(timeout);
        await handler();
      });
    } else {
      test(title, handler);
    }
  };

  const skipTest = function skip(
    title: string,
    handler: () => void | Promise<void>,
    _timeout?: number
  ): void {
    test.skip(title, handler);
  };

  const onlyTest = function only(
    title: string,
    handler: () => void | Promise<void>,
    timeout?: number
  ): void {
    if (timeout) {
      test.only(title, async () => {
        test.setTimeout(timeout);
        await handler();
      });
    } else {
      test.only(title, handler);
    }
  };

  const todoTest = function todo(title: string, _reason?: string): void {
    // Playwright doesn't have native todo, use skip
    test.skip(title, () => undefined);
  };

  // Build the test object with circular references
  const testFn = Object.assign(baseTest, {
    skip: Object.assign(skipTest, {
      skip: skipTest as TestFn,
      only: onlyTest as TestFn,
    }),
    only: Object.assign(onlyTest, {
      skip: skipTest as TestFn,
      only: onlyTest as TestFn,
    }),
    todo: todoTest,
  }) as TestFn;

  return {
    suite,
    test: testFn,
    // Inside a running test: Playwright records it as skipped, with the reason, and stops the body.
    skipCurrentTest: (reason?: string) => {
      test.skip(true, reason);
    },
    // Playwright loads every spec file in its runner process and again in each worker that
    // runs one of its tests. Report a feature where nothing runs from the runner process only.
    // TEST_WORKER_INDEX is set by Playwright in worker processes at run time; it is not a build input.
    // eslint-disable-next-line turbo/no-undeclared-env-vars
    reportsSkippedFeatures: () => process.env.TEST_WORKER_INDEX === undefined,
    beforeAll: (handler, timeout) => {
      test.beforeAll(async () => {
        if (timeout) {
          test.setTimeout(timeout);
        }
        await handler();
      });
    },
    afterAll: (handler, timeout) => {
      test.afterAll(async () => {
        if (timeout) {
          test.setTimeout(timeout);
        }
        await handler();
      });
    },
    beforeEach: (handler, timeout) => {
      test.beforeEach(async () => {
        if (timeout) {
          test.setTimeout(timeout);
        }
        await handler();
      });
    },
    // The end of the Playwright worker process, not of a spec file or a feature: see `workerEnd`. A handler given again
    // (every feature of the worker registers the same one) runs once.
    afterWorker: (handler) => {
      workerEnd.add(handler);
    },
    afterEach: (handler, timeout) => {
      test.afterEach(async () => {
        if (timeout) {
          test.setTimeout(timeout);
        }
        await handler();
      });
    },
    currentTestName: () => {
      // Playwright doesn't expose current test name the same way
      // Return undefined for now
      return undefined;
    },
    warn: (message: string) => {
      console.warn(message);
    },
    logError: (error: Error) => {
      console.error(error);
    },
  };
}

/**
 * The default Playwright runtime instance.
 */
export const playwrightRuntime: ExecutorRuntime = createPlaywrightRuntime();

/**
 * Options for executing a feature with Playwright.
 */
export interface ExecuteOptions<World> {
  readonly plan: TestPlan<World>;
  readonly adapter: ScopeExecutionAdapter<World>;
  readonly config: ExecutorConfig;
  /** The quarantine entries that hold in this feature (`FeatureEntry.quarantine`): a scenario one names is held, not failed. */
  readonly quarantine?: ExecuteFeatureOptions<World>["quarantine"];
}

/**
 * Execute a feature test plan using Playwright.
 *
 * This is the main entry point for the generated bridge code.
 */
export function execute<World>(options: ExecuteOptions<World>): void {
  registerFeaturePlan({
    plan: options.plan,
    adapter: options.adapter,
    config: options.config,
    ...(options.quarantine ? { quarantine: options.quarantine } : {}),
    runtime: playwrightRuntime,
  });
}

export default { execute, playwrightRuntime };
