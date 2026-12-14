import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import {
  registerTestListener,
  resetEventBus,
  type ScenarioEventMetadata,
  type ScenarioEventStatus,
} from "@autometa/events";
import type { SimpleFeature, SimpleStep } from "@autometa/gherkin";
import { createExecutionAdapter, createScopes } from "@autometa/scopes";
import { buildTestPlan } from "@autometa/test-builder";

import { registerFeaturePlan } from "../execute-plan";
import { ScenarioPendingError } from "../pending";
import { countRepetitions, endsRepeating, reduceRepetitions } from "../repeat";
import type { ExecutorRuntime } from "../types";

interface World {
  readonly n?: number;
}

function step(id: string, keyword: string, text: string, line: number): SimpleStep {
  return { id, keyword, text, location: { line, column: 1 } };
}

function createFeature(steps: SimpleStep[]): SimpleFeature {
  return {
    id: "feature-1",
    keyword: "Feature",
    language: "en",
    name: "Repeated feature",
    uri: "features/repeated.feature",
    description: "",
    tags: [],
    elements: [
      {
        id: "scenario-1",
        keyword: "Scenario",
        name: "a scenario that is repeated",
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

/** A runtime that keeps each registered test's body and the timeout the host was given for it. */
function createRuntime(extra: Partial<ExecutorRuntime> = {}) {
  const tests: Array<{ run: () => Promise<void>; timeout: number | undefined }> = [];
  const suite = Object.assign((_title: string, handler: () => void) => handler(), {
    skip: vi.fn(),
    only: vi.fn(),
  });
  const test = Object.assign(
    (_title: string, handler: () => Promise<void>, timeout?: number) => {
      tests.push({ run: handler, timeout });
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

/** What an After hook is told about the scenario it follows. */
interface AfterMetadata {
  readonly status?: string;
  readonly error?: unknown;
}

interface Setup {
  /** The behaviour of the middle step, given the zero-based number of the call. */
  readonly act: (call: number) => void | Promise<void>;
  readonly config?: ExecutorConfig;
  readonly runtime?: Partial<ExecutorRuntime>;
  readonly undefinedStep?: boolean;
  /** Runs in the Before Scenario hook, given the zero-based number of the attempt. */
  readonly before?: (call: number) => void | Promise<void>;
  /** Runs in the After Scenario hook, given the zero-based number of the attempt. */
  readonly after?: (call: number, metadata: AfterMetadata) => void | Promise<void>;
  /** Runs in the Before Step hook, given the zero-based number of the step it has been called for, over all attempts. */
  readonly beforeStep?: (call: number) => void | Promise<void>;
}

function setup(options: Setup) {
  const scopes = createScopes<World>();
  const { feature, scenario, given, when, then } = scopes;
  const counts = { worlds: 0, before: 0, after: 0, act: 0, given: 0, then: 0 };
  feature("Repeated feature", () => {
    scopes.beforeScenario("count the attempts", async () => {
      const call = counts.before;
      counts.before += 1;
      await options.before?.(call);
    });
    let beforeSteps = 0;
    if (options.beforeStep) {
      scopes.beforeStep("watch the steps", async () => {
        const call = beforeSteps;
        beforeSteps += 1;
        await options.beforeStep?.(call);
      });
    }
    scopes.afterScenario("count the clean-ups", async (context) => {
      const call = counts.after;
      counts.after += 1;
      const scenario = (context.metadata as { scenario?: AfterMetadata } | undefined)?.scenario;
      await options.after?.(call, { status: scenario?.status, error: scenario?.error });
    });
    scenario("a scenario that is repeated", () => {
      given("a thing", () => {
        counts.given += 1;
      });
      when("it is poked", async () => {
        const call = counts.act;
        counts.act += 1;
        await options.act(call);
      });
      then("it holds", () => {
        counts.then += 1;
      });
    });
  });
  const adapter = createExecutionAdapter(scopes.plan(), {
    worldFactory: async () => {
      counts.worlds += 1;
      return {};
    },
  });
  const plan = buildTestPlan({
    feature: createFeature([
      step("s1", "Given", "a thing", 3),
      step("s2", "When", options.undefinedStep ? "nothing defines this" : "it is poked", 4),
      step("s3", "Then", "it holds", 5),
    ]),
    adapter,
  });
  const created = createRuntime(options.runtime);
  registerFeaturePlan({
    plan,
    adapter,
    runtime: created.runtime,
    config: options.config ?? ({ test: { repeat: 3, timeout: 5000 } } as ExecutorConfig),
  });
  return { tests: created.tests, counts };
}

function listen() {
  resetEventBus();
  const started: Array<ScenarioEventMetadata | undefined> = [];
  const completed: Array<ScenarioEventMetadata | undefined> = [];
  const off = registerTestListener({
    onScenarioStarted: ({ event }) => {
      started.push(event.metadata);
    },
    onScenarioCompleted: ({ event }) => {
      completed.push(event.metadata);
    },
  });
  return { started, completed, off };
}

beforeEach(() => {
  delete process.env.AUTOMETA_REPEAT;
  delete process.env.AUTOMETA_RETRIES;
});

afterEach(() => {
  delete process.env.AUTOMETA_REPEAT;
  delete process.env.AUTOMETA_RETRIES;
  vi.restoreAllMocks();
});

const config = (test: Record<string, unknown>) => ({ test }) as unknown as ExecutorConfig;

describe("test.repeat", () => {
  it("runs a scenario three times inside the host's one test, each repetition with a world of its own", async () => {
    const { started, completed, off } = listen();
    const reportOutcome = vi.fn();
    const { tests, counts } = setup({ act: () => undefined, runtime: { reportOutcome } });

    expect(tests).toHaveLength(1);
    await expect(tests[0]?.run()).resolves.toBeUndefined();
    off();

    expect(counts).toMatchObject({ worlds: 3, before: 3, after: 3, act: 3 });
    expect(started.map((metadata) => metadata?.repeat)).toEqual([
      { index: 0, of: 3 },
      { index: 1, of: 3 },
      { index: 2, of: 3 },
    ]);
    expect(completed.map((metadata) => metadata?.repeat)).toEqual([
      { index: 0, of: 3 },
      { index: 1, of: 3 },
      { index: 2, of: 3 },
    ]);
    // The outcome is on the scenario's last event, and on no other.
    expect(completed[0]).not.toHaveProperty("outcome");
    expect(completed[1]).not.toHaveProperty("outcome");
    expect(completed[2]?.outcome).toEqual({
      status: "passed",
      attempts: 3,
      repeat: { of: 3, passed: 3, failed: 0, other: 0 },
    });
    expect(reportOutcome).toHaveBeenCalledTimes(1);
    expect(reportOutcome).toHaveBeenCalledWith(completed[2]?.outcome);
  });

  it("fails the host's test when one repetition fails, after all three have run, with the first failure's error", async () => {
    const { completed, off } = listen();
    const reportOutcome = vi.fn();
    const { tests, counts } = setup({
      act: (call) => {
        if (call === 1) {
          throw new Error("the second poke failed");
        }
      },
      runtime: { reportOutcome },
    });

    await expect(tests[0]?.run()).rejects.toThrow("the second poke failed");
    off();

    // The count is the point: a failure does not stop the others.
    expect(counts).toMatchObject({ worlds: 3, act: 3 });
    expect(completed.map((metadata) => metadata?.status)).toEqual(["passed", "failed", "passed"]);
    expect(completed[2]?.outcome).toEqual({
      status: "failed",
      attempts: 3,
      repeat: { of: 3, passed: 2, failed: 1, other: 0 },
    });
    expect(reportOutcome).toHaveBeenCalledWith(completed[2]?.outcome);
  });

  it("throws the first failing repetition's error when several fail", async () => {
    const { off } = listen();
    const { tests } = setup({
      act: (call) => {
        if (call > 0) {
          throw new Error(`poke ${call} failed`);
        }
      },
    });
    await expect(tests[0]?.run()).rejects.toThrow("poke 1 failed");
    off();
  });

  it("restarts the attempt at 0 in each repetition when retries are on too", async () => {
    const { started, completed, off } = listen();
    const { tests, counts } = setup({
      // Every repetition fails on its first attempt and passes on its second.
      act: (call) => {
        if (call % 2 === 0) {
          throw new Error(`poke ${call} failed`);
        }
      },
      config: config({ repeat: 3, retries: 1, timeout: 5000 }),
    });

    await tests[0]?.run();
    off();

    expect(counts).toMatchObject({ worlds: 6, act: 6 });
    expect(completed.map((metadata) => [metadata?.repeat?.index, metadata?.attempt, metadata?.willBeRetried])).toEqual([
      [0, 0, true],
      [0, 1, false],
      [1, 0, true],
      [1, 1, false],
      [2, 0, true],
      [2, 1, false],
    ]);
    expect(started.map((metadata) => [metadata?.repeat?.index, metadata?.attempt])).toEqual([
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 1],
      [2, 0],
      [2, 1],
    ]);
    // Only the last event carries the outcome, and a scenario that needed a retry in any repetition is flaky.
    expect(completed.filter((metadata) => metadata?.outcome !== undefined)).toHaveLength(1);
    expect(completed[5]?.outcome).toEqual({
      status: "passed",
      attempts: 6,
      flaky: true,
      repeat: { of: 3, passed: 3, failed: 0, other: 0 },
    });
  });

  it("does not call a scenario flaky when only one repetition's retries were used and a later repetition failed", async () => {
    const { completed, off } = listen();
    const { tests } = setup({
      act: (call) => {
        // Repetition 0: fails, then passes. Repetition 1: fails twice (retries used up).
        if (call === 0 || call === 2 || call === 3) {
          throw new Error(`poke ${call} failed`);
        }
      },
      config: config({ repeat: 2, retries: 1, timeout: 5000 }),
    });

    await expect(tests[0]?.run()).rejects.toThrow("poke 3 failed");
    off();

    expect(completed[3]?.outcome).toEqual({
      status: "failed",
      attempts: 4,
      repeat: { of: 2, passed: 1, failed: 1, other: 0 },
    });
  });

  it("leaves an unrepeated scenario as it was: no repeat on any event", async () => {
    const { started, completed, off } = listen();
    const { tests } = setup({ act: () => undefined, config: config({ timeout: 5000 }) });

    await tests[0]?.run();
    off();

    expect(started).toHaveLength(1);
    expect(started[0]?.repeat).toBeUndefined();
    expect(completed[0]).not.toHaveProperty("repeat");
    expect(completed[0]?.outcome).toEqual({ status: "passed", attempts: 1 });
  });

  it("stops at a repetition that ends pending, since the reason will not change", async () => {
    const { completed, off } = listen();
    const reportOutcome = vi.fn();
    const { tests, counts } = setup({
      act: () => {
        throw new ScenarioPendingError("waiting on the till");
      },
      runtime: { reportOutcome, skipCurrentTest: vi.fn() },
    });

    await tests[0]?.run();
    off();

    expect(counts.act).toBe(1);
    expect(completed).toHaveLength(1);
    expect(completed[0]).toMatchObject({ status: "pending", repeat: { index: 0, of: 3 } });
    expect(completed[0]?.outcome).toEqual({
      status: "pending",
      attempts: 1,
      repeat: { of: 3, passed: 0, failed: 0, other: 1 },
    });
    expect(reportOutcome).toHaveBeenCalledTimes(1);
  });

  it("gives the host's test the scenario's timeout for every attempt of every repetition and every wait between them", () => {
    // 3 repetitions x (1 attempt) + 2 waits between repetitions = 5 timeouts.
    const { tests } = setup({ act: () => undefined, config: config({ repeat: 3, timeout: 5000 }) });
    expect(tests[0]?.timeout).toBe(25_000);
    // 2 repetitions x (2 attempts + 1 wait) + 1 wait between = 7 timeouts.
    const retried = setup({ act: () => undefined, config: config({ repeat: 2, retries: 1, timeout: 1000 }) });
    expect(retried.tests[0]?.timeout).toBe(7000);
  });
});

describe("AUTOMETA_REPEAT", () => {
  it("wins over test.repeat", async () => {
    process.env.AUTOMETA_REPEAT = "2";
    const { started, off } = listen();
    const { tests, counts } = setup({ act: () => undefined });
    await tests[0]?.run();
    off();
    expect(started).toHaveLength(2);
    expect(counts.worlds).toBe(2);
  });

  it("repeats once when set to 1, whatever the config says", async () => {
    process.env.AUTOMETA_REPEAT = "1";
    const { started, off } = listen();
    const { tests } = setup({ act: () => undefined });
    await tests[0]?.run();
    off();
    expect(started).toHaveLength(1);
    expect(started[0]?.repeat).toBeUndefined();
  });
});

describe("AM1022 for repeat", () => {
  it("refuses a repeat above 1 with no test.timeout, naming the setting", () => {
    expect(() => setup({ act: () => undefined, config: config({ repeat: 2 }) })).toThrow(
      /AM1022: test\.repeat is 2 but no test\.timeout is set/
    );
  });

  it("refuses a repeat from the environment with no test.timeout, naming the variable", () => {
    process.env.AUTOMETA_REPEAT = "5";
    expect(() => setup({ act: () => undefined, config: config({}) })).toThrow(
      /AM1022: AUTOMETA_REPEAT is 5 but no test\.timeout is set/
    );
  });

  it("refuses a repeat from the environment that is not a whole number of 1 or more", () => {
    for (const bad of ["0", "two", "1.5", "-1"]) {
      process.env.AUTOMETA_REPEAT = bad;
      expect(() => setup({ act: () => undefined, config: config({ timeout: 5000 }) })).toThrow(
        /AM1022: AUTOMETA_REPEAT must be a whole number of repetitions, 1 or more/
      );
    }
  });

  it("carries the exit code 2", () => {
    let error: unknown;
    try {
      setup({ act: () => undefined, config: config({ repeat: 2 }) });
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({ code: "AM1022", exitCode: 2 });
  });

  it("does not apply when repeat is 1, whatever the timeout", () => {
    expect(() => setup({ act: () => undefined, config: config({ repeat: 1 }) })).not.toThrow();
  });
});

describe("the rule over repetitions", () => {
  const of = (...statuses: ScenarioEventStatus[]) => statuses.map((status) => ({ status }));

  it("is failed when any repetition failed, whatever else happened", () => {
    expect(reduceRepetitions(of("passed", "failed", "passed"))).toBe("failed");
    expect(reduceRepetitions(of("inconclusive", "failed"))).toBe("failed");
    expect(reduceRepetitions(of("pending", "failed"))).toBe("failed");
  });

  it("is the first status that is not passed, when none failed", () => {
    expect(reduceRepetitions(of("passed", "inconclusive", "judge-error"))).toBe("inconclusive");
    expect(reduceRepetitions(of("passed", "skipped"))).toBe("skipped");
  });

  it("is passed when every repetition passed", () => {
    expect(reduceRepetitions(of("passed", "passed"))).toBe("passed");
  });

  it("counts the repetitions that ran, and says how many were planned", () => {
    expect(countRepetitions(of("passed", "failed", "inconclusive", "passed"), 20)).toEqual({
      of: 20,
      passed: 2,
      failed: 1,
      other: 1,
    });
  });

  it("stops the repeating at a repetition that is skipped or pending, and at no other", () => {
    expect(endsRepeating("skipped")).toBe(true);
    expect(endsRepeating("pending")).toBe(true);
    for (const status of ["passed", "failed", "inconclusive", "judge-error", "budget-exceeded"] as const) {
      expect(endsRepeating(status)).toBe(false);
    }
  });
});
