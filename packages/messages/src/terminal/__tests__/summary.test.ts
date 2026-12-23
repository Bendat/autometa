import { stripVTControlCharacters } from "node:util";

import { describe, expect, it } from "vitest";

import { formatSummaryLine } from "../summary.js";

const counts = { total: 0, passed: 0, failed: 0, skipped: 0, pending: 0, durationMs: 5 };

describe("the summary line", () => {
  it("is the standalone line, with the environment when the host has one", () => {
    expect(formatSummaryLine({ ...counts, total: 3, passed: 3 }, { environment: "default", color: false })).toBe(
      "Environment: default | Total: 3 | Passed: 3 | Duration: 5 ms"
    );
  });

  it("leaves out the environment of a host that has none, and every count that is zero", () => {
    expect(formatSummaryLine({ ...counts, total: 4, passed: 2, failed: 1, skipped: 1, durationMs: 1234 }, { color: false })).toBe(
      "Total: 4 | Passed: 2 | Failed: 1 | Skipped: 1 | Duration: 1.23 s"
    );
  });

  it("puts a scenario a quarantine entry holds under its own count, after the failures and before the skipped", () => {
    const line = formatSummaryLine({ ...counts, total: 5, passed: 2, failed: 1, held: 1, skipped: 1 }, { color: false });
    expect(line).toBe("Total: 5 | Passed: 2 | Failed: 1 | Held: 1 | Skipped: 1 | Duration: 5 ms");
  });

  it("counts the scenarios the run did not select apart, outside the total, just before the duration", () => {
    const line = formatSummaryLine({ ...counts, total: 2, passed: 1, skipped: 1, notSelected: 312 }, { color: false });
    expect(line).toBe("Total: 2 | Passed: 1 | Skipped: 1 | Not selected: 312 | Duration: 5 ms");
  });

  it("counts each status that says no verdict under its own name, and an interrupted run", () => {
    const line = formatSummaryLine(
      { ...counts, total: 7, passed: 3, inconclusive: 1, judgeError: 1, budgetExceeded: 1, interrupted: 1 },
      { color: false }
    );
    expect(line).toBe("Total: 7 | Passed: 3 | Inconclusive: 1 | Judge error: 1 | Budget exceeded: 1 | Interrupted: 1 | Duration: 5 ms");
  });

  it("colours when asked, and the text is the same either way", () => {
    const coloured = formatSummaryLine({ ...counts, total: 1, failed: 1 }, { color: true });
    expect(coloured).not.toBe(stripVTControlCharacters(coloured));
    expect(stripVTControlCharacters(coloured)).toBe(formatSummaryLine({ ...counts, total: 1, failed: 1 }, { color: false }));
  });
});
