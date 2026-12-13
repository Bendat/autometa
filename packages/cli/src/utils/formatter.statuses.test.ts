import { stripVTControlCharacters } from "node:util";

import { describe, expect, it } from "vitest";

import { isFailingStatus, type RuntimeSummary, type ScenarioStatus } from "../runtime/types";
import { formatScenarioReport, formatStatusLabel, formatSummary } from "./formatter";

const summary = (counts: Partial<RuntimeSummary>): RuntimeSummary => ({
  total: 0,
  passed: 0,
  failed: 0,
  skipped: 0,
  pending: 0,
  inconclusive: 0,
  judgeError: 0,
  budgetExceeded: 0,
  flaky: 0,
  durationMs: 5,
  success: true,
  scenarios: [],
  ...counts,
});

const plain = (text: string): string => stripVTControlCharacters(text);

describe("the three no-verdict statuses in the standalone report", () => {
  it("each has its own label", () => {
    expect(plain(formatStatusLabel("inconclusive"))).toBe("? INCONCLUSIVE");
    expect(plain(formatStatusLabel("judge-error"))).toBe("! JUDGE ERROR");
    expect(plain(formatStatusLabel("budget-exceeded"))).toBe("◔ BUDGET EXCEEDED");
    expect(plain(formatScenarioReport({ status: "judge-error", fullName: "Grading › the judge is down" }))).toBe(
      "! JUDGE ERROR Grading › the judge is down"
    );
  });

  it("each is counted under its own name in the summary line, and only when there is one", () => {
    expect(plain(formatSummary(summary({ total: 3, passed: 3 }), { environment: "default" }))).toBe(
      "Environment: default | Total: 3 | Passed: 3 | Duration: 5 ms"
    );
    expect(
      plain(
        formatSummary(summary({ total: 6, passed: 3, inconclusive: 1, judgeError: 1, budgetExceeded: 1 }), {
          environment: "default",
        })
      )
    ).toBe(
      "Environment: default | Total: 6 | Passed: 3 | Inconclusive: 1 | Judge error: 1 | Budget exceeded: 1 | Duration: 5 ms"
    );
  });

  it("fail the run, as a plain failure does, where passed, skipped and pending do not", () => {
    const failing: ScenarioStatus[] = ["failed", "inconclusive", "judge-error", "budget-exceeded"];
    const quiet: ScenarioStatus[] = ["passed", "skipped", "pending"];
    expect(failing.map(isFailingStatus)).toEqual([true, true, true, true]);
    expect(quiet.map(isFailingStatus)).toEqual([false, false, false]);
  });
});
