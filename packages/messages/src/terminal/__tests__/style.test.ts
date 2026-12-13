import { describe, expect, it } from "vitest";

import { codeFrameLines } from "../code-frame.js";
import { Headings } from "../headings.js";
import { colorSupported, createStyle, formatBytes, formatDuration } from "../style.js";
import { createTerminalReport } from "../render.js";
import { attempt, item, view } from "./views.js";

describe("formatting", () => {
  it("writes durations", () => {
    expect(formatDuration(0.5)).toBe("0.50 ms");
    expect(formatDuration(48.4)).toBe("48 ms");
    expect(formatDuration(1234)).toBe("1.23 s");
  });

  it("writes sizes in decimal units", () => {
    expect(formatBytes(12)).toBe("12 B");
    expect(formatBytes(1234)).toBe("1.2 kB");
    expect(formatBytes(3_400_000)).toBe("3.4 MB");
  });

  it("colours only when asked to, and says whether the terminal could", () => {
    expect(createStyle(false).red("x")).toBe("x");
    expect(createStyle(true).red("x")).not.toBe("x");
    expect(typeof colorSupported()).toBe("boolean");
  });
});

describe("the code frame", () => {
  it("shows two lines above and one below, and a caret when it has the column", () => {
    const source = ["a", "b", "c", "d", "e", "f"].join("\n");
    expect(codeFrameLines(source, 4, 1)).toEqual(["  2 | b", "  3 | c", "> 4 | d", "    | ^", "  5 | e"]);
    expect(codeFrameLines(source, 4, undefined)).toEqual(["  2 | b", "  3 | c", "> 4 | d", "  5 | e"]);
  });

  it("is empty when the line is not in the source", () => {
    expect(codeFrameLines("a\nb", 9, 1)).toEqual([]);
    expect(codeFrameLines("a\nb", 0, 1)).toEqual([]);
  });
});

describe("headings", () => {
  it("writes a name for a feature, rule or outline that has none, and starts over after a reset", () => {
    const lines: string[] = [];
    const headings = new Headings((line) => lines.push(line), createStyle(false));
    const nameless = view({ name: "x", feature: { keyword: "Feature", name: "" }, rule: { keyword: "Rule", name: "" } });
    expect(headings.enter(nameless)).toBe(2);
    expect(headings.enter(nameless)).toBe(2);
    headings.reset();
    headings.enter(nameless);
    expect(lines).toEqual(["Feature: (unnamed)", "  Rule: (unnamed)", "Feature: (unnamed)", "  Rule: (unnamed)"]);
  });

  it("writes an outline's heading again under another rule, and a rule's again after a scenario with none", () => {
    const lines: string[] = [];
    const headings = new Headings((line) => lines.push(line), createStyle(false));
    const outline = { keyword: "Scenario Outline", name: "O" };
    const under = (rule: string) => view({ name: "x", rule: { keyword: "Rule", name: rule }, outline });
    headings.enter(under("A"));
    headings.enter(under("B"));
    headings.enter(view({ name: "plain" }));
    headings.enter(under("B"));
    expect(lines.filter((line) => line.includes("Scenario Outline"))).toHaveLength(3);
    expect(lines.filter((line) => line.includes("Rule: B"))).toHaveLength(2);
  });
});

describe("the report on odd views", () => {
  const lines = (views: Parameters<ReturnType<typeof createTerminalReport>["scenario"]>[0][]): string[] => {
    const out: string[] = [];
    const report = createTerminalReport({ write: (line) => out.push(line), color: false });
    for (const each of views) {
      report.scenario(each);
    }
    return out;
  };

  it("draws a scenario with no attempt as running", () => {
    expect(lines([view({ name: "x", attempts: [] })])).toEqual(["Feature: Orders", "  … Scenario: x"]);
  });

  it("writes a failed item that has no location without one, a multi-line entry aligned, and logs outside any step", () => {
    const entries = [
      { level: "warn" as const, source: "log" as const, text: "first\nsecond", at: 0 },
      { level: "debug" as const, source: "log" as const, text: "d1\nd2", at: 0 },
    ];
    const result = lines([
      view({
        name: "x",
        attempts: [attempt({ status: "failed", items: [item({ text: "boom", status: "failed", logs: entries })], logs: entries })],
        outcome: { status: "failed", attempts: 1 },
      }),
    ]);
    expect(result).toEqual([
      "Feature: Orders",
      "  ✗ Scenario: x",
      "    ✗ boom",
      "        warn  first",
      "              second",
      "        d1",
      "        d2",
      "    warn  first",
      "          second",
      "    d1",
      "    d2",
    ]);
  });

  it("writes an earlier attempt that has no error as its status alone, and a scenario with no duration", () => {
    const result = lines([
      view({
        name: "x",
        attempts: [attempt({ attempt: 0, status: "inconclusive" }), attempt({ attempt: 1 })],
        outcome: { status: "passed", attempts: 2, flaky: true },
      }),
    ]);
    expect(result).toEqual(["Feature: Orders", "  ✓ Scenario: x (flaky: passed on attempt 2)", "    attempt 1 inconclusive"]);
  });

  it("falls back to the error's name when its message is empty, in a summary of an earlier attempt", () => {
    const result = lines([
      view({
        name: "x",
        attempts: [
          attempt({ attempt: 0, status: "failed", error: { name: "TimeoutError", message: "", frames: [] } }),
          attempt({ attempt: 1 }),
        ],
        outcome: { status: "passed", attempts: 2, flaky: true },
      }),
    ]);
    expect(result[2]).toBe("    attempt 1 failed: TimeoutError");
  });

  it("writes a quarantine of a scenario with no attempt, and a flaky pass whose last attempt has no number", () => {
    const held = lines([
      view({
        name: "x",
        attempts: [],
        outcome: { status: "failed", attempts: 1, quarantine: { state: "held", reason: "r", owner: "o", since: "2026-01-01" } },
      }),
    ]);
    expect(held[1]).toBe("  ◇ Scenario: x (quarantined: r, o, since 2026-01-01)");
    const flaky = lines([view({ name: "y", attempts: [], outcome: { status: "passed", attempts: 3, flaky: true } })]);
    expect(flaky[1]).toBe("  ✓ Scenario: y (flaky: passed on attempt 3)");
  });
});
