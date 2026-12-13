import { describe, expect, it } from "vitest";

import {
  NO_VERDICT_STATUSES,
  isNoVerdictStatus,
  outcomeFailsRun,
  statusFailsRun,
  type ScenarioEventStatus,
  type ScenarioOutcome,
} from "../index.js";

describe("statusFailsRun", () => {
  it.each<[ScenarioEventStatus, boolean]>([
    ["passed", false],
    ["skipped", false],
    ["pending", false],
    ["failed", true],
    ["inconclusive", true],
    ["judge-error", true],
    ["budget-exceeded", true],
  ])("%s fails the run: %s", (status, fails) => {
    expect(statusFailsRun(status)).toBe(fails);
  });
});

describe("isNoVerdictStatus", () => {
  it("is true for the three statuses that say the evidence did not decide", () => {
    expect([...NO_VERDICT_STATUSES]).toEqual(["inconclusive", "judge-error", "budget-exceeded"]);
    expect(NO_VERDICT_STATUSES.every(isNoVerdictStatus)).toBe(true);
  });

  it("is false for the four statuses a scenario always had", () => {
    for (const status of ["passed", "failed", "skipped", "pending"] as const) {
      expect(isNoVerdictStatus(status)).toBe(false);
    }
  });
});

describe("outcomeFailsRun", () => {
  const outcome = (overrides: Partial<ScenarioOutcome> & Pick<ScenarioOutcome, "status">): ScenarioOutcome => ({
    attempts: 1,
    ...overrides,
  });

  it("follows the status when nothing qualifies it", () => {
    expect(outcomeFailsRun(outcome({ status: "passed" }))).toBe(false);
    expect(outcomeFailsRun(outcome({ status: "failed" }))).toBe(true);
    expect(outcomeFailsRun(outcome({ status: "inconclusive" }))).toBe(true);
    expect(outcomeFailsRun(outcome({ status: "judge-error" }))).toBe(true);
    expect(outcomeFailsRun(outcome({ status: "budget-exceeded" }))).toBe(true);
    expect(outcomeFailsRun(outcome({ status: "pending" }))).toBe(false);
  });

  it("does not fail a flaky pass", () => {
    expect(outcomeFailsRun(outcome({ status: "passed", attempts: 2, flaky: true }))).toBe(false);
  });

  it("does not fail a failure that a quarantine entry holds", () => {
    const held = { state: "held", reason: "the refund service answers 500", owner: "payments", since: "2026-12-13" } as const;
    expect(outcomeFailsRun(outcome({ status: "failed", quarantine: held }))).toBe(false);
  });

  it("keeps a passed scenario under quarantine green", () => {
    const passed = { state: "passed", reason: "r", owner: "o", since: "2026-12-13" } as const;
    expect(outcomeFailsRun(outcome({ status: "passed", quarantine: passed }))).toBe(false);
  });
});
