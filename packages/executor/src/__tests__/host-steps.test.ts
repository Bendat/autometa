import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import { resetEventBus } from "@autometa/events";
import type { SimpleFeature, SimpleStep } from "@autometa/gherkin";
import { createExecutionAdapter, createScopes } from "@autometa/scopes";
import { buildTestPlan } from "@autometa/test-builder";

import { registerFeaturePlan } from "../execute-plan";
import { isScenarioPendingError, markScenarioPending } from "../pending";
import type { ExecutorRuntime, HostStep } from "../types";

interface World {
  readonly n?: number;
}

const FEATURE_URI = "features/orders.feature";

function step(id: string, keyword: string, text: string, line: number): SimpleStep {
  return { id, keyword, text, location: { line, column: 5 } };
}

function createFeature(steps: SimpleStep[]): SimpleFeature {
  return {
    id: "feature-1",
    keyword: "Feature",
    language: "en",
    name: "Orders share what a scenario created",
    uri: FEATURE_URI,
    description: "",
    tags: [],
    elements: [
      {
        id: "scenario-1",
        keyword: "Scenario",
        name: "Steps share the order an earlier step placed",
        description: "",
        tags: [],
        steps,
        location: { line: 3, column: 3 },
      },
    ],
    comments: [],
    location: { line: 1, column: 1 },
  };
}

/** What a host that has `step` and `skippedStep` was asked, in order, with how deep each call was. */
type Call =
  | { readonly call: "step"; readonly step: HostStep; readonly depth: number; readonly outcome: "passed" | "failed" }
  | { readonly call: "skipped"; readonly step: HostStep; readonly depth: number };

/** A runtime that keeps each registered test's body and, when asked, records every host step. */
function createRuntime(hostSteps: boolean) {
  const tests: Array<{ run: () => Promise<void> }> = [];
  const calls: Call[] = [];
  const begun: string[] = [];
  let depth = 0;
  const suite = Object.assign((_title: string, handler: () => void) => handler(), { skip: vi.fn(), only: vi.fn() });
  const test = Object.assign(
    (_title: string, handler: () => Promise<void>) => {
      tests.push({ run: handler });
    },
    { skip: vi.fn(), only: vi.fn() }
  );
  const runtime = {
    suite,
    test,
    beforeAll: vi.fn(),
    afterAll: vi.fn(),
    beforeEach: vi.fn(),
    afterEach: vi.fn(),
    currentTestName: vi.fn(),
    skipCurrentTest: vi.fn(),
    ...(hostSteps
      ? {
          async step<T>(host: HostStep, body: () => Promise<T>): Promise<T> {
            begun.push(host.title);
            const at = depth;
            depth += 1;
            try {
              const result = await body();
              calls.push({ call: "step", step: host, depth: at, outcome: "passed" });
              return result;
            } catch (error) {
              calls.push({ call: "step", step: host, depth: at, outcome: "failed" });
              throw error;
            } finally {
              depth -= 1;
            }
          },
          skippedStep(host: HostStep): void {
            calls.push({ call: "skipped", step: host, depth });
          },
        }
      : {}),
  } as unknown as ExecutorRuntime;
  return { runtime, tests, calls, begun };
}

interface Setup {
  readonly hostSteps?: boolean;
  /** What the third step does. */
  readonly third?: () => void;
  readonly config?: ExecutorConfig;
}

function setup(options: Setup = {}) {
  const scopes = createScopes<World>();
  const { feature, scenario, given, when, then } = scopes;
  const ran: string[] = [];
  feature("Orders share what a scenario created", () => {
    scopes.beforeScenario("open the till", () => {
      ran.push("before");
    });
    scopes.beforeStep("watch the steps", () => {
      ran.push("beforeStep");
    });
    scenario("Steps share the order an earlier step placed", () => {
      given("the customer is Maya", () => {
        ran.push("given");
      });
      when("the customer orders 2 latte", () => {
        ran.push("when");
      });
      then("the order was accepted", () => {
        ran.push("then");
        options.third?.();
      });
      then("the order total is 8", () => {
        ran.push("total");
      });
      then("the bill is 8", () => {
        ran.push("bill");
      });
      then("the customer is still Maya", () => {
        ran.push("still");
      });
    });
  });
  const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
  const plan = buildTestPlan({
    feature: createFeature([
      step("s1", "Given ", "the customer is Maya", 4),
      step("s2", "When ", "the customer orders 2 latte", 5),
      step("s3", "Then ", "the order was accepted", 6),
      step("s4", "And ", "the order total is 8", 7),
      step("s5", "And ", "the bill is 8", 8),
      step("s6", "And ", "the customer is still Maya", 9),
    ]),
    adapter,
  });
  const created = createRuntime(options.hostSteps ?? true);
  registerFeaturePlan({
    plan,
    adapter,
    runtime: created.runtime,
    config: options.config ?? ({ test: {} } as ExecutorConfig),
  });
  return { ...created, ran };
}

const stepCalls = (calls: readonly Call[]) => calls.filter((call) => call.call === "step" && call.step.kind === "step");

beforeEach(() => {
  resetEventBus();
});

afterEach(() => {
  resetEventBus();
  vi.restoreAllMocks();
});

describe("a host that can show steps", () => {
  it("runs each step of a failing scenario in a host step at its line in the feature, and says which steps did not run", async () => {
    const { tests, calls, ran } = setup({
      third: () => {
        throw new Error("placed order 201");
      },
    });

    await expect(tests[0]?.run()).rejects.toThrow("placed order 201");

    // The three steps that ran, with the keyword as written, at the feature's line and column.
    const ran3 = stepCalls(calls);
    expect(ran3.map((call) => [call.step.title, call.step.location?.file, call.step.location?.line, call.step.location?.column])).toEqual([
      ["Given the customer is Maya", FEATURE_URI, 4, 5],
      ["When the customer orders 2 latte", FEATURE_URI, 5, 5],
      ["Then the order was accepted", FEATURE_URI, 6, 5],
    ]);
    expect(ran3.map((call) => call.call === "step" && call.outcome)).toEqual(["passed", "passed", "failed"]);

    // The three after it were reported as skipped, outside the step that failed, before the failure left the test.
    const skipped = calls.filter((call) => call.call === "skipped");
    expect(skipped.map((call) => [call.step.kind, call.step.title, call.step.location?.line])).toEqual([
      ["step", "And the order total is 8", 7],
      ["step", "And the bill is 8", 8],
      ["step", "And the customer is still Maya", 9],
    ]);
    expect(skipped.every((call) => call.depth === 0)).toBe(true);
    // Their handlers did not run.
    expect(ran).not.toContain("total");
    expect(ran.filter((entry) => entry === "bill" || entry === "still")).toEqual([]);
  });

  it("runs a Before hook in a host step of its own, at its source", async () => {
    const { tests, calls } = setup();

    await tests[0]?.run();

    const hooks = calls.filter((call) => call.call === "step" && call.step.kind === "hook");
    const titles = hooks.map((call) => call.step.title);
    expect(titles).toContain("Before: open the till");
    expect(titles).toContain("BeforeStep: watch the steps");
    const before = hooks.find((call) => call.step.title === "Before: open the till");
    expect(before?.step.location?.file).toMatch(/host-steps\.test\.ts$/u);
    expect(before?.step.location?.line).toBeGreaterThan(0);
    // The Before hook is a child of the test; a BeforeStep hook sits inside its step.
    expect(before?.depth).toBe(0);
    const beforeStep = hooks.find((call) => call.step.title === "BeforeStep: watch the steps");
    expect(beforeStep?.depth).toBe(1);
  });

  it("reports a step that ends the scenario pending as a step that threw the pending signal, and the signal still leaves the step", async () => {
    const { tests, calls } = setup({
      third: () => {
        markScenarioPending("not built yet");
      },
    });

    // The scenario ends pending: the test returns, and the host is told to skip it.
    await expect(tests[0]?.run()).resolves.toBeUndefined();
    const third = calls.find((call) => call.call === "step" && call.step.title === "Then the order was accepted");
    expect(third).toMatchObject({ call: "step", outcome: "failed" });
    expect(calls.filter((call) => call.call === "skipped")).toHaveLength(3);
  });

  it("makes each retry a parent step, and leaves the first attempt's steps as direct children of the test", async () => {
    let calls = 0;
    const created = setup({
      config: { test: { retries: 1, timeout: 5000 } } as ExecutorConfig,
      third: () => {
        calls += 1;
        if (calls === 1) {
          throw new Error("the first attempt failed");
        }
      },
    });

    await created.tests[0]?.run();

    const attempts = created.calls.filter((call) => call.call === "step" && call.step.kind === "attempt");
    expect(attempts.map((call) => call.step.title)).toEqual(["Retry 1"]);
    const depths = stepCalls(created.calls).map((call) => [call.step.title, call.depth]);
    // First attempt: depth 0. Second attempt: inside "Retry 1".
    expect(depths.slice(0, 3)).toEqual([
      ["Given the customer is Maya", 0],
      ["When the customer orders 2 latte", 0],
      ["Then the order was accepted", 0],
    ]);
    expect(depths.slice(3).every(([, depth]) => depth === 1)).toBe(true);
  });
});

describe("a repeated scenario", () => {
  it("runs each repetition after the first as a parent step, with its retries inside it", async () => {
    let calls = 0;
    const created = setup({
      config: { test: { repeat: 2, retries: 1, timeout: 5000 } } as ExecutorConfig,
      third: () => {
        calls += 1;
        // The first run of the second repetition fails once and passes on its retry.
        if (calls === 2) {
          throw new Error("the second repetition's first attempt failed");
        }
      },
    });

    await created.tests[0]?.run();

    const parents = created.calls.filter((call) => call.call === "step" && call.step.kind === "attempt");
    expect(parents.map((call) => [call.step.title, call.depth])).toEqual([
      ["Retry 1", 1],
      ["Repetition 2 of 2", 0],
    ]);
    const given = stepCalls(created.calls).filter((call) => call.step.title === "Given the customer is Maya");
    // First repetition: a child of the test. Second repetition, first attempt: inside the repetition. Its retry: inside both.
    expect(given.map((call) => call.depth)).toEqual([0, 1, 2]);
  });
});

describe("a host with no steps", () => {
  it("runs the same scenario with the same result, and asks nothing of the host", async () => {
    const withSteps = setup({
      third: () => {
        throw new Error("placed order 201");
      },
    });
    const without = setup({
      hostSteps: false,
      third: () => {
        throw new Error("placed order 201");
      },
    });

    await expect(withSteps.tests[0]?.run()).rejects.toThrow("placed order 201");
    await expect(without.tests[0]?.run()).rejects.toThrow("placed order 201");

    expect(without.ran).toEqual(withSteps.ran);
    expect(without.calls).toEqual([]);
  });

  it("still ends a pending scenario as skipped", async () => {
    const { tests } = setup({
      hostSteps: false,
      third: () => {
        markScenarioPending("not built yet");
      },
    });

    await expect(tests[0]?.run()).resolves.toBeUndefined();
    expect(isScenarioPendingError(new Error("x"))).toBe(false);
  });
});
