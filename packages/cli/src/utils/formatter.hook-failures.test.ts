import { stripVTControlCharacters } from "node:util";

import { describe, expect, it } from "vitest";

import type { RuntimeSummary } from "../runtime/types";
import { describeHookFailure, formatHookFailures } from "./formatter";

const summaryWith = (hookFailures?: RuntimeSummary["hookFailures"]): RuntimeSummary => ({
  total: 1,
  passed: 1,
  failed: 0,
  skipped: 0,
  pending: 0,
  inconclusive: 0,
  judgeError: 0,
  budgetExceeded: 0,
  flaky: 0,
  held: 0,
  durationMs: 1,
  success: hookFailures === undefined,
  scenarios: [],
  ...(hookFailures ? { hookFailures } : {}),
});

describe("the lines for After hooks that failed", () => {
  it("is empty when no hook failed", () => {
    expect(formatHookFailures(summaryWith())).toEqual([]);
  });

  it("names the hook, its name and call site, then its error", () => {
    const lines = formatHookFailures(
      summaryWith([{ kind: "AfterAll", name: "close the till", source: "src/suite.ts:7", error: new Error("the till stuck") }])
    );
    expect(lines.map(stripVTControlCharacters)).toEqual(['✗ AfterAll "close the till" (src/suite.ts:7) failed: the till stuck']);
  });

  it("indents the rest of a message that runs over more than one line", () => {
    const [line] = formatHookFailures(summaryWith([{ kind: "AfterRun", source: "src/suite.ts:9", error: new Error("two things\nfailed: one\nand two") }]));
    expect(stripVTControlCharacters(line ?? "")).toBe("✗ AfterRun (src/suite.ts:9) failed: two things\n    failed: one\n    and two");
  });

  it("says only that a teardown failed when the failure carried no hook", () => {
    expect(describeHookFailure({ error: new Error("x") })).toBe("A teardown");
  });
});
