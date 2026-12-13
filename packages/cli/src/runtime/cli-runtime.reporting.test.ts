import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import { resetEventBus } from "@autometa/events";
import { attach, registerFeaturePlan } from "@autometa/executor";
import { parseGherkin } from "@autometa/gherkin";
import { createExecutionAdapter, createScopes } from "@autometa/scopes";
import { buildTestPlan } from "@autometa/test-builder";

import { createCliRuntime, type RuntimeOptions } from "./cli-runtime";

/** The report's lines, with no colour and no timings, so a block can be compared as it reads. */
const withoutTimings = (line: string): string => line.trimEnd().replace(/ \(\d+(\.\d+)? (ms|s)\)/gu, "");

/** Runs `register` on a standalone runtime that writes into a list, and returns what it wrote. */
async function printed(
  register: (runtime: ReturnType<typeof createCliRuntime>["runtime"], lines: string[]) => void,
  options: RuntimeOptions = {}
) {
  const lines: string[] = [];
  const { runtime, execute } = createCliRuntime({
    write: (line) => lines.push(line),
    terminal: { color: false },
    ...options,
  });
  register(runtime, lines);
  const summary = await execute();
  return { lines, summary, outline: lines.map(withoutTimings) };
}

describe("the standalone report: scenarios that raised no events", () => {
  it("files each scenario under its own feature and keeps same-named scenarios apart", async () => {
    const { outline, summary } = await printed((runtime) => {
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
    expect(outline.slice(0, 3)).toEqual(["Feature: Apples", "  ✗ Scenario: count", "    Error: apples are short"]);
    expect(outline).toContain("Feature: Pears");
    expect(outline.at(-1)).toBe("  ✓ Scenario: count");
  });

  it("files scenarios under their rule inside the feature", async () => {
    const { outline } = await printed((runtime) => {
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

    expect(outline.slice(0, 7)).toEqual([
      "Feature: Shop",
      "  ✓ Scenario: outside",
      "  Rule: Rule one",
      "    ✓ Scenario: count",
      "  Rule: Rule two",
      "    ✗ Scenario: count",
      "      Error: two failed",
    ]);
  });

  it("a feature without a name is a feature of its own, with a heading that says it has no name", async () => {
    const { outline, summary } = await printed((runtime) => {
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
    expect(outline.slice(0, 4)).toEqual([
      "Feature: (unnamed)",
      "  ✓ Scenario: count",
      "  ✗ Scenario: count",
      "    Error: second one failed",
    ]);
  });

  it("prints a scenario the executor ended skipped with its reason, and counts it as skipped", async () => {
    const { outline, summary } = await printed((runtime) => {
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
    expect(outline).toEqual([
      "Feature: Shop",
      "  ✓ Scenario: runs",
      "  ○ Scenario: skips itself (skipped: not today)",
      "  ○ Scenario: skips without a reason",
      "  ✓ Scenario: runs again",
    ]);
  });

  it("does not carry a skip over to the next scenario, and a failure still fails", async () => {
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

  it("prints a pending scenario with its reason", async () => {
    const { outline, summary } = await printed((runtime) => {
      runtime.suite("Drafts", () => {
        runtime.test.pending?.("waits for the menu", "the menu is not ready");
        runtime.test.todo?.("is only an idea");
      });
    });

    expect(summary.pending).toBe(2);
    expect(outline).toEqual([
      "Feature: Drafts",
      "  ◌ Scenario: waits for the menu (pending: the menu is not ready)",
      "  ◌ Scenario: is only an idea",
    ]);
  });

  it("prints a scenario a dry run did not run as pending, with the reason", async () => {
    const { outline } = await printed(
      (runtime) => {
        runtime.suite("Shop", () => {
          runtime.test("resolves", () => undefined);
        });
      },
      { dryRun: true }
    );

    expect(outline).toEqual(["Feature: Shop", "  ◌ Scenario: resolves (pending: dry run)"]);
  });

  it("prints a feature that failed to load under its own name, with its message and nothing from its stack", async () => {
    const { outline, summary } = await printed((runtime) => {
      runtime.suite("Ahead", () => {
        runtime.test("a scenario", () => undefined);
      });
      runtime.loadFailure?.("groups/api/login.feature", new Error("AM2506: no suite tree"));
      runtime.suite("Behind", () => {
        runtime.test("another scenario", () => undefined);
      });
    });

    expect([summary.passed, summary.failed]).toEqual([2, 1]);
    expect(outline).toEqual([
      "Feature: Ahead",
      "  ✓ Scenario: a scenario",
      "✗ groups/api/login.feature",
      "  Error: AM2506: no suite tree",
      "Feature: Behind",
      "  ✓ Scenario: another scenario",
    ]);
  });
});

/** Registers a feature that has real events, the way `autometa run --standalone` registers one. */
function registerFeature(
  runtime: ReturnType<typeof createCliRuntime>["runtime"],
  source: string,
  define: (scopes: ReturnType<typeof createScopes<Record<string, never>>>) => void,
  config: ExecutorConfig = {} as ExecutorConfig
): void {
  const feature = parseGherkin(source);
  const scopes = createScopes<Record<string, never>>();
  scopes.feature(feature.name, () => {
    for (const element of feature.elements) {
      scopes.scenario(element.name, () => define(scopes));
    }
  });
  const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
  registerFeaturePlan({ plan: buildTestPlan({ feature, adapter }), adapter, runtime, config });
}

describe("the standalone report: scenarios with events", () => {
  beforeEach(() => resetEventBus());
  afterEach(() => resetEventBus());

  it("writes a scenario's block when the scenario ends, before the next one starts", async () => {
    let linesWhenSecondStarted: string[] | undefined;
    const { outline, summary } = await printed((runtime, lines) => {
      registerFeature(
        runtime,
        `Feature: Orders
  Scenario: The first fails
    Given a failing step

  Scenario: The second looks at the report so far
    Given a recording step
`,
        (scopes) => {
          scopes.given(/^a failing step$/, () => {
            attach("placed order 201", "text/x.cucumber.log+plain");
            throw new Error("the order was refused");
          });
          scopes.given(/^a recording step$/, () => {
            linesWhenSecondStarted = lines.map(withoutTimings);
          });
        }
      );
    });

    expect(summary.failed).toBe(1);
    // Before the second scenario began, the heading and the first scenario's whole block were already written.
    expect(linesWhenSecondStarted?.slice(0, 6)).toEqual([
      "Feature: Orders",
      "  ✗ Scenario: The first fails",
      "    ✗ Given a failing step",
      "        placed order 201",
      "",
      "        Error: the order was refused",
    ]);
    // The second scenario passed: one line, under the heading already written.
    expect(outline.at(-1)).toBe("  ✓ Scenario: The second looks at the report so far");
    expect(outline.filter((line) => line.startsWith("Feature:"))).toEqual(["Feature: Orders"]);
  });

  it("prints a scenario the tag filter excluded once, from its events, with the reason", async () => {
    const { outline, summary } = await printed((runtime) => {
      registerFeature(
        runtime,
        `Feature: Focus
  Scenario: A runs
    Given a step

  @wip
  Scenario: B is excluded
    Given a step
`,
        (scopes) => {
          scopes.given(/^a step$/, () => undefined);
        },
        { test: { tagFilter: "not @wip" } } as ExecutorConfig
      );
    });

    expect([summary.total, summary.passed, summary.skipped]).toEqual([2, 1, 1]);
    expect(outline.filter((line) => line.includes("B is excluded"))).toEqual([
      "  ○ Scenario: B is excluded (skipped: tag-filter)",
    ]);
  });

  it("says a scenario that passed on a retry is flaky, and how many attempts it was allowed", async () => {
    let calls = 0;
    const { outline, summary } = await printed(
      (runtime) => {
        registerFeature(
          runtime,
          `Feature: Tills
  Scenario: Answers the second time
    Given a till that fails once
`,
          (scopes) => {
            scopes.given(/^a till that fails once$/, () => {
              calls += 1;
              if (calls === 1) {
                throw new Error("the till did not answer");
              }
            });
          },
          { test: { retries: 2, timeout: 5000 } } as ExecutorConfig
        );
      },
      { terminal: { color: false, attemptsAllowed: 3 } }
    );

    expect(summary.flaky).toBe(1);
    expect(outline).toEqual([
      "Feature: Tills",
      "  ✓ Scenario: Answers the second time (flaky: passed on attempt 2 of 3)",
      "    attempt 1 failed: the till did not answer",
    ]);
  });
});
