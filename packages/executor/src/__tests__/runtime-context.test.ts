import { AsyncLocalStorage } from "node:async_hooks";

import { describe, expect, it, vi } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import type { SimpleFeature, SimpleStep } from "@autometa/gherkin";
import { createExecutionAdapter, createScopes } from "@autometa/scopes";
import { buildTestPlan } from "@autometa/test-builder";

import { registerFeaturePlan } from "../execute-plan";
import { ScenarioPendingError } from "../pending";
import type { ExecutorRuntime } from "../types";

/**
 * The runtime contract for a host that runs tests at the same time: `currentTestName()`, `skipCurrentTest()` and
 * `reportOutcome()` take no test identity, because the executor calls them inside the async context of the test's own
 * body (and a step runs inside it too). A runtime that answers from an `AsyncLocalStorage` it opens around each test
 * therefore tells concurrent tests apart. These tests pin that promise with such a runtime.
 */
interface TestContext {
  readonly title: string;
  skipped?: { reason?: string };
  outcome?: { status: string };
}

const testContext = new AsyncLocalStorage<TestContext>();

const step = (id: string, text: string, line: number): SimpleStep => ({ id, keyword: "Given", text, location: { line, column: 1 } });

const feature = (): SimpleFeature => ({
  id: "feature-1",
  keyword: "Feature",
  language: "en",
  name: "Concurrent",
  uri: "features/concurrent.feature",
  description: "",
  tags: [],
  elements: ["alpha", "beta", "gamma"].map((name, index) => ({
    id: `scenario-${name}`,
    keyword: "Scenario",
    name,
    description: "",
    tags: [],
    steps: [step(`step-${name}`, `the ${name} step`, 3 + index * 3)],
    location: { line: 2 + index * 3, column: 1 },
  })),
  comments: [],
  location: { line: 1, column: 1 },
});

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** A runtime that runs every registered test at the same time, and answers the three calls from the running test's context. */
function createConcurrentRuntime() {
  const registered: Array<{ title: string; handler: () => Promise<void> }> = [];
  const contexts = new Map<string, TestContext>();
  const runtime = {
    suite: Object.assign((_title: string, handler: () => void) => handler(), { skip: vi.fn(), only: vi.fn() }),
    test: Object.assign(
      (title: string, handler: () => Promise<void>) => {
        registered.push({ title, handler });
      },
      { skip: vi.fn(), only: vi.fn() }
    ),
    beforeAll: vi.fn(),
    afterAll: vi.fn(),
    beforeEach: vi.fn(),
    afterEach: vi.fn(),
    currentTestName: () => testContext.getStore()?.title,
    skipCurrentTest: (reason?: string) => {
      const context = testContext.getStore();
      if (context) {
        context.skipped = reason === undefined ? {} : { reason };
      }
    },
    reportOutcome: (outcome: { status: string }) => {
      const context = testContext.getStore();
      if (context) {
        context.outcome = outcome;
      }
    },
  } as unknown as ExecutorRuntime;
  return {
    runtime,
    contexts,
    /** Starts every registered test before any has finished, each in a context of its own. */
    async runAll(): Promise<void> {
      await Promise.all(
        registered.map(({ title, handler }) => {
          const context: TestContext = { title };
          contexts.set(title, context);
          return testContext.run(context, handler);
        })
      );
    },
  };
}

describe("a runtime that runs tests at the same time", () => {
  it("is asked, inside each test's own context, for the name, the skip and the outcome of that test", async () => {
    const names: Record<string, Array<string | undefined>> = { alpha: [], beta: [], gamma: [] };
    const created = createConcurrentRuntime();
    const scopes = createScopes<object>();
    scopes.feature("Concurrent", () => {
      scopes.scenario("alpha", () => {
        scopes.given("the alpha step", async () => {
          names.alpha?.push(created.runtime.currentTestName());
          await sleep(20);
          names.alpha?.push(created.runtime.currentTestName());
        });
      });
      scopes.scenario("beta", () => {
        scopes.given("the beta step", async () => {
          await sleep(5);
          names.beta?.push(created.runtime.currentTestName());
          throw new ScenarioPendingError("beta is not ready");
        });
      });
      scopes.scenario("gamma", () => {
        scopes.given("the gamma step", async () => {
          await sleep(10);
          names.gamma?.push(created.runtime.currentTestName());
        });
      });
    });
    const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
    const plan = buildTestPlan({ feature: feature(), adapter });
    registerFeaturePlan({ plan, adapter, runtime: created.runtime, config: { test: {} } as ExecutorConfig });

    await created.runAll();

    // A step runs inside the test, so it reads its own test's name, before and after the others have run.
    expect(names).toEqual({ alpha: ["alpha", "alpha"], beta: ["beta"], gamma: ["gamma"] });
    // The skip reached the context of the pending scenario's test, and no other.
    expect(created.contexts.get("alpha")?.skipped).toBeUndefined();
    expect(created.contexts.get("beta")?.skipped).toEqual({ reason: "beta is not ready" });
    expect(created.contexts.get("gamma")?.skipped).toBeUndefined();
    // Each test was told its own outcome.
    expect(created.contexts.get("alpha")?.outcome?.status).toBe("passed");
    expect(created.contexts.get("beta")?.outcome?.status).toBe("pending");
    expect(created.contexts.get("gamma")?.outcome?.status).toBe("passed");
  });
});
