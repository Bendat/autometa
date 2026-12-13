import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import {
  registerTestListener,
  resetEventBus,
  type ScenarioEventMetadata,
  type ScenarioEventStatus,
  type StepEventMetadata,
} from "@autometa/events";
import type { SimpleFeature, SimpleStep } from "@autometa/gherkin";
import { createExecutionAdapter, createScopes, type HookContext } from "@autometa/scopes";
import { buildTestPlan, type ScenarioStatus } from "@autometa/test-builder";

import { registerFeaturePlan } from "../execute-plan";
import { endScenario, isScenarioEndSignal, ScenarioEndSignal } from "../scenario-end";
import type { ExecutorRuntime } from "../types";

interface World {
  readonly value?: number;
}

function step(id: string, keyword: string, text: string, line: number): SimpleStep {
  return { id, keyword, text, location: { line, column: 1 } };
}

function createFeature(steps: SimpleStep[]): SimpleFeature {
  return {
    id: "feature-1",
    keyword: "Feature",
    language: "en",
    name: "Judged feature",
    uri: "features/judged.feature",
    description: "",
    tags: [],
    elements: [
      {
        id: "scenario-1",
        keyword: "Scenario",
        name: "a graded answer",
        description: "",
        tags: [],
        steps,
        location: { line: 2, column: 1 },
      },
    ],
    comments: [],
    location: { line: 1, column: 1 },
  };
}

/** A runtime that collects the registered tests, so the test can run them and see what each throws. */
function createRuntime(extra: Partial<ExecutorRuntime> = {}) {
  const tests: Array<() => Promise<void>> = [];
  const suite = Object.assign((_title: string, handler: () => void) => handler(), {
    skip: vi.fn(),
    only: vi.fn(),
  });
  const test = Object.assign(
    (_title: string, handler: () => Promise<void>) => {
      tests.push(handler);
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
    ...extra,
  } as unknown as ExecutorRuntime;
  return { runtime, tests };
}

type Ender = () => void;

function setup(
  grade: Ender,
  options: {
    runtime?: Partial<ExecutorRuntime>;
    afterSeen?: Array<string | undefined>;
    beforeFails?: boolean;
  } = {}
) {
  const scopes = createScopes<World>();
  const { feature, scenario, given, when, then, afterScenario } = scopes;
  const calls: string[] = [];
  feature("Judged feature", () => {
    if (options.beforeFails) {
      scopes.beforeScenario("set up", () => {
        throw new Error("the set-up failed");
      });
    }
    if (options.afterSeen) {
      const seen = options.afterSeen;
      afterScenario("record the status", (context: HookContext<World>) => {
        seen.push((context.metadata as { scenario?: { status?: string } } | undefined)?.scenario?.status);
      });
    }
    scenario("a graded answer", () => {
      given("an answer", () => {
        calls.push("given");
      });
      when("the judge grades it", () => {
        calls.push("when");
        grade();
      });
      then("the answer is accepted", () => {
        calls.push("then");
      });
    });
  });
  const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
  const plan = buildTestPlan({
    feature: createFeature([
      step("s1", "Given", "an answer", 3),
      step("s2", "When", "the judge grades it", 4),
      step("s3", "Then", "the answer is accepted", 5),
    ]),
    adapter,
  });
  const created = createRuntime(options.runtime);
  registerFeaturePlan({ plan, adapter, runtime: created.runtime, config: { test: {} } as ExecutorConfig });
  return { tests: created.tests, calls };
}

function listen() {
  resetEventBus();
  const completed: Array<ScenarioEventMetadata | undefined> = [];
  const steps: Array<{ index?: number; status?: string; error?: unknown }> = [];
  const off = registerTestListener({
    onScenarioCompleted: ({ event }) => {
      completed.push(event.metadata);
    },
    onStepCompleted: ({ event }) => {
      const metadata = event.metadata as StepEventMetadata | undefined;
      steps.push({ index: metadata?.index, status: metadata?.status, error: metadata?.error });
    },
  });
  return { completed, steps, off };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("endScenario", () => {
  it.each<[ScenarioEventStatus & ("inconclusive" | "judge-error" | "budget-exceeded"), string]>([
    ["inconclusive", "the judge abstained"],
    ["judge-error", "the judge returned no verdict"],
    ["budget-exceeded", "the token budget ran out"],
  ])("ends a scenario %s: the step fails, the later steps skip, the host's test throws", async (status, reason) => {
    const { completed, steps, off } = listen();
    const reportOutcome = vi.fn();
    const { tests, calls } = setup(() => endScenario({ status, reason }), { runtime: { reportOutcome } });

    for (const run of tests) {
      await expect(run()).rejects.toThrow(`${status}: ${reason}`);
    }
    off();

    expect(calls).toEqual(["given", "when"]);
    expect(steps).toMatchObject([
      { index: 0, status: "passed" },
      { index: 1, status: "failed", error: expect.any(ScenarioEndSignal) },
      { index: 2, status: "skipped" },
    ]);
    expect(completed).toHaveLength(1);
    expect(completed[0]).toMatchObject({
      status,
      result: { status, reason },
      outcome: { status, attempts: 1 },
    });
    expect(reportOutcome).toHaveBeenCalledWith({ status, attempts: 1 });
  });

  it("gives the host's test an error whose message starts with the status", async () => {
    const { off } = listen();
    const { tests } = setup(() => endScenario({ status: "inconclusive", reason: "the judge abstained" }));
    let thrown: unknown;
    await tests[0]?.().catch((error: unknown) => {
      thrown = error;
    });
    off();
    expect((thrown as Error).message.startsWith("inconclusive:")).toBe(true);
  });

  it("tells the After hooks the scenario's status", async () => {
    const { off } = listen();
    const afterSeen: Array<string | undefined> = [];
    const { tests } = setup(() => endScenario({ status: "budget-exceeded", reason: "out of tokens" }), {
      afterSeen,
    });
    await tests[0]?.().catch(() => undefined);
    off();
    expect(afterSeen).toEqual(["budget-exceeded"]);
  });

  it("is not a failure for a reader that only counts failed scenarios: the status says what it was", async () => {
    const { completed, off } = listen();
    const { tests } = setup(() => endScenario({ status: "judge-error", reason: "the judge timed out" }));
    await tests[0]?.().catch(() => undefined);
    off();
    expect(completed[0]?.status).not.toBe("failed");
  });
});

describe("a scenario's outcome", () => {
  it("is on a passed scenario, with one attempt", async () => {
    const { completed, off } = listen();
    const reportOutcome = vi.fn();
    const { tests } = setup(() => undefined, { runtime: { reportOutcome } });
    await tests[0]?.();
    off();
    expect(completed[0]).toMatchObject({ status: "passed", outcome: { status: "passed", attempts: 1 } });
    expect(reportOutcome).toHaveBeenCalledWith({ status: "passed", attempts: 1 });
  });

  it("is on a failed scenario, and equals the event's status", async () => {
    const { completed, off } = listen();
    const { tests } = setup(() => {
      throw new Error("the answer was wrong");
    });
    await expect(tests[0]?.()).rejects.toThrow("the answer was wrong");
    off();
    expect(completed[0]).toMatchObject({ status: "failed", outcome: { status: "failed", attempts: 1 } });
  });
});

describe("a scenario whose Before hook failed", () => {
  it("is failed, not pending, though no step ran", async () => {
    const { completed, off } = listen();
    const reportOutcome = vi.fn();
    const { tests, calls } = setup(() => undefined, { beforeFails: true, runtime: { reportOutcome } });
    await expect(tests[0]?.()).rejects.toThrow("the set-up failed");
    off();
    expect(calls).toEqual([]);
    expect(completed[0]).toMatchObject({ status: "failed", outcome: { status: "failed", attempts: 1 } });
    expect(reportOutcome).toHaveBeenCalledWith({ status: "failed", attempts: 1 });
  });
});

describe("the seven statuses", () => {
  it("are the same in the plan as in the events", () => {
    // The plan's `ScenarioStatus` is written out in `@autometa/test-builder`, which does not depend on the events.
    expectTypeOf<ScenarioStatus>().toEqualTypeOf<ScenarioEventStatus>();
  });
});

describe("the end signal", () => {
  it("is recognised by its brand, as a pending error is", () => {
    const signal = new ScenarioEndSignal({ status: "inconclusive", reason: "x" });
    expect(isScenarioEndSignal(signal)).toBe(true);
    expect(isScenarioEndSignal(new Error("inconclusive: x"))).toBe(false);
    const foreign = Object.assign(new Error("inconclusive: x"), { [Symbol.for("@autometa/executor/scenario-end")]: true });
    expect(isScenarioEndSignal(foreign)).toBe(true);
  });

  it("starts its message with the status and trims the reason", () => {
    expect(new ScenarioEndSignal({ status: "judge-error", reason: "  no verdict \n" }).message).toBe("judge-error: no verdict");
    expect(new ScenarioEndSignal({ status: "inconclusive", reason: "" }).message).toBe("inconclusive");
  });

  it("refuses a status that is not one of the three", () => {
    expect(() => endScenario({ status: "failed" as never, reason: "x" })).toThrow(TypeError);
    expect(() => endScenario({ status: undefined as never, reason: "x" })).toThrow(/inconclusive/);
  });
});
