/**
 * Playbook: step and scenario event payloads.
 *
 * Runs every feature in `reporting/features` through the real vitest runner,
 * with the reporter from `reporting/support/step-reporter.events.ts`
 * registered via `events` in `reporting/autometa.config.ts`, then asserts on
 * what that reporter received.
 */
import { beforeAll, describe, expect, it } from "vitest";

import type { StepReportRecord } from "../reporting/support/step-reporter.events";
import { recordsFor, runReportingProject, type ReportingRun } from "./run-reporting-project";

type StepCompletedRecord = Extract<StepReportRecord, { kind: "step.completed" }>;

/** `kind #index status` for each record, to compare emission order at a glance. */
function timeline(records: readonly StepReportRecord[]): string[] {
  return records.map((record) => {
    switch (record.kind) {
      case "step.started":
        return `step.started #${record.index}`;
      case "step.completed":
        return `step.completed #${record.index} ${record.status}`;
      case "scenario.started":
        return "scenario.started";
      default:
        return `${record.kind} ${record.status}`;
    }
  });
}

function completedSteps(records: readonly StepReportRecord[]): StepCompletedRecord[] {
  return records.filter((record): record is StepCompletedRecord => record.kind === "step.completed");
}

function scenarioCompleted(records: readonly StepReportRecord[]) {
  const completed = records.find((record) => record.kind === "scenario.completed");
  if (!completed || completed.kind !== "scenario.completed") {
    throw new Error("scenario.completed was not reported");
  }
  return completed;
}

let run: ReportingRun;

beforeAll(async () => {
  // The skipped and parked features are covered by skipped-scenarios.integration.test.ts.
  run = await runReportingProject({
    features: [
      "features/checkout.feature",
      "features/failures.feature",
      "features/background-failure.feature",
    ],
  });
}, 120_000);

describe("running the reporting project", () => {
  it("runs through vitest and fails only the scenarios that fail on purpose", () => {
    // failures.feature and background-failure.feature contain failing
    // scenarios, so the runner exits non-zero.
    expect(run.exitCode, run.output).not.toBe(0);
    expect(run.output).toMatch(/Tests\s+4 failed \|/);
  });
});

describe("step events for a passing scenario", () => {
  const scenario = "Paying for a basket";

  it("reports each step once, in order, Background steps first", () => {
    expect(timeline(recordsFor(run, scenario))).toEqual([
      "scenario.started",
      "step.started #0",
      "step.completed #0 passed",
      "step.started #1",
      "step.completed #1 passed",
      "step.started #2",
      "step.completed #2 passed",
      "step.started #3",
      "step.completed #3 passed",
      "scenario.completed passed",
    ]);
  });

  it("carries the keyword, the text and the arguments the handler received", () => {
    const steps = completedSteps(recordsFor(run, scenario)).map(
      ({ index, keyword, text, args }) => ({ index, keyword, text, args })
    );
    expect(steps).toEqual([
      { index: 0, keyword: "Given", text: 'a basket for "Ada"', args: ["Ada"] },
      {
        index: 1,
        keyword: "When",
        text: 'I add 2 "flat white" at £3.50',
        // `{price}` is a custom parameter type: args hold the transformed value.
        args: [2, "flat white", { amount: 3.5, currency: "GBP" }],
      },
      {
        index: 2,
        keyword: "And",
        text: "the barista takes 40 milliseconds to prepare the order",
        args: [40],
      },
      {
        index: 3,
        keyword: "Then",
        text: "the basket total is £7.00",
        args: [{ amount: 7, currency: "GBP" }],
      },
    ]);
  });

  it("sends the same arguments on step.started, before the handler runs", () => {
    const started = recordsFor(run, scenario).filter((record) => record.kind === "step.started");
    const completed = completedSteps(recordsFor(run, scenario));
    expect(started.map((record) => record.kind === "step.started" && record.args)).toEqual(
      completed.map((record) => record.args)
    );
    expect(started[0]).toMatchObject({ kind: "step.started", index: 0, args: ["Ada"] });
  });

  it("times the step handler only, not the hooks around it", () => {
    const barista = completedSteps(recordsFor(run, scenario)).find((step) => step.index === 2);
    // The handler sleeps 40 ms; a BeforeStep hook sleeps 300 ms first.
    expect(barista?.durationMs).toBeGreaterThanOrEqual(35);
    expect(barista?.durationMs).toBeLessThan(300);

    // The scenario duration is wall-clock and includes hooks.
    expect(scenarioCompleted(recordsFor(run, scenario)).durationMs).toBeGreaterThanOrEqual(335);
  });

  it("has no error on passed steps or on the passed scenario", () => {
    for (const step of completedSteps(recordsFor(run, scenario))) {
      expect(step).not.toHaveProperty("error");
      expect(typeof step.durationMs).toBe("number");
    }
    expect(scenarioCompleted(recordsFor(run, scenario))).not.toHaveProperty("error");
  });
});

describe("step events inside a Rule and a Scenario Outline", () => {
  it("reports each Examples row as its own scenario under the rule", () => {
    const started = run.records.filter(
      (record) => record.kind === "scenario.started" && record.rule === "Discount codes"
    );
    expect(started.map((record) => record.scenario)).toEqual([
      "Applying discount code HALF",
      "Applying discount code NONE",
    ]);
  });

  it("resolves the arguments from the Examples row", () => {
    const half = completedSteps(recordsFor(run, "Applying discount code HALF"));
    expect(half.map(({ keyword, args, status }) => ({ keyword, args, status }))).toEqual([
      { keyword: "Given", args: ["Ada"], status: "passed" },
      { keyword: "When", args: [2, "espresso", { amount: 2.5, currency: "GBP" }], status: "passed" },
      { keyword: "And", args: ["HALF"], status: "passed" },
      { keyword: "Then", args: [{ amount: 2.5, currency: "GBP" }], status: "passed" },
    ]);
    const none = completedSteps(recordsFor(run, "Applying discount code NONE"));
    expect(none.map(({ args }) => args)).toEqual([
      ["Ada"],
      [1, "espresso", { amount: 2.5, currency: "GBP" }],
      ["NONE"],
      [{ amount: 2.5, currency: "GBP" }],
    ]);
  });

  it("follows scenario.completed with example.completed carrying the same outcome", () => {
    const records = recordsFor(run, "Applying discount code HALF");
    expect(timeline(records).slice(-2)).toEqual([
      "scenario.completed passed",
      "example.completed passed",
    ]);
    const [scenario, example] = records.slice(-2);
    expect(example).toMatchObject({
      status: "passed",
      durationMs: scenario?.kind === "scenario.completed" ? scenario.durationMs : NaN,
    });
  });
});

describe("skipped steps after a failing step", () => {
  const scenario = "A failing step skips the rest of the scenario";

  it("reports the failure, then a skipped pair for every remaining step", () => {
    expect(timeline(recordsFor(run, scenario))).toEqual([
      "scenario.started",
      "step.started #0",
      "step.completed #0 passed",
      "step.started #1",
      "step.completed #1 passed",
      "step.started #2",
      "step.completed #2 failed",
      "step.started #3",
      "step.completed #3 skipped",
      "step.started #4",
      "step.completed #4 skipped",
      "scenario.completed failed",
    ]);
  });

  it("attaches the thrown error to the failed step only", () => {
    const [, , failed, ...skipped] = completedSteps(recordsFor(run, scenario));
    expect(failed).toMatchObject({
      text: "the payment provider declines the card",
      status: "failed",
      error: { name: "Error", message: "Card declined by the payment provider" },
    });
    expect(failed?.durationMs).toBeGreaterThanOrEqual(0);

    expect(skipped.map(({ text, status, durationMs, args }) => ({ text, status, durationMs, args }))).toEqual([
      { text: "the basket total is £3.00", status: "skipped", durationMs: 0, args: [] },
      { text: "a receipt is emailed", status: "skipped", durationMs: 0, args: [] },
    ]);
    for (const step of skipped) {
      expect(step).not.toHaveProperty("error");
    }
  });

  it("reports the scenario as failed with the step's error", () => {
    expect(scenarioCompleted(recordsFor(run, scenario))).toMatchObject({
      status: "failed",
      error: { message: "Card declined by the payment provider" },
    });
  });

  it("skips every scenario step when a Background step fails", () => {
    const records = recordsFor(run, "Scenario steps are skipped when the Background fails");
    expect(
      completedSteps(records).map(({ index, text, status, error }) => ({ index, text, status, error }))
    ).toEqual([
      {
        index: 0,
        text: "the till is offline",
        status: "failed",
        error: { name: "Error", message: "The till is offline" },
      },
      { index: 1, text: 'a basket for "Barbara"', status: "skipped", error: undefined },
      { index: 2, text: "the basket total is £0.00", status: "skipped", error: undefined },
    ]);
    expect(scenarioCompleted(records).status).toBe("failed");
  });
});

describe("pending steps", () => {
  const scenario = "A pending step marks the scenario pending and skips the rest";

  it("reports the pending step and the steps after it as skipped, with no error", () => {
    const steps = completedSteps(recordsFor(run, scenario));
    expect(steps.map(({ index, text, status }) => ({ index, text, status }))).toEqual([
      { index: 0, text: 'a basket for "Linus"', status: "passed" },
      { index: 1, text: "I redeem my loyalty points", status: "skipped" },
      { index: 2, text: "the basket total is £0.00", status: "skipped" },
    ]);
    for (const step of steps) {
      expect(step).not.toHaveProperty("error");
    }
    // The pending step's handler did run; the step after it did not.
    expect(steps[2]?.durationMs).toBe(0);
  });

  it("reports the scenario as pending, not failed", () => {
    const completed = scenarioCompleted(recordsFor(run, scenario));
    expect(completed.status).toBe("pending");
    expect(completed).not.toHaveProperty("error");
  });
});

describe("a step whose arguments cannot be converted", () => {
  const scenario = "An argument that cannot be converted fails the step before its handler runs";

  it("still emits step.started, then a failed step.completed with the conversion error", () => {
    const records = recordsFor(run, scenario);
    const started = records.find(
      (record) => record.kind === "step.started" && record.index === 1
    );
    expect(started).toMatchObject({ text: 'I add 1 "mocha" at £free', args: [] });

    const [, failed, skipped] = completedSteps(records);
    expect(failed).toMatchObject({
      status: "failed",
      args: [],
      error: { message: 'parameter type {price}: "£free" is not a price' },
    });
    expect(skipped).toMatchObject({ status: "skipped", durationMs: 0, args: [] });
  });
});

describe("an undefined step", () => {
  const scenario = "An undefined step fails like any other step";

  it("is reported as a failed step carrying the missing-definition error", () => {
    const records = recordsFor(run, scenario);
    expect(timeline(records)).toEqual([
      "scenario.started",
      "step.started #0",
      "step.completed #0 passed",
      "step.started #1",
      "step.completed #1 failed",
      "step.started #2",
      "step.completed #2 skipped",
      "scenario.completed failed",
    ]);
    const [, undefinedStep, skipped] = completedSteps(records);
    expect(undefinedStep).toMatchObject({ text: "I pay with a voucher", args: [] });
    expect(undefinedStep?.error?.message).toMatch(/^AM2101: No step definition matched/);
    expect(skipped).toMatchObject({ status: "skipped", durationMs: 0, args: [] });
  });
});

describe("invariants across every scenario", () => {
  it("reports every step of every scenario, including the ones that never ran", () => {
    const stepCount = (scenario: string) => completedSteps(recordsFor(run, scenario)).length;
    expect({
      "Paying for a basket": stepCount("Paying for a basket"),
      "Applying discount code HALF": stepCount("Applying discount code HALF"),
      "Applying discount code NONE": stepCount("Applying discount code NONE"),
      "A failing step skips the rest of the scenario": stepCount(
        "A failing step skips the rest of the scenario"
      ),
      "A pending step marks the scenario pending and skips the rest": stepCount(
        "A pending step marks the scenario pending and skips the rest"
      ),
      "An argument that cannot be converted fails the step before its handler runs": stepCount(
        "An argument that cannot be converted fails the step before its handler runs"
      ),
      "Scenario steps are skipped when the Background fails": stepCount(
        "Scenario steps are skipped when the Background fails"
      ),
      "An undefined step fails like any other step": stepCount(
        "An undefined step fails like any other step"
      ),
    }).toEqual({
      "Paying for a basket": 4,
      "Applying discount code HALF": 4,
      "Applying discount code NONE": 4,
      "A failing step skips the rest of the scenario": 5,
      "A pending step marks the scenario pending and skips the rest": 3,
      "An argument that cannot be converted fails the step before its handler runs": 3,
      "Scenario steps are skipped when the Background fails": 3,
      "An undefined step fails like any other step": 3,
    });
  });

  it("pairs every step.started with a step.completed for the same step, in order", () => {
    const scenarios = new Set(run.records.map((record) => record.scenario));
    expect(scenarios.size).toBe(8);
    for (const scenario of scenarios) {
      const steps = recordsFor(run, scenario).filter(
        (record) => record.kind === "step.started" || record.kind === "step.completed"
      );
      const indices = steps.map((record) => ("index" in record ? record.index : undefined));
      const expected = Array.from({ length: steps.length / 2 }, (_, index) => [index, index]).flat();
      expect(indices, scenario).toEqual(expected);
      expect(
        steps.map((record) => record.kind),
        scenario
      ).toEqual(steps.map((_, position) => (position % 2 === 0 ? "step.started" : "step.completed")));
    }
  });

  it("only reports skipped steps in scenarios that failed or went pending", () => {
    for (const scenario of new Set(run.records.map((record) => record.scenario))) {
      const records = recordsFor(run, scenario);
      const hasSkipped = completedSteps(records).some((step) => step.status === "skipped");
      expect(hasSkipped, scenario).toBe(scenarioCompleted(records).status !== "passed");
    }
  });
});
