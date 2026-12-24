import { describe, expect, it, vi } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import { registerTestListener } from "@autometa/events";
import type { SimpleFeature } from "@autometa/gherkin";
import { createExecutionAdapter, createScopes } from "@autometa/scopes";
import { buildTestPlan } from "@autometa/test-builder";

import { registerFeaturePlan } from "../execute-plan";
import { ScenarioPendingError } from "../pending";
import type { ExecutorRuntime } from "../types";

const feature: SimpleFeature = {
  id: "feature-1",
  keyword: "Feature",
  language: "en",
  name: "Shared",
  uri: "features/shared.feature",
  description: "",
  tags: [],
  elements: [
    {
      id: "scenario-1",
      keyword: "Scenario",
      name: "one scenario, two runs",
      description: "",
      tags: [],
      steps: [{ id: "s1", keyword: "Given", text: "a gate", location: { line: 3, column: 1 } }],
      location: { line: 2, column: 1 },
    },
  ],
  comments: [],
  location: { line: 1, column: 1 },
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A runtime that runs one scenario's test body twice at once, as a load's virtual users do (VU check L1): the first run
 * ends pending, and is still in its After hook while the second starts, passes and ends.
 */
describe("two runs of one scenario in one process", () => {
  it("each concludes with its own result", async () => {
    let calls = 0;
    let afters = 0;
    const scopes = createScopes<object>();
    scopes.feature("Shared", () => {
      scopes.scenario("one scenario, two runs", () => {
        scopes.given("a gate", () => {
          calls += 1;
          if (calls === 1) {
            throw new ScenarioPendingError("the gate is shut");
          }
        });
      });
    });
    // The first run is still in its After hook when the second starts, passes and ends.
    scopes.afterScenario(async () => {
      afters += 1;
      if (afters === 1) {
        await sleep(30);
      }
    });
    const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
    const plan = buildTestPlan({ feature, adapter });
    const tests: Array<() => Promise<void>> = [];
    const skipCurrentTest = vi.fn();
    const outcomes: string[] = [];
    const runtime = {
      suite: Object.assign((_title: string, handler: () => void) => handler(), { skip: vi.fn(), only: vi.fn() }),
      test: Object.assign((_title: string, handler: () => Promise<void>) => void tests.push(handler), {
        skip: vi.fn(),
        only: vi.fn(),
      }),
      beforeAll: vi.fn(),
      afterAll: vi.fn(),
      beforeEach: vi.fn(),
      afterEach: vi.fn(),
      currentTestName: vi.fn(),
      skipCurrentTest,
      reportOutcome: (outcome: { status: string }) => void outcomes.push(outcome.status),
    } as unknown as ExecutorRuntime;
    const completed: string[] = [];
    const dispose = registerTestListener(
      {
        onScenarioCompleted: ({ event }) => {
          completed.push(String(event.metadata?.status));
        },
      },
      { name: "concurrent-runs" }
    );
    try {
      registerFeaturePlan({ plan, adapter, runtime, config: { test: {} } as ExecutorConfig });
      const [body] = tests;
      if (body === undefined) throw new Error("no test was registered");
      const first = body();
      await sleep(5);
      await Promise.all([first, body()]);
    } finally {
      dispose();
    }

    expect(completed.sort()).toEqual(["passed", "pending"]);
    expect(outcomes.sort()).toEqual(["passed", "pending"]);
    expect(skipCurrentTest).toHaveBeenCalledTimes(1);
    expect(skipCurrentTest).toHaveBeenCalledWith("the gate is shut");
  });
});
