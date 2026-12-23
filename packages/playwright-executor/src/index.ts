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

import { projectRootOf } from "./bridge";
import { scenarioTest, type DeclaredFixture } from "./fixtures";
import { createHostSteps } from "./host-steps";
import { attachScenarioView, installScenarioListeners } from "./listener";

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
 * The folder a feature's relative uri starts from, and the view's files are written relative to: the project's root, as
 * `@autometa/project` recorded it, else where Playwright runs.
 */
const projectRoot = projectRootOf;

/**
 * A scenario's test body (D-135 item 7): run it, then attach the scenario's view to the test. Done where no step is open, so
 * Playwright files the view on the test and not under the last step.
 */
const scenarioBody =
  (handler: () => void | Promise<void>, timeout?: number) =>
  async (): Promise<void> => {
    if (timeout) {
      test.setTimeout(timeout);
    }
    try {
      await handler();
    } finally {
      await attachScenarioView();
    }
  };

/**
 * Create an ExecutorRuntime for Playwright, whose scenarios ask for `declared` of Playwright's `page` and `context`
 * (`page` brings `context`).
 *
 * Playwright has a different structure than Vitest/Jest:
 * - test.describe() for suites
 * - test() for tests
 * - test.beforeAll(), test.afterAll(), test.beforeEach(), test.afterEach() for hooks
 */
function createPlaywrightRuntime(declared: readonly DeclaredFixture[] = []): ExecutorRuntime {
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
    test(title, scenarioTest(declared, scenarioBody(handler, timeout)));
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
    test.only(title, scenarioTest(declared, scenarioBody(handler, timeout)));
  };

  const todoTest = function todo(title: string, _reason?: string): void {
    // Playwright doesn't have native todo, use skip
    test.skip(title, () => undefined);
  };

  // A scenario the executor will not run, with why (`tag-filter`, `skip-tag`, `no-steps`) as the description of its
  // `skip` annotation: Playwright's reports show it, and `AutometaReporter` tells a scenario the tag filter left out apart.
  const skipWithReason = (title: string, reason: string): void => {
    test.skip(title, { annotation: { type: "skip", description: reason } }, () => undefined);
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
    skipWithReason,
  }) as TestFn;

  return {
    suite,
    test: testFn,
    // What a step, a hook and a retry are in Playwright's report: a `test.step` (D-135).
    ...createHostSteps(projectRoot),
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
export type { DeclaredFixture } from "./fixtures";

export interface ExecuteOptions<World> {
  readonly plan: TestPlan<World>;
  readonly adapter: ScopeExecutionAdapter<World>;
  readonly config: ExecutorConfig;
  /** The quarantine entries that hold in this feature (`FeatureEntry.quarantine`): a scenario one names is held, not failed. */
  readonly quarantine?: ExecuteFeatureOptions<World>["quarantine"];
  /**
   * Which of Playwright's `page` and `context` the feature's scenarios are given (D-192): what its node and the nodes
   * above it declare with `playwright: [...]`. `page` brings `context` with it; `request` and `browserName` are always
   * given.
   */
  readonly playwrightFixtures?: readonly DeclaredFixture[];
}

/**
 * Execute a feature test plan using Playwright.
 *
 * This is the main entry point for the generated bridge code.
 */
export function execute<World>(options: ExecuteOptions<World>): void {
  // Attachments and the scenario's view travel from the events of the worker that runs the scenario.
  installScenarioListeners(projectRoot);
  registerFeaturePlan({
    plan: options.plan,
    adapter: options.adapter,
    config: options.config,
    ...(options.quarantine ? { quarantine: options.quarantine } : {}),
    runtime: options.playwrightFixtures?.length ? createPlaywrightRuntime(options.playwrightFixtures) : playwrightRuntime,
  });
}

export default { execute, playwrightRuntime };
