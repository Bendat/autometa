import { stripVTControlCharacters } from "node:util";

import { describe, expect, it } from "vitest";

import { createCliRuntime } from "./cli-runtime";
import { HierarchicalReporter } from "../utils/reporter";

/** Runs `register` on a standalone runtime with the default reporter and returns what it printed. */
async function printed(register: (runtime: ReturnType<typeof createCliRuntime>["runtime"]) => void) {
  const lines: string[] = [];
  const { runtime, execute } = createCliRuntime({
    reporters: [new HierarchicalReporter((line) => lines.push(stripVTControlCharacters(line)))],
  });
  register(runtime);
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
