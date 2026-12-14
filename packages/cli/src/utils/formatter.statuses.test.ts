import { stripVTControlCharacters } from "node:util";

import { describe, expect, it } from "vitest";

import { isFailingStatus, type RuntimeSummary, type ScenarioStatus } from "../runtime/types";
import { formatQuarantine, formatSummary } from "./formatter";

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
  held: 0,
  durationMs: 5,
  success: true,
  scenarios: [],
  ...counts,
});

const plain = (text: string): string => stripVTControlCharacters(text);

describe("the three no-verdict statuses in the standalone report", () => {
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

describe("the quarantine in the standalone summary", () => {
  it("counts held scenarios under their own name, and not at all when there are none", () => {
    expect(plain(formatSummary(summary({ total: 3, passed: 2, held: 1 }), { environment: "default" }))).toBe(
      "Environment: default | Total: 3 | Passed: 2 | Held: 1 | Duration: 5 ms"
    );
  });

  it("closes with a list of the held scenarios and the entries that hold nothing", () => {
    const entry = { reason: "flaky till", owner: "till-team", since: "2026-12-01", issue: "TILL-9" };
    const lines = formatQuarantine(
      summary({
        held: 1,
        scenarios: [
          { name: "Drops", fullName: "Tills Drops", path: ["Tills"], status: "failed", quarantine: { state: "held", ...entry } },
          { name: "Fixed", fullName: "Tills Fixed", path: ["Tills"], status: "passed", quarantine: { state: "passed", ...entry } },
          { name: "Plain", fullName: "Tills Plain", path: ["Tills"], status: "passed" },
        ],
      })
    ).map(plain);
    expect(lines).toEqual([
      "quarantined: 1 held, 1 passing: remove the entries of the passing ones from autometa.quarantine.json (AM7005)",
      "  ◇ Tills Drops (flaky till; till-team, since 2026-12-01, TILL-9)",
      "  ✓ Tills Fixed (flaky till; till-team, since 2026-12-01, TILL-9)",
    ]);
    expect(formatQuarantine(summary({}))).toEqual([]);
  });
});
