import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import {
  registerTestListener,
  resetEventBus,
  type ScenarioEventMetadata,
  type ScenarioOutcome,
} from "@autometa/events";
import { parseGherkin } from "@autometa/gherkin";
import type { QuarantineHold } from "@autometa/project/pure";
import { createExecutionAdapter, createScopes } from "@autometa/scopes";
import { buildTestPlan } from "@autometa/test-builder";

import { registerFeaturePlan } from "../execute-plan";
import type { ExecutorRuntime } from "../types";

interface World {
  readonly n?: number;
}

/** One scenario on line 3, and an outline on line 6 with three rows (two Examples blocks: two rows, then one). */
const SOURCE = `Feature: Till

  Scenario: the till rings up a sale
    When it is poked

  Scenario Outline: the till rings up <n>
    When it is poked

    Examples:
      | n |
      | 1 |
      | 2 |

    Examples: later
      | n |
      | 3 |
`;

const entry = {
  feature: "features/till.feature",
  scenario: "the till rings up a sale",
  reason: "The till drops the second sale",
  owner: "till-team",
  since: "2026-12-01",
  issue: "TILL-9",
} as const;

const hold = (overrides: Partial<QuarantineHold> = {}): QuarantineHold => ({ index: 0, line: 3, entry, ...overrides });

/** A runtime that keeps each registered test's title and body. */
function createRuntime(extra: Partial<ExecutorRuntime> = {}) {
  const tests: Array<{ title: string; run: () => Promise<void>; timeout: number | undefined }> = [];
  const suite = Object.assign((_title: string, handler: () => void) => handler(), {
    skip: vi.fn(),
    only: vi.fn(),
  });
  const test = Object.assign(
    (title: string, handler: () => Promise<void>, timeout?: number) => {
      tests.push({ title, run: handler, timeout });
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

interface Setup {
  /** What the poke does, given the zero-based number of the call. */
  readonly act: (call: number) => void | Promise<void>;
  readonly quarantine?: readonly QuarantineHold[];
  readonly config?: ExecutorConfig;
  readonly runtime?: Partial<ExecutorRuntime>;
  readonly dryRun?: boolean;
  /** A step timeout so long that only the scenario's own can end a hanging step. */
  readonly stepTimeout?: number;
}

function setup(options: Setup) {
  const scopes = createScopes<World>();
  let calls = 0;
  const poke = (): void | Promise<void> => {
    const call = calls;
    calls += 1;
    return options.act(call);
  };
  scopes.feature("Till", () => {
    scopes.scenario("the till rings up a sale", () => {
      scopes.when(/^it is poked$/, poke, options.stepTimeout !== undefined ? { timeout: options.stepTimeout } : undefined);
    });
    scopes.scenarioOutline("the till rings up <n>", () => {
      scopes.when(/^it is poked$/, poke);
    });
  });
  const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
  const plan = buildTestPlan({ feature: parseGherkin(SOURCE), adapter });
  const created = createRuntime(options.runtime);
  registerFeaturePlan({
    plan,
    adapter,
    runtime: created.runtime,
    config: options.config ?? ({ test: { timeout: 5000 } } as ExecutorConfig),
    ...(options.quarantine ? { quarantine: options.quarantine } : {}),
    ...(options.dryRun !== undefined ? { dryRun: options.dryRun } : {}),
  });
  return { tests: created.tests };
}

function listen() {
  resetEventBus();
  const completed: Array<ScenarioEventMetadata | undefined> = [];
  const off = registerTestListener({
    onScenarioCompleted: ({ event }) => {
      completed.push(event.metadata);
    },
  });
  return { completed, off };
}

const fail = (): void => {
  throw new Error("the till dropped the sale");
};

beforeEach(() => {
  delete process.env.AUTOMETA_STRICT;
});

afterEach(() => {
  delete process.env.AUTOMETA_STRICT;
  vi.restoreAllMocks();
});

describe("a quarantined scenario that hangs past the scenario's timeout", () => {
  const hang = async (): Promise<void> => {
    // Longer than the scenario's timeout, short enough that the abandoned step ends before the test does.
    await new Promise((resolve) => setTimeout(resolve, 300));
  };

  it("is held, with no retries or repetitions: the executor bounds the attempt before the host's timeout does", async () => {
    const { completed, off } = listen();
    const skipCurrentTest = vi.fn();
    const { tests } = setup({
      act: hang,
      stepTimeout: 60_000,
      quarantine: [hold()],
      config: { test: { timeout: 40 } } as ExecutorConfig,
      runtime: { skipCurrentTest },
    });

    await expect(tests[0]?.run()).resolves.toBeUndefined();
    off();

    expect(completed[0]).toMatchObject({ status: "failed", outcome: { status: "failed", quarantine: { state: "held" } } });
    expect(skipCurrentTest).toHaveBeenCalledWith("quarantined: The till drops the second sale");
  });

  it("gives the host's test room for the attempt's timeout and the wait for the abandoned attempt to clean up", () => {
    const { tests } = setup({ act: () => undefined, quarantine: [hold()], config: { test: { timeout: 5000 } } as ExecutorConfig });

    expect(tests[0]?.timeout).toBe(10_000);
    // A scenario no entry names keeps the host's timeout as it was.
    expect(tests[1]?.timeout).toBe(5000);
  });

  it("leaves a hang that nothing holds to the host, as before", async () => {
    const { tests } = setup({ act: hang, stepTimeout: 60_000, config: { test: { timeout: 40 } } as ExecutorConfig });

    // Unbounded: the step runs to its end, which is later than the scenario's timeout, and the scenario passes.
    await expect(tests[0]?.run()).resolves.toBeUndefined();
  });
});

describe("a quarantined scenario that fails", () => {
  it("does not fail the host's test, and the outcome says the entry held it", async () => {
    const { completed, off } = listen();
    const reportOutcome = vi.fn();
    const skipCurrentTest = vi.fn();
    const { tests } = setup({ act: fail, quarantine: [hold()], runtime: { reportOutcome, skipCurrentTest } });

    await expect(tests[0]?.run()).resolves.toBeUndefined();
    off();

    // The status stays what it was; the outcome carries the entry's facts and what became of it.
    const held = {
      status: "failed",
      attempts: 1,
      quarantine: {
        state: "held",
        reason: "The till drops the second sale",
        owner: "till-team",
        since: "2026-12-01",
        issue: "TILL-9",
      },
    } satisfies ScenarioOutcome;
    expect(completed[0]).toMatchObject({ status: "failed", outcome: held });
    expect(reportOutcome).toHaveBeenCalledWith(held);
    // A host that can skip a running test shows it skipped, with the reason.
    expect(skipCurrentTest).toHaveBeenCalledWith("quarantined: The till drops the second sale");
  });

  it("is passed with one warning line on a host that cannot skip a running test", async () => {
    const warn = vi.fn();
    const { tests } = setup({ act: fail, quarantine: [hold()], runtime: { warn } });

    await expect(tests[0]?.run()).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0]?.[0]);
    expect(line).toContain('"the till rings up a sale"');
    expect(line).toContain("failed");
    expect(line).toContain("held");
    expect(line).toContain("The till drops the second sale");
    expect(line).toContain("till-team");
    expect(line).toContain("since 2026-12-01");
    expect(line).toContain("TILL-9");
  });

  it("still fails the host's test when a strict error listener rejects: the harness failed, not the scenario", async () => {
    resetEventBus();
    const off = registerTestListener(
      {
        onError: () => Promise.reject(new Error("the error sink is down")),
      },
      { strict: true }
    );
    try {
      const skipCurrentTest = vi.fn();
      const { tests } = setup({ act: fail, quarantine: [hold()], runtime: { skipCurrentTest } });

      await expect(tests[0]?.run()).rejects.toThrow("the error sink is down");
      expect(skipCurrentTest).not.toHaveBeenCalled();
    } finally {
      off();
    }
  });

  describe.each([
    ["onStepStarted", "a scenario that would fail", fail],
    ["onStepStarted", "a scenario that would pass", () => undefined],
    ["onStepCompleted", "a scenario that would fail", fail],
    ["onStepCompleted", "a scenario that would pass", () => undefined],
  ] as const)("a strict %s listener that rejects, for %s", (hook, _what, act) => {
    it("fails the host's test with the listener's own error: the harness failed, so nothing is held", async () => {
      resetEventBus();
      const refusal = new Error(`the ${hook} listener refused`);
      const off = registerTestListener(
        {
          [hook]: () => Promise.reject(refusal),
        },
        { strict: true }
      );
      try {
        const skipCurrentTest = vi.fn();
        const warn = vi.fn();
        const { tests } = setup({ act, quarantine: [hold()], runtime: { skipCurrentTest, warn } });

        await expect(tests[0]?.run()).rejects.toBe(refusal);
        expect(skipCurrentTest).not.toHaveBeenCalled();
      } finally {
        off();
      }
    });

    it("is not retried: the scenario is not what failed", async () => {
      resetEventBus();
      let rejections = 0;
      const off = registerTestListener(
        {
          [hook]: () => {
            rejections += 1;
            return Promise.reject(new Error("refused"));
          },
        },
        { strict: true }
      );
      try {
        const { tests } = setup({ act, quarantine: [hold()], config: { test: { retries: 2, timeout: 5000 } } as ExecutorConfig });

        await expect(tests[0]?.run()).rejects.toThrow("refused");
        expect(rejections).toBe(1);
      } finally {
        off();
      }
    });
  });

  it("still fails the host's test when no entry names this scenario", async () => {
    const reportOutcome = vi.fn();
    const { tests } = setup({ act: fail, quarantine: [hold({ line: 99 })], runtime: { reportOutcome } });

    await expect(tests[0]?.run()).rejects.toThrow("the till dropped the sale");
    expect(reportOutcome).toHaveBeenCalledWith({ status: "failed", attempts: 1 });
  });

  it("applies no entry in a dry run", async () => {
    const skipCurrentTest = vi.fn();
    const { tests } = setup({ act: fail, quarantine: [hold()], dryRun: true, runtime: { skipCurrentTest } });

    await tests[0]?.run();

    expect(skipCurrentTest).not.toHaveBeenCalled();
  });

  it("is held after its retries are used up, and a retry that passes is held too (the problem is still there)", async () => {
    const { completed, off } = listen();
    const config = { test: { timeout: 5000, retries: 2 } } as ExecutorConfig;
    const warn = vi.fn();

    const never = setup({ act: fail, quarantine: [hold()], config, runtime: { warn } });
    await expect(never.tests[0]?.run()).resolves.toBeUndefined();
    expect(completed.at(-1)?.outcome).toMatchObject({ status: "failed", attempts: 3, quarantine: { state: "held" } });

    completed.length = 0;
    const once = setup({ act: (call) => (call === 0 ? fail() : undefined), quarantine: [hold()], config, runtime: { warn } });
    await expect(once.tests[0]?.run()).resolves.toBeUndefined();
    off();
    expect(completed.at(-1)?.outcome).toMatchObject({
      status: "passed",
      flaky: true,
      attempts: 2,
      quarantine: { state: "held" },
    });
    // It passed, so no AM7005: the entry is carrying a scenario that does still show its problem.
    expect(warn.mock.calls.map((call) => String(call[0])).join("\n")).not.toContain("AM7005");
  });

  it("is held when one of its repetitions fails, and follows the outcome over the repetitions", async () => {
    const { completed, off } = listen();
    const config = { test: { timeout: 5000, repeat: 3 } } as ExecutorConfig;
    const { tests } = setup({ act: (call) => (call === 1 ? fail() : undefined), quarantine: [hold()], config });

    await expect(tests[0]?.run()).resolves.toBeUndefined();
    off();

    const outcome = completed.at(-1)?.outcome as ScenarioOutcome;
    expect(outcome).toMatchObject({ status: "failed", quarantine: { state: "held" }, repeat: { of: 3, passed: 2, failed: 1 } });
  });

  it("holds only the outline rows an entry names", async () => {
    const { completed, off } = listen();
    // Rows are counted across the Examples blocks: row 2 is the one in the second block.
    const { tests } = setup({ act: fail, quarantine: [hold({ line: 6, rows: [2] })] });
    // The scenario is the first test and the outline's three rows follow it.
    expect(tests).toHaveLength(4);

    await expect(tests[1]?.run()).rejects.toThrow("the till dropped the sale");
    await expect(tests[2]?.run()).rejects.toThrow("the till dropped the sale");
    await expect(tests[3]?.run()).resolves.toBeUndefined();
    off();

    expect(completed.map((metadata) => (metadata?.outcome as ScenarioOutcome | undefined)?.quarantine?.state)).toEqual([
      undefined,
      undefined,
      "held",
    ]);
  });

  it("holds every row when the entry names the whole outline", async () => {
    const { tests } = setup({ act: fail, quarantine: [hold({ line: 6 })] });
    // The scenario is the first test; the rest are the outline's rows.
    for (const test of tests.slice(1)) {
      await expect(test.run()).resolves.toBeUndefined();
    }
  });
});

describe("a quarantined scenario that passes", () => {
  it("passes the host's test with an AM7005 warning naming the entry to remove", async () => {
    const { completed, off } = listen();
    const reportOutcome = vi.fn();
    const warn = vi.fn();
    const skipCurrentTest = vi.fn();
    const { tests } = setup({ act: () => undefined, quarantine: [hold({ index: 3 })], runtime: { reportOutcome, warn, skipCurrentTest } });

    await expect(tests[0]?.run()).resolves.toBeUndefined();
    off();

    const outcome = completed[0]?.outcome as ScenarioOutcome;
    expect(outcome).toMatchObject({ status: "passed", quarantine: { state: "passed", owner: "till-team" } });
    expect(reportOutcome).toHaveBeenCalledWith(outcome);
    expect(skipCurrentTest).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0]?.[0]);
    expect(line).toContain("AM7005");
    expect(line).toContain("autometa.quarantine.json, entries[3]");
    expect(line).toContain("Remove");
  });

  it("fails with AM7005 under AUTOMETA_STRICT, as the scenario's own failure", async () => {
    process.env.AUTOMETA_STRICT = "1";
    const { completed, off } = listen();
    const { tests } = setup({ act: () => undefined, quarantine: [hold({ index: 3 })] });

    await expect(tests[0]?.run()).rejects.toThrow(/AM7005/);
    off();

    expect(completed[0]).toMatchObject({
      status: "failed",
      outcome: { status: "failed", quarantine: { state: "passed" } },
    });
    expect(String((completed[0]?.error as Error).message)).toContain("AM7005");
  });

  it("does not fail under AUTOMETA_STRICT when it only passed after a retry: it is held", async () => {
    process.env.AUTOMETA_STRICT = "1";
    const config = { test: { timeout: 5000, retries: 1 } } as ExecutorConfig;
    const { tests } = setup({ act: (call) => (call === 0 ? fail() : undefined), quarantine: [hold()], config });

    await expect(tests[0]?.run()).resolves.toBeUndefined();
  });

  it("fails under AUTOMETA_STRICT only when every repetition passed first time", async () => {
    process.env.AUTOMETA_STRICT = "1";
    const config = { test: { timeout: 5000, repeat: 2 } } as ExecutorConfig;
    const { tests } = setup({ act: () => undefined, quarantine: [hold()], config });

    await expect(tests[0]?.run()).rejects.toThrow(/AM7005/);
  });
});
