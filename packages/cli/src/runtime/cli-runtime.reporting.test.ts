import { stripVTControlCharacters } from "node:util";

import { describe, expect, it } from "vitest";

import type { HookLogEvent } from "@autometa/executor";

import { createCliRuntime } from "./cli-runtime";
import { HierarchicalReporter } from "../utils/reporter";

/** Runs `register` on a standalone runtime with the default reporter and returns what it printed. */
async function printed(
  register: (
    runtime: ReturnType<typeof createCliRuntime>["runtime"],
    hookLogger: ReturnType<typeof createCliRuntime>["hookLogger"]
  ) => void
) {
  const lines: string[] = [];
  const { runtime, hookLogger, execute } = createCliRuntime({
    reporters: [new HierarchicalReporter((line) => lines.push(stripVTControlCharacters(line)))],
  });
  register(runtime, hookLogger);
  const summary = await execute();
  return { lines, summary };
}

describe("standalone reporter grouping", () => {
  it("files each scenario under its own feature and keeps same-named scenarios apart", async () => {
    const { lines, summary } = await printed((runtime) => {
      runtime.suite("Apples", () => {
        runtime.test("count", () => {
          throw new Error("apples are short");
        });
      });
      runtime.suite("Pears", () => {
        runtime.test("count", () => undefined);
      });
    });

    expect(summary.failed).toBe(1);
    expect(summary.passed).toBe(1);
    const text = lines.join("\n");
    expect(text).toMatch(/Apples\n\s+✗ Scenario: count[^\n]*\n\s+Error: apples are short/u);
    expect(text).toMatch(/Pears\n\s+✓ Scenario: count/u);
    expect(text).not.toMatch(/Pears\n(?!\s+✓)/u);
  });

  it("files scenarios under their rule and outline inside the feature", async () => {
    const { lines } = await printed((runtime) => {
      runtime.suite("Shop", () => {
        runtime.test("outside", () => undefined);
        runtime.suite("Rule one", () => {
          runtime.test("count", () => undefined);
        });
        runtime.suite("Rule two", () => {
          runtime.test("count", () => {
            throw new Error("two failed");
          });
        });
      });
    });

    expect(lines.map((line) => line.trimEnd().replace(/ \([^)]*\)$/u, ""))).toEqual([
      "Shop",
      "  ✓ Scenario: outside",
      "  Rule one",
      "    ✓ Scenario: count",
      "  Rule two",
      "    ✗ Scenario: count",
      expect.stringContaining("Error: two failed"),
      ...lines.slice(7).map(() => expect.any(String)),
    ]);
  });
});

describe("a scenario the executor reports as skipped", () => {
  it("is counted as skipped, not passed, and prints its reason", async () => {
    const { lines, summary } = await printed((runtime) => {
      runtime.suite("Shop", () => {
        runtime.test("runs", () => undefined);
        runtime.test("skips itself", () => {
          // What the executor does at the end of a scenario that ended pending.
          runtime.skipCurrentTest?.("not today");
        });
        runtime.test("skips without a reason", () => {
          runtime.skipCurrentTest?.();
        });
        runtime.test("runs again", () => undefined);
      });
    });

    expect([summary.total, summary.passed, summary.skipped, summary.failed, summary.pending]).toEqual([4, 2, 2, 0, 0]);
    expect(summary.success).toBe(true);
    expect(summary.scenarios.map((scenario) => [scenario.name, scenario.status, scenario.reason])).toEqual([
      ["runs", "passed", undefined],
      ["skips itself", "skipped", "not today"],
      ["skips without a reason", "skipped", undefined],
      ["runs again", "passed", undefined],
    ]);
    expect(lines.map((line) => line.trimEnd().replace(/ \([^)]*\)$/u, ""))).toEqual([
      "Shop",
      "  ✓ Scenario: runs",
      "  ○ Scenario: skips itself",
      "    Reason: not today",
      "  ○ Scenario: skips without a reason",
      "  ✓ Scenario: runs again",
    ]);
  });

  it("does not carry over to the next scenario, and a failure still fails", async () => {
    const { summary } = await printed((runtime) => {
      runtime.suite("Shop", () => {
        runtime.test("skips itself", () => runtime.skipCurrentTest?.("later"));
        runtime.test("fails", () => {
          throw new Error("broken");
        });
        runtime.test("passes", () => undefined);
      });
    });

    expect(summary.scenarios.map((scenario) => scenario.status)).toEqual(["skipped", "failed", "passed"]);
    expect(summary.success).toBe(false);
  });
});

describe("a feature without a name", () => {
  it("is a feature of its own, with a heading that says it has no name", async () => {
    const { lines, summary } = await printed((runtime) => {
      runtime.suite("", () => {
        runtime.test("count", () => undefined);
      });
      runtime.suite("", () => {
        runtime.test("count", () => {
          throw new Error("second one failed");
        });
      });
    });

    expect([summary.passed, summary.failed]).toEqual([1, 1]);
    expect(summary.scenarios.map((scenario) => scenario.path)).toEqual([[""], [""]]);
    const outline = lines.map((line) => line.trimEnd().replace(/ \([^)]*\)$/u, ""));
    expect(outline.slice(0, 4)).toEqual([
      "(unnamed)",
      "  ✓ Scenario: count",
      "(unnamed)",
      "  ✗ Scenario: count",
    ]);
    expect(outline[4]).toContain("Error: second one failed");
  });
});

describe("hook output of a scenario", () => {
  const hookEvent = (scenario: string, message: string): HookLogEvent => ({
    message,
    hookId: "hook-1",
    hookType: "beforeScenario",
    phase: "before",
    path: [
      { id: "feature", kind: "feature", name: "Shop", keyword: "Feature" },
      { id: scenario, kind: "scenario", name: scenario, keyword: "Scenario" },
    ],
    scenario: { id: scenario, name: scenario, fullName: `Shop › ${scenario}`, keyword: "Scenario" },
  });

  it("is shown for a failed scenario and left out for a skipped or a passed one", async () => {
    const { lines } = await printed((runtime, hookLogger) => {
      runtime.suite("Shop", () => {
        runtime.test("passes", () => hookLogger(hookEvent("passes", "hook ran for passes")));
        runtime.test("is skipped", () => {
          hookLogger(hookEvent("is skipped", "hook ran for is skipped"));
          runtime.skipCurrentTest?.("not today");
        });
        runtime.test("fails", () => {
          hookLogger(hookEvent("fails", "hook ran for fails"));
          throw new Error("broken");
        });
      });
    });

    const text = lines.join("\n");
    expect(text).toContain("hook ran for fails");
    expect(text).not.toContain("hook ran for passes");
    expect(text).not.toContain("hook ran for is skipped");
    expect(text).toContain("Reason: not today");
  });
});

describe("a test skipped with a reason", () => {
  it("prints the reason under the skipped mark and counts it as skipped, without running anything", async () => {
    let ran = false;
    const { lines, summary } = await printed((runtime) => {
      runtime.suite("Drafts", () => {
        runtime.test("written", () => undefined);
        runtime.test.skipWithReason?.("not written yet", "no-steps");
        runtime.test.skip("filtered out", () => {
          ran = true;
        });
      });
    });

    expect(ran).toBe(false);
    expect([summary.total, summary.passed, summary.skipped]).toEqual([3, 1, 2]);
    const text = lines.join("\n");
    expect(text).toMatch(/○ Scenario: not written yet[^\n]*\n\s+Reason: no-steps/u);
    expect(text).toContain("○ Scenario: filtered out");
    expect(text.match(/Reason:/gu)).toHaveLength(1);
  });
});
