import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import {
  registerTestListener,
  resetEventBus,
  type ScenarioEventMetadata,
  type ScenarioOutcome,
} from "@autometa/events";
import type { SimpleFeature, SimpleStep } from "@autometa/gherkin";
import { createExecutionAdapter, createScopes } from "@autometa/scopes";
import { buildTestPlan } from "@autometa/test-builder";

import { attach, tryGetAttachmentContext } from "../attachments";
import { registerFeaturePlan } from "../execute-plan";
import { tryGetStepScope } from "../step-scope";
import { endScenario } from "../scenario-end";
import { ExecutionTimeoutError } from "../timeouts";
import type { AttachmentContext } from "../attachments";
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
    name: "Flaky feature",
    uri: "features/flaky.feature",
    description: "",
    tags: [],
    elements: [
      {
        id: "scenario-1",
        keyword: "Scenario",
        name: "a scenario that fails now and then",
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
  feature("Flaky feature", () => {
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
    scenario("a scenario that fails now and then", () => {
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
    config: options.config ?? ({ test: { retries: 2, timeout: 5000 } } as ExecutorConfig),
  });
  return { tests: created.tests, counts };
}

function listen() {
  resetEventBus();
  const started: number[] = [];
  const completed: Array<ScenarioEventMetadata | undefined> = [];
  const off = registerTestListener({
    onScenarioStarted: () => {
      started.push(started.length);
    },
    onScenarioCompleted: ({ event }) => {
      completed.push(event.metadata);
    },
  });
  return { started, completed, off };
}

const failOnce = (call: number): void => {
  if (call === 0) {
    throw new Error("the first poke failed");
  }
};

beforeEach(() => {
  delete process.env.AUTOMETA_RETRIES;
});

afterEach(() => {
  delete process.env.AUTOMETA_RETRIES;
  vi.restoreAllMocks();
});

describe("test.retries", () => {
  it("runs a scenario that fails once and then passes twice, and calls it flaky", async () => {
    const { started, completed, off } = listen();
    const reportOutcome = vi.fn();
    const { tests, counts } = setup({ act: failOnce, runtime: { reportOutcome } });

    await expect(tests[0]?.run()).resolves.toBeUndefined();
    off();

    // Two attempts, each with a world of its own and its own Before and After hooks.
    expect(started).toHaveLength(2);
    expect(counts).toMatchObject({ worlds: 2, before: 2, after: 2, act: 2 });
    expect(completed).toHaveLength(2);
    expect(completed[0]).toMatchObject({ status: "failed", attempt: 0, willBeRetried: true });
    expect(completed[0]).not.toHaveProperty("outcome");
    expect(completed[1]).toMatchObject({
      status: "passed",
      attempt: 1,
      willBeRetried: false,
      outcome: { status: "passed", flaky: true, attempts: 2 },
    });
    // Told once, about the last attempt, as the scenario's outcome.
    expect(reportOutcome).toHaveBeenCalledTimes(1);
    expect(reportOutcome).toHaveBeenCalledWith({ status: "passed", flaky: true, attempts: 2 });
  });

  it("makes the host's test fail when every attempt fails, with the last attempt's error", async () => {
    const { completed, off } = listen();
    const reportOutcome = vi.fn();
    const { tests, counts } = setup({
      act: (call) => {
        throw new Error(`poke ${call} failed`);
      },
      runtime: { reportOutcome },
    });

    await expect(tests[0]?.run()).rejects.toThrow("poke 2 failed");
    off();

    expect(counts).toMatchObject({ worlds: 3, before: 3, act: 3 });
    expect(completed.map((metadata) => [metadata?.attempt, metadata?.willBeRetried])).toEqual([
      [0, true],
      [1, true],
      [2, false],
    ]);
    const outcome = completed[2]?.outcome as ScenarioOutcome;
    expect(outcome).toEqual({ status: "failed", attempts: 3 });
    expect(reportOutcome).toHaveBeenCalledTimes(1);
    expect(reportOutcome).toHaveBeenCalledWith({ status: "failed", attempts: 3 });
  });

  it("stops at the first attempt that does not fail, and does not call a first-time pass flaky", async () => {
    const { started, completed, off } = listen();
    const { tests, counts } = setup({ act: () => undefined });

    await tests[0]?.run();
    off();

    expect(started).toHaveLength(1);
    expect(counts.worlds).toBe(1);
    expect(completed[0]).toMatchObject({ status: "passed", attempt: 0, willBeRetried: false });
    expect(completed[0]?.outcome).toEqual({ status: "passed", attempts: 1 });
  });

  it("does not retry an undefined step: it fails the same way every time", async () => {
    const { started, completed, off } = listen();
    const { tests, counts } = setup({ act: () => undefined, undefinedStep: true });

    await expect(tests[0]?.run()).rejects.toThrow(/AM2101/);
    off();

    expect(started).toHaveLength(1);
    expect(counts.worlds).toBe(1);
    expect(completed[0]).toMatchObject({ status: "failed", willBeRetried: false });
    expect(completed[0]?.outcome).toEqual({ status: "failed", attempts: 1 });
  });

  it("does not retry a failure that is a diagnostic, however it is thrown", async () => {
    const { started, off } = listen();
    const { DiagnosticError } = await import("@autometa/errors");
    const { tests } = setup({
      act: () => {
        throw new DiagnosticError("AM2513", "a fixture of a narrower scope was read");
      },
    });

    await expect(tests[0]?.run()).rejects.toThrow(/AM2513/);
    off();
    expect(started).toHaveLength(1);
  });

  it("does not retry a scenario that ended with no verdict", async () => {
    const { started, completed, off } = listen();
    const { tests } = setup({
      act: () => endScenario({ status: "inconclusive", reason: "the judge abstained" }),
    });

    await expect(tests[0]?.run()).rejects.toThrow("inconclusive: the judge abstained");
    off();
    expect(started).toHaveLength(1);
    expect(completed[0]).toMatchObject({ status: "inconclusive", willBeRetried: false });
  });

  it("retries a Before hook that failed on the first attempt only", async () => {
    const { completed, off } = listen();
    const scopes = createScopes<World>();
    let before = 0;
    scopes.feature("Flaky feature", () => {
      scopes.beforeScenario("warm up", () => {
        before += 1;
        if (before === 1) {
          throw new Error("the warm-up failed");
        }
      });
      scopes.scenario("a scenario that fails now and then", () => {
        scopes.given("a thing", () => undefined);
        scopes.when("it is poked", () => undefined);
        scopes.then("it holds", () => undefined);
      });
    });
    const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
    const plan = buildTestPlan({
      feature: createFeature([
        step("s1", "Given", "a thing", 3),
        step("s2", "When", "it is poked", 4),
        step("s3", "Then", "it holds", 5),
      ]),
      adapter,
    });
    const created = createRuntime();
    registerFeaturePlan({
      plan,
      adapter,
      runtime: created.runtime,
      config: { test: { retries: 1, timeout: 5000 } } as ExecutorConfig,
    });

    await created.tests[0]?.run();
    off();
    expect(completed.map((metadata) => metadata?.status)).toEqual(["failed", "passed"]);
    expect(completed[1]?.outcome).toEqual({ status: "passed", flaky: true, attempts: 2 });
  });

  it("does not retry a diagnostic that a failing After hook joined with its own error", async () => {
    const { started, off } = listen();
    const { DiagnosticError } = await import("@autometa/errors");
    const scopes = createScopes<World>();
    let before = 0;
    scopes.feature("Flaky feature", () => {
      scopes.beforeScenario("set up", () => {
        before += 1;
        throw new DiagnosticError("AM2513", "a fixture of a narrower scope was read");
      });
      scopes.afterScenario("tear down", () => {
        throw new Error("the teardown failed too");
      });
      scopes.scenario("a scenario that fails now and then", () => {
        scopes.given("a thing", () => undefined);
      });
    });
    const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
    const plan = buildTestPlan({ feature: createFeature([step("s1", "Given", "a thing", 3)]), adapter });
    const created = createRuntime();
    registerFeaturePlan({
      plan,
      adapter,
      runtime: created.runtime,
      config: { test: { retries: 2, timeout: 5000 } } as ExecutorConfig,
    });

    await expect(created.tests[0]?.run()).rejects.toThrow();
    off();
    expect(before).toBe(1);
    expect(started).toHaveLength(1);
  });

  it("gives the host's test the scenario's timeout for each attempt it may make, and for each wait for one to clean up", () => {
    const { tests } = setup({ act: () => undefined, config: { test: { retries: 2, timeout: 5000 } } as ExecutorConfig });
    // Three attempts, and the wait for each of the two that may be followed by another to clean up.
    expect(tests[0]?.timeout).toBe(25_000);
  });

  it("leaves the host's timeout as it was with no retries", () => {
    const { tests } = setup({ act: () => undefined, config: { test: { timeout: 5000 } } as ExecutorConfig });
    expect(tests[0]?.timeout).toBe(5000);
  });

  it("bounds each attempt by the scenario's timeout, and a timed-out attempt is retried", async () => {
    const { completed, off } = listen();
    const { tests } = setup({
      act: async (call) => {
        if (call === 0) {
          // Longer than the scenario's timeout, with a wide margin: the second attempt has to finish inside the same
          // timeout even when coverage instrumentation or a busy machine slows it down.
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      },
      config: { test: { retries: 1, timeout: 500 } } as ExecutorConfig,
    });
    // The step has its own timeout from the same setting, so the first attempt fails by a step timeout or by the scenario's.
    await tests[0]?.run();
    off();
    expect(completed.map((metadata) => metadata?.status)).toEqual(["failed", "passed"]);
    expect(completed[0]?.error).toBeInstanceOf(Error);
    expect(completed[1]?.outcome).toEqual({ status: "passed", flaky: true, attempts: 2 });
  });

  it("is not on without the setting", async () => {
    const { started, off } = listen();
    const { tests } = setup({
      act: failOnce,
      config: { test: { timeout: 5000 } } as ExecutorConfig,
    });
    await expect(tests[0]?.run()).rejects.toThrow("the first poke failed");
    off();
    expect(started).toHaveLength(1);
  });
});

describe("AUTOMETA_RETRIES", () => {
  it("overrides test.retries, and 0 turns them off", async () => {
    process.env.AUTOMETA_RETRIES = "0";
    const { started, off } = listen();
    const { tests } = setup({ act: failOnce });
    await expect(tests[0]?.run()).rejects.toThrow("the first poke failed");
    off();
    expect(started).toHaveLength(1);
  });

  it("turns retries on for a config that has none", async () => {
    process.env.AUTOMETA_RETRIES = "1";
    const { started, off } = listen();
    const { tests } = setup({ act: failOnce, config: { test: { timeout: 5000 } } as ExecutorConfig });
    await tests[0]?.run();
    off();
    expect(started).toHaveLength(2);
  });
});

describe("AM1022", () => {
  it("refuses retries with no test.timeout, naming the setting", () => {
    expect(() => setup({ act: () => undefined, config: { test: { retries: 1 } } as ExecutorConfig })).toThrow(
      /AM1022: test\.retries is 1 but no test\.timeout is set/
    );
  });

  it("refuses retries from the environment with no test.timeout, naming the variable", () => {
    process.env.AUTOMETA_RETRIES = "2";
    expect(() => setup({ act: () => undefined, config: { test: {} } as ExecutorConfig })).toThrow(
      /AM1022: AUTOMETA_RETRIES is 2 but no test\.timeout is set/
    );
  });

  it("refuses a value that is not a whole number", () => {
    process.env.AUTOMETA_RETRIES = "two";
    expect(() => setup({ act: () => undefined })).toThrow(/AM1022: AUTOMETA_RETRIES must be a whole number/);
  });

  it("carries exit code 2", () => {
    let error: unknown;
    try {
      setup({ act: () => undefined, config: { test: { retries: 1 } } as ExecutorConfig });
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({ code: "AM1022", exitCode: 2 });
  });

  it("does not apply when retries is 0, whatever the timeout", () => {
    expect(() => setup({ act: () => undefined, config: { test: { retries: 0 } } as ExecutorConfig })).not.toThrow();
  });
});

describe("an attempt that outlives its timeout", () => {
  let warnings: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warnings = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Every event the run emits, in order, with the attempt it says it belongs to. */
  function record() {
    resetEventBus();
    const events: Array<{ type: string; attempt?: number; stepText?: string; status?: string }> = [];
    const off = registerTestListener({
      onEvent: ({ event }) => {
        const metadata = event.metadata as ScenarioEventMetadata | undefined;
        const step = (event as { step?: { text?: string } }).step;
        events.push({
          type: event.type,
          ...(typeof metadata?.attempt === "number" ? { attempt: metadata.attempt } : {}),
          ...(step?.text ? { stepText: step.text } : {}),
          ...(typeof metadata?.status === "string" ? { status: metadata.status } : {}),
        });
      },
    });
    return { events, off };
  }

  function deferred() {
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { promise, release };
  }

  /** Lets what a released promise started run to its end, without the clock moving. */
  const settle = async (): Promise<void> => {
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);
  };

  it("cannot write to the next attempt when its step finishes late", async () => {
    vi.useFakeTimers();
    const { events, off } = record();
    const late = deferred();
    const reportOutcome = vi.fn();
    const { tests, counts } = setup({
      act: async (call) => {
        if (call === 0) {
          // Outlives the attempt's timeout, then records an attachment and fails.
          await late.promise;
          await attach("late", "text/plain");
          throw new Error("the abandoned attempt failed late");
        }
      },
      config: { test: { retries: 1, timeout: 1000 } } as ExecutorConfig,
      runtime: { reportOutcome },
    });

    const run = tests[0]?.run();
    // The attempt times out, and the retry waits the same time for it to clean up before it starts anyway.
    await vi.advanceTimersByTimeAsync(2000);
    await expect(run).resolves.toBeUndefined();
    expect(counts.act).toBe(2);

    const before = events.length;
    late.release();
    await settle();
    off();

    expect(events.slice(before)).toEqual([]);
    expect(reportOutcome).toHaveBeenCalledTimes(1);
    expect(reportOutcome).toHaveBeenCalledWith({ status: "passed", flaky: true, attempts: 2 });
    // The second attempt's steps all passed, and nothing of the first attempt came after its scenario completed.
    const completedAt = events.map((event) => event.type).indexOf("scenario.completed");
    const secondStart = events.findIndex((event, index) => index > completedAt && event.type === "scenario.started");
    expect(events.slice(completedAt + 1, secondStart).filter((event) => event.type.startsWith("step."))).toEqual([]);
    const secondAttempt = events.slice(secondStart);
    const stepStatuses = secondAttempt.filter((event) => event.type === "step.completed").map((event) => event.status);
    expect(stepStatuses).toEqual(["passed", "passed", "passed"]);
    expect(secondAttempt.at(-1)).toMatchObject({ type: "scenario.completed", status: "passed", attempt: 1 });
  });

  it("cannot run or write when its Before hook finishes late", async () => {
    vi.useFakeTimers();
    const { events, off } = record();
    const late = deferred();
    const reportOutcome = vi.fn();
    const { tests, counts } = setup({
      act: () => undefined,
      before: async (call) => {
        if (call === 0) {
          await late.promise;
        }
      },
      config: { test: { retries: 1, timeout: 1000 } } as ExecutorConfig,
      runtime: { reportOutcome },
    });

    const run = tests[0]?.run();
    await vi.advanceTimersByTimeAsync(2000);
    await expect(run).resolves.toBeUndefined();
    expect(counts.before).toBe(2);

    const before = events.length;
    const stepsBefore = { ...counts };
    late.release();
    await settle();
    off();

    // The abandoned attempt neither ran its steps nor told anyone anything.
    expect(events.slice(before)).toEqual([]);
    expect(counts.given).toBe(stepsBefore.given);
    expect(counts.act).toBe(stepsBefore.act);
    expect(reportOutcome).toHaveBeenCalledTimes(1);
    expect(reportOutcome).toHaveBeenCalledWith({ status: "passed", flaky: true, attempts: 2 });
  });

  it("runs no further step of an attempt that settles late, once the retry has started", async () => {
    vi.useFakeTimers();
    const late = deferred();
    const { tests, counts } = setup({
      act: async (call) => {
        if (call === 0) {
          await late.promise;
        }
      },
      config: { test: { retries: 1, timeout: 1000 } } as ExecutorConfig,
    });

    const run = tests[0]?.run();
    await vi.advanceTimersByTimeAsync(2000);
    await expect(run).resolves.toBeUndefined();
    // The second attempt ran every step once; the first is still inside its second step.
    expect(counts).toMatchObject({ given: 2, act: 2, then: 1 });

    late.release();
    await settle();

    expect(counts.then).toBe(1);
    expect(counts.given).toBe(2);
  });

  it("waits for the attempt that timed out to clean up before it starts the next", async () => {
    vi.useFakeTimers();
    const slowCleanUp = deferred();
    const order: string[] = [];
    const { tests } = setup({
      // The step hangs, and the timeout ends it; the After hook of the attempt is what is slow.
      act: async (call) => {
        if (call === 0) {
          await new Promise(() => undefined);
        }
      },
      before: (call) => {
        order.push(`before ${call}`);
      },
      after: async (call) => {
        order.push(`after ${call} begins`);
        if (call === 0) {
          await slowCleanUp.promise;
          order.push("after 0 ends");
        }
      },
      config: { test: { retries: 1, timeout: 1000 } } as ExecutorConfig,
    });

    const run = tests[0]?.run();
    await vi.advanceTimersByTimeAsync(1000);
    // The attempt has timed out and is still cleaning up: the retry has not started.
    expect(order).toEqual(["before 0", "after 0 begins"]);
    slowCleanUp.release();
    await vi.advanceTimersByTimeAsync(10);
    await expect(run).resolves.toBeUndefined();

    expect(order).toEqual(["before 0", "after 0 begins", "after 0 ends", "before 1", "after 1 begins"]);
    expect(warnings).not.toHaveBeenCalled();
  });

  it("starts the next attempt after one more timeout when the abandoned one never settles, and warns once", async () => {
    vi.useFakeTimers();
    const never = deferred();
    const order: string[] = [];
    const { tests } = setup({
      act: async (call) => {
        if (call === 0) {
          await never.promise;
        }
      },
      before: (call) => {
        order.push(`before ${call}`);
      },
      // The After hook of the first attempt never finishes.
      after: async (call) => {
        if (call === 0) {
          await never.promise;
        }
      },
      config: { test: { retries: 1, timeout: 1000 } } as ExecutorConfig,
    });

    const run = tests[0]?.run();
    await vi.advanceTimersByTimeAsync(1999);
    expect(order).toEqual(["before 0"]);
    await vi.advanceTimersByTimeAsync(1);
    await expect(run).resolves.toBeUndefined();

    expect(order).toEqual(["before 0", "before 1"]);
    expect(warnings).toHaveBeenCalledTimes(1);
    const [message, options] = warnings.mock.calls[0] as [string, { code: string; detail: string }];
    expect(options.code).toBe("AM3107");
    expect(message).toMatch(/did not finish cleaning up/);
    expect(options.detail).toContain("a scenario that fails now and then");
    expect(options.detail).toContain("attempt 1");
  });

  it("does not run the step of an attempt whose Before Step hook finishes after it timed out", async () => {
    vi.useFakeTimers();
    const late = deferred();
    const { tests, counts } = setup({
      act: () => undefined,
      beforeStep: async (call) => {
        if (call === 0) {
          await late.promise;
        }
      },
      config: { test: { retries: 1, timeout: 1000 } } as ExecutorConfig,
    });

    const run = tests[0]?.run();
    await vi.advanceTimersByTimeAsync(2000);
    await expect(run).resolves.toBeUndefined();
    // The second attempt ran each step once.
    expect(counts).toMatchObject({ given: 1, act: 1, then: 1 });

    late.release();
    await settle();

    // The first attempt's first step was never started.
    expect(counts).toMatchObject({ given: 1, act: 1, then: 1 });
  });

  it("does not start a setup hook of an attempt whose hook.started listener finishes after it timed out", async () => {
    vi.useFakeTimers();
    resetEventBus();
    const late = deferred();
    let held = false;
    const off = registerTestListener({
      onHookStarted: async () => {
        if (!held) {
          held = true;
          await late.promise;
        }
      },
    });
    const { tests, counts } = setup({
      act: () => undefined,
      config: { test: { retries: 1, timeout: 1000 } } as ExecutorConfig,
    });

    const run = tests[0]?.run();
    await vi.advanceTimersByTimeAsync(2000);
    await expect(run).resolves.toBeUndefined();
    // Only the second attempt's Before hook ran.
    expect(counts.before).toBe(1);

    late.release();
    await settle();
    off();

    // The first attempt's Before hook was never started.
    expect(counts.before).toBe(1);
  });

  it("runs the step-end finalizers of a step when its attempt times out, once", async () => {
    vi.useFakeTimers();
    const late = deferred();
    const finalized: number[] = [];
    const { tests } = setup({
      act: async (call) => {
        if (call === 0) {
          tryGetStepScope()?.onStepEnd(() => {
            finalized.push(call);
          });
          await late.promise;
        }
      },
      config: { test: { retries: 1, timeout: 1000 } } as ExecutorConfig,
    });

    const run = tests[0]?.run();
    await vi.advanceTimersByTimeAsync(1000);
    // At the timeout, not when the step settles: a poll would be stopped here, and not run on beside the retry.
    expect(finalized).toEqual([0]);
    late.release();
    await vi.advanceTimersByTimeAsync(10);
    await expect(run).resolves.toBeUndefined();
    await settle();
    expect(finalized).toEqual([0]);
  });

  it("tells the After hooks of an abandoned attempt about that attempt, not about the retry", async () => {
    vi.useFakeTimers();
    const late = deferred();
    const seen: AfterMetadata[] = [];
    const { tests } = setup({
      act: () => undefined,
      before: async (call) => {
        if (call === 0) {
          await late.promise;
        }
      },
      after: (_call, metadata) => {
        seen.push(metadata);
      },
      config: { test: { retries: 1, timeout: 1000 } } as ExecutorConfig,
    });

    const run = tests[0]?.run();
    // The attempt times out and so does the wait for it: the retry starts, and passes.
    await vi.advanceTimersByTimeAsync(2000);
    await expect(run).resolves.toBeUndefined();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.status).toBe("passed");

    late.release();
    await settle();

    // The first attempt's After hook runs now, and it was a timeout.
    expect(seen).toHaveLength(2);
    expect(seen[1]?.status).toBe("failed");
    expect(String((seen[1]?.error as Error | undefined)?.message)).toMatch(/timed out/);
  });
});

describe("the attempt token on the attachment context", () => {
  it("is one object for every step and hook of an attempt, and a new one for each attempt on the same pickle", async () => {
    const inHooks: Array<AttachmentContext | undefined> = [];
    const inSteps: Array<AttachmentContext | undefined> = [];
    const { tests } = setup({
      before: () => {
        inHooks.push(tryGetAttachmentContext());
      },
      act: (call) => {
        inSteps.push(tryGetAttachmentContext());
        if (call < 2) {
          throw new Error(`poke ${call} failed`);
        }
      },
    });

    await tests[0]?.run();

    // Three attempts, one Before Scenario hook and one poke each; all of them are on one pickle.
    expect(inSteps).toHaveLength(3);
    const pickles = new Set(inSteps.map((context) => context?.pickle));
    expect(pickles.size).toBe(1);
    const tokens = inSteps.map((context) => context?.attempt);
    expect(tokens.every((token) => typeof token === "object" && token !== null)).toBe(true);
    expect(new Set(tokens).size).toBe(3);
    // The Before Scenario hook of an attempt carries the token of the steps that follow it.
    expect(inHooks.map((context) => context?.attempt)).toEqual(tokens);
  });

  it("is the same object for the steps of one attempt that makes no retry", async () => {
    const seen: Array<AttachmentContext | undefined> = [];
    const { tests } = setup({
      act: () => {
        seen.push(tryGetAttachmentContext());
      },
      beforeStep: () => {
        seen.push(tryGetAttachmentContext());
      },
    });

    await tests[0]?.run();

    // The poke's own reading and a Before Step hook's for each of the three steps, all on one attempt.
    expect(seen).toHaveLength(4);
    expect(new Set(seen.map((context) => context?.attempt)).size).toBe(1);
    expect(seen[0]?.attempt).toBeDefined();
  });
});

describe("the scenario timeout error", () => {
  it("names the scenario", () => {
    const error = new ExecutionTimeoutError("scenario", '"a slow one"', 30);
    expect(error.message).toBe('Scenario "a slow one" timed out after 30ms');
    expect(error.subject).toBe("scenario");
  });
});
