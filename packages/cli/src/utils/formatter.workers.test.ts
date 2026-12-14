import { stripVTControlCharacters } from "node:util";

import { describe, expect, it } from "vitest";

import type { RuntimeSummary } from "../runtime/types";
import { formatSummary, formatWorkerFailures } from "./formatter";

const summary = (workerFailures?: RuntimeSummary["workerFailures"]): RuntimeSummary => ({
  total: 4,
  passed: 4,
  failed: 0,
  skipped: 0,
  pending: 0,
  inconclusive: 0,
  judgeError: 0,
  budgetExceeded: 0,
  flaky: 0,
  held: 0,
  durationMs: 1900,
  success: workerFailures === undefined,
  scenarios: [],
  ...(workerFailures ? { workerFailures } : {}),
});

describe("the summary line of a run with workers", () => {
  it("ends with the number of workers when more than one ran (D-148 item 5)", () => {
    expect(stripVTControlCharacters(formatSummary(summary(), { environment: "default", workers: 4 }))).toBe(
      "Environment: default | Total: 4 | Passed: 4 | Duration: 1.90 s | Workers: 4"
    );
  });

  it("is the line of a serial run with one worker, or none said", () => {
    const serial = stripVTControlCharacters(formatSummary(summary(), { environment: "default" }));
    expect(serial).toBe("Environment: default | Total: 4 | Passed: 4 | Duration: 1.90 s");
    expect(stripVTControlCharacters(formatSummary(summary(), { environment: "default", workers: 1 }))).toBe(serial);
  });
});

describe("the lines for workers that ended", () => {
  it("is empty when no worker did", () => {
    expect(formatWorkerFailures(summary())).toEqual([]);
  });

  it("names the worker, what ended it and the file it had", () => {
    const lines = formatWorkerFailures(
      summary([
        { worker: 2, file: "src/features/refunds.feature", ended: "signal SIGSEGV", error: new Error("x") },
        { worker: 3, ended: "exit code 1", error: new Error("y") },
      ])
    ).map((line) => stripVTControlCharacters(line));
    expect(lines).toEqual([
      "✗ AM3501: worker 2 ended (signal SIGSEGV) while it had src/features/refunds.feature",
      "✗ AM3501: worker 3 ended (exit code 1)",
    ]);
  });
});
