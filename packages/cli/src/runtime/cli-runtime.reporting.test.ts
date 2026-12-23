import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import { registerTestListener, resetEventBus } from "@autometa/events";
import { attach, registerFeaturePlan, type ExecuteFeatureOptions } from "@autometa/executor";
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

  it("counts a scenario the executor ended pending as pending, and one that was only skipped as skipped", async () => {
    const { summary } = await printed((runtime) => {
      runtime.suite("Shop", () => {
        runtime.test("pending step", () => {
          // What the executor does at the end of a scenario that ended pending: the skip, and the outcome that says why.
          runtime.reportOutcome?.({ status: "pending", attempts: 1 });
          runtime.skipCurrentTest?.("stub not written yet");
        });
        runtime.test("skipped some other way", () => runtime.skipCurrentTest?.("not today"));
        runtime.test("passes", () => undefined);
      });
    });

    expect([summary.total, summary.passed, summary.skipped, summary.pending]).toEqual([3, 1, 1, 1]);
    expect(summary.scenarios.map((scenario) => scenario.status)).toEqual(["pending", "skipped", "passed"]);
    // Pending is not a failure: the exit code is as it was.
    expect(summary.success).toBe(true);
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
  config: ExecutorConfig = {} as ExecutorConfig,
  quarantine?: ExecuteFeatureOptions<Record<string, never>>["quarantine"]
): void {
  const feature = parseGherkin(source);
  const scopes = createScopes<Record<string, never>>();
  scopes.feature(feature.name, () => {
    for (const element of feature.elements) {
      scopes.scenario(element.name, () => define(scopes));
    }
  });
  const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
  registerFeaturePlan({ plan: buildTestPlan({ feature, adapter }), adapter, runtime, config, ...(quarantine ? { quarantine } : {}) });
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

  it.each([
    ["counts a scenario the tag filter leaves out as not selected, and lists none of it", false, []],
    ["lists it once, from its events, when asked (`--verbose`)", true, ["  ○ Scenario: B is excluded (not selected)"]],
  ])("%s", async (_label, notSelected, listed) => {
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
    }, { terminal: { color: false, notSelected } });

    expect([summary.total, summary.passed, summary.skipped, summary.notSelected]).toEqual([1, 1, 0, 1]);
    expect(outline.filter((line) => line.includes("B is excluded"))).toEqual(listed);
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

  /** A scenario `test.skipTag` skips comes before the one that runs, so the one that runs reports it. */
  const withSkippedSibling = `Feature: Strict
  @wip
  Scenario: Left out
    Given a step

  Scenario: Runs
    Given a step that rejects its listener
`;

  it("shows the error of a strict listener that rejects, though a skipped sibling was printed first", async () => {
    const { outline, summary } = await printed((runtime) => {
      registerFeature(
        runtime,
        withSkippedSibling,
        (scopes) => {
          scopes.given(/^a step$/, () => undefined);
          scopes.given(/^a step that rejects its listener$/, () => {
            // Registered while the scenario runs, so it comes after the report's own listener.
            registerTestListener(
              {
                onScenarioCompleted({ event }) {
                  if (event.pickle.name === "Runs") {
                    throw new Error("the listener refused the scenario");
                  }
                },
              },
              { name: "strict listener", strict: true }
            );
          });
        },
        { test: { skipTag: "@wip" } } as ExecutorConfig
      );
    });

    // The summary and the output agree: the scenario failed, and the output says why.
    expect([summary.total, summary.failed, summary.skipped, summary.success]).toEqual([2, 1, 1, false]);
    // The scenario's block says what its events said; the error the listener raised afterwards follows it. The frames
    // under the error name this checkout's own files, so only the lines above them are compared.
    expect(outline.slice(0, 5)).toEqual([
      "Feature: Strict",
      "  ○ Scenario: Left out (skipped: skip-tag)",
      "  ✓ Scenario: Runs",
      "✗ Runs",
      "  Error: the listener refused the scenario",
    ]);
  });

  it("prints each scenario once: a scenario with events is not printed again by the runtime", async () => {
    const { outline, summary } = await printed((runtime) => {
      registerFeature(
        runtime,
        withSkippedSibling,
        (scopes) => {
          scopes.given(/^a step$/, () => undefined);
          scopes.given(/^a step that rejects its listener$/, () => undefined);
        },
        { test: { skipTag: "@wip" } } as ExecutorConfig
      );
    });

    expect([summary.total, summary.passed, summary.skipped]).toEqual([2, 1, 1]);
    expect(outline).toEqual([
      "Feature: Strict",
      "  ○ Scenario: Left out (skipped: skip-tag)",
      "  ✓ Scenario: Runs",
    ]);
  });
});

describe("the standalone report: the console is captured (D-134)", () => {
  const orders = `Feature: Orders share what a scenario created
  Scenario: Steps share the order an earlier step placed
    Given the customer is Maya
    Given the customer orders 2 latte
    Given the order was accepted
    Given the order total is 8
`;
  const defineOrders = (scopes: ReturnType<typeof createScopes<Record<string, never>>>): void => {
    scopes.given(/^the customer is Maya$/, () => undefined);
    scopes.given(/^the customer orders 2 latte$/, () => undefined);
    scopes.given(/^the order was accepted$/, () => {
      console.log("placed order", 201);
      throw new Error("Expected: 200");
    });
    scopes.given(/^the order total is 8$/, () => undefined);
  };

  beforeEach(() => resetEventBus());
  afterEach(() => {
    resetEventBus();
    delete process.env["AUTOMETA_CONSOLE"];
  });

  it("prints a step's console.log under that step, and nowhere else", async () => {
    const written: unknown[][] = [];
    const real = console.log;
    console.log = (...values: unknown[]) => void written.push(values);
    let result: Awaited<ReturnType<typeof printed>>;
    try {
      result = await printed((runtime) => registerFeature(runtime, orders, defineOrders));
    } finally {
      console.log = real;
    }
    const { outline } = result;

    // Under the failed step, once, before its error.
    expect(outline.slice(0, 7)).toEqual([
      "Feature: Orders share what a scenario created",
      "  ✗ Scenario: Steps share the order an earlier step placed",
      "    ✓ Given the customer is Maya",
      "    ✓ Given the customer orders 2 latte",
      "    ✗ Given the order was accepted",
      "        placed order 201",
      "",
    ]);
    expect(outline.filter((line) => line.includes("placed order 201"))).toHaveLength(1);
    // And not written at the moment it was made.
    expect(written).toEqual([]);
  });

  it("leaves the console as it found it when the run ends", async () => {
    const before = console.log;
    await printed((runtime) => registerFeature(runtime, orders, defineOrders));
    expect(console.log).toBe(before);
  });

  it("writes the console at once, and prints no entry, when AUTOMETA_CONSOLE=inherit", async () => {
    process.env["AUTOMETA_CONSOLE"] = "inherit";
    const written: unknown[][] = [];
    const real = console.log;
    console.log = (...values: unknown[]) => void written.push(values);
    let result: Awaited<ReturnType<typeof printed>>;
    try {
      // The runtime's own `write` is injected, so the only console.log calls are the step's.
      result = await printed((runtime) => registerFeature(runtime, orders, defineOrders));
    } finally {
      console.log = real;
    }
    expect(written).toEqual([["placed order", 201]]);
    expect(result.outline.filter((line) => line.includes("placed order 201"))).toEqual([]);
  });

  it("shows a console entry of a scenario that passed, under a line naming its step, and not log's info", async () => {
    const { outline } = await printed((runtime) =>
      registerFeature(
        runtime,
        `Feature: Quiet
  Scenario: Passes
    Given a step that writes
`,
        (scopes) => {
          scopes.given(/^a step that writes$/, () => {
            console.log("from the console");
            console.warn("careful");
            return attach("from log()", "text/x.cucumber.log+plain");
          });
        }
      )
    );
    expect(outline).toContain("        from the console");
    expect(outline.some((line) => line.includes("careful"))).toBe(true);
    expect(outline.some((line) => line.includes("from log()"))).toBe(false);
  });
});

describe("the standalone report: a failure that surfaced in a dependency", () => {
  beforeEach(() => resetEventBus());
  afterEach(() => resetEventBus());

  const feature = `Feature: Dry
  Scenario: A step that threw inside a dependency
    Given a step that fails in a dependency
`;

  it("shows no code frame in node_modules, and counts the dependency's frames as hidden", async () => {
    const { outline } = await printed((runtime) =>
      registerFeature(runtime, feature, (scopes) => {
        scopes.given(/^a step that fails in a dependency$/, () => {
          const error = new Error("unresolved step");
          error.stack = [
            "Error: unresolved step",
            "    at Command.parseAsync (/work/app/node_modules/commander/lib/command.js:1062:18)",
            "    at async run (/work/app/node_modules/commander/lib/command.js:5:1)",
          ].join("\n");
          throw error;
        });
      })
    );

    const text = outline.join("\n");
    expect(text).toContain("Error: unresolved step");
    expect(text).not.toContain("node_modules");
    // No frame of the project's, and no code frame: nothing points into the dependency.
    expect(text).not.toContain("> ");
    expect(outline).toContain("        2 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)");
  });

  it("lands the code frame on the project's own frame beneath the dependency's", async () => {
    const { outline } = await printed((runtime) =>
      registerFeature(runtime, feature, (scopes) => {
        scopes.given(/^a step that fails in a dependency$/, () => {
          const error = new Error("unresolved step");
          error.stack = [
            "Error: unresolved step",
            "    at Command.parseAsync (/work/app/node_modules/commander/lib/command.js:1062:18)",
            "    at Object.<anonymous> (/work/app/src/steps.ts:9:3)",
          ].join("\n");
          throw error;
        });
      })
    );

    const text = outline.join("\n");
    expect(text).toContain("/work/app/src/steps.ts:9:3");
    expect(text).not.toContain("commander");
    expect(outline.some((line) => line.includes("1 frame inside Autometa hidden"))).toBe(true);
  });
});

describe("the standalone report: quarantined scenarios", () => {
  beforeEach(() => resetEventBus());
  afterEach(() => {
    resetEventBus();
    delete process.env.AUTOMETA_STRICT;
  });

  const entry = { feature: "features/till.feature", scenario: "Drops the sale", reason: "flaky till", owner: "till-team", since: "2026-12-01" } as const;
  const source = `Feature: Tills
  Scenario: Drops the sale
    Given a till that drops the sale
`;

  const register = (behaviour: () => void) => (runtime: ReturnType<typeof createCliRuntime>["runtime"]) => {
    registerFeature(
      runtime,
      source,
      (scopes) => {
        scopes.given(/^a till that drops the sale$/, behaviour);
      },
      {} as ExecutorConfig,
      [{ index: 0, line: 2, entry }]
    );
  };

  it("counts a held scenario apart from failed, and does not fail the run", async () => {
    const { outline, summary } = await printed(
      register(() => {
        throw new Error("the till dropped the sale");
      })
    );

    expect(summary).toMatchObject({ total: 1, passed: 0, failed: 0, held: 1, success: true });
    expect(summary.scenarios[0]).toMatchObject({ status: "failed", quarantine: { state: "held", owner: "till-team" } });
    // Under the held line, what a failed scenario shows: the failing step and its last error.
    expect(outline).toEqual([
      "Feature: Tills",
      "  ◇ Scenario: Drops the sale (quarantined: flaky till, till-team, since 2026-12-01)",
      "    ✗ Given a till that drops the sale",
      "        Error: the till dropped the sale",
      "",
      expect.stringMatching(/^ {8}\d+ frames inside Autometa hidden \(AUTOMETA_STACK=full shows them\)$/u),
    ]);
  });

  it("passes a scenario whose entry holds nothing, says so, and keeps the run green", async () => {
    const { outline, summary } = await printed(register(() => undefined));

    expect(summary).toMatchObject({ total: 1, passed: 1, failed: 0, held: 0, success: true });
    expect(summary.scenarios[0]).toMatchObject({ status: "passed", quarantine: { state: "passed" } });
    expect(outline).toEqual([
      "Feature: Tills",
      "  ✓ Scenario: Drops the sale (AM7005: its quarantine entry holds nothing: remove it)",
    ]);
  });

  /** Only a failure the executor suppressed is held: an error that escapes it (a strict listener's) fails the run. */
  it("fails the run when a strict listener rejects after the scenario was held", async () => {
    const { summary } = await printed((runtime) => {
      registerFeature(
        runtime,
        source,
        (scopes) => {
          scopes.given(/^a till that drops the sale$/, () => {
            registerTestListener(
              {
                onScenarioCompleted({ event }) {
                  if (event.pickle.name === "Drops the sale") {
                    throw new Error("the listener refused the scenario");
                  }
                },
              },
              { name: "strict listener", strict: true }
            );
            throw new Error("the till dropped the sale");
          });
        },
        {} as ExecutorConfig,
        [{ index: 0, line: 2, entry }]
      );
    });

    expect(summary).toMatchObject({ total: 1, failed: 1, held: 0, success: false });
    expect(summary.scenarios[0]?.error?.message).toBe("the listener refused the scenario");
    expect(summary.scenarios[0]?.quarantine?.state).not.toBe("held");
  });

  it.each(["onStepStarted", "onStepCompleted"] as const)(
    "fails the run when a strict %s listener rejects in a scenario the entry would hold",
    async (hook) => {
      const { summary } = await printed((runtime) => {
        registerTestListener({ [hook]: () => Promise.reject(new Error("the step listener refused")) }, { name: "strict listener", strict: true });
        register(() => {
          throw new Error("the till dropped the sale");
        })(runtime);
      });

      expect(summary).toMatchObject({ total: 1, failed: 1, held: 0, success: false });
      expect(summary.scenarios[0]?.error?.message).toBe("the step listener refused");
    }
  );

  it("fails the run when a strict listener rejects on a skipped scenario reported after a held one", async () => {
    const { summary } = await printed((runtime) => {
      registerFeature(
        runtime,
        `Feature: Tills
  Scenario: Drops the sale
    Given a till that drops the sale

  @wip
  Scenario: Left out
    Given a till that drops the sale
`,
        (scopes) => {
          scopes.given(/^a till that drops the sale$/, () => {
            registerTestListener(
              {
                onScenarioCompleted({ event }) {
                  if (event.pickle.name === "Left out") {
                    throw new Error("the listener refused the skipped scenario");
                  }
                },
              },
              { name: "strict listener", strict: true }
            );
            throw new Error("the till dropped the sale");
          });
        },
        { test: { tagFilter: "not @wip" } } as ExecutorConfig,
        [{ index: 0, line: 2, entry }]
      );
    });

    expect(summary.held).toBe(0);
    expect(summary.success).toBe(false);
    expect(summary.scenarios.find((scenario) => scenario.name === "Drops the sale")).toMatchObject({ status: "failed" });
  });

  it("fails a scenario whose entry holds nothing under AUTOMETA_STRICT, with AM7005 as its error", async () => {
    process.env.AUTOMETA_STRICT = "1";
    const { summary } = await printed(register(() => undefined));

    expect(summary).toMatchObject({ total: 1, passed: 0, failed: 1, held: 0, success: false });
    expect(summary.scenarios[0]?.error?.message).toContain("AM7005");
  });
});
