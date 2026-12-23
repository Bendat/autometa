import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import type { ScenarioView, ViewError, ViewFrame, ViewLogEntry } from "../../view/types.js";
import { captureView } from "../../view/__tests__/capture.js";
import { createTerminalReport, type TerminalReportOptions } from "../render.js";
import { isNotSelected } from "../selection.js";
import { attempt, entry, item, view } from "./views.js";

const here = dirname(fileURLToPath(import.meta.url));
/** Read with LF line ends: a Windows checkout may have turned them into CRLF, and the renderer writes LF. */
const golden = (name: string): string => readFileSync(join(here, "golden", `${name}.txt`), "utf8").replace(/\r\n/g, "\n");

const STEPS_FILE = "src/groups/api/orders/orders.steps.ts";

/** The step file of the capture: the throwing line is 43, and the lines around it are what the sketch shows. */
const STEPS_SOURCE = [
  ...Array.from({ length: 40 }, (_, index) => `// line ${index + 1}`),
  'Then("the order was accepted", ({ state, ensure }) => {',
  '  console.log("placed order", state.placed.status);',
  "  ensure(state.placed.status).toBe(200);",
  "});",
].join("\n");

function readSource(file: string): string | undefined {
  return file === STEPS_FILE ? STEPS_SOURCE : undefined;
}

function render(views: readonly ScenarioView[], options: Partial<TerminalReportOptions> = {}): string[] {
  const lines: string[] = [];
  const report = createTerminalReport({ write: (line) => lines.push(line), color: false, readSource, ...options });
  for (const view of views) {
    report.scenario(view);
  }
  report.end();
  return lines;
}

const text = (lines: readonly string[]): string => `${lines.join("\n")}\n`;

describe("the terminal report: a failing scenario", () => {
  it("prints the capture's failure under the step that failed, exactly as the decision shows it", async () => {
    expect(text(render([await captureView()]))).toBe(golden("failing-scenario"));
  });

  it("prints every frame, and no hidden-frames line, with stack: full", async () => {
    const lines = render([await captureView()], { stack: "full" });
    expect(lines.filter((line) => line.trim().startsWith("at "))).toHaveLength(5);
    expect(lines.join("\n")).not.toContain("hidden");
  });

  it("prints no code frame when it cannot read the source", async () => {
    const lines = render([await captureView()], { readSource: () => undefined });
    expect(lines.join("\n")).toContain("src/groups/api/orders/orders.steps.ts:43:31");
    expect(lines.join("\n")).not.toContain("> 43");
  });

  it("colours the marks and the error's first line, and nothing else", async () => {
    const lines = render([await captureView()], { color: true });
    const esc = String.fromCharCode(27);
    const plain = lines.map((line) => line.split(esc).length - 1);
    expect(lines[2]).toContain(`${esc}[32m✓`);
    expect(lines[4]).toContain(`${esc}[31m✗`);
    expect(lines.find((line) => line.includes("EnsureError"))).toContain(`${esc}[31mEnsureError`);
    // The step text is not coloured: the only escapes on a passed step line are the mark's.
    expect(plain[2]).toBe(2);
  });
});

describe("the terminal report: other scenarios", () => {
  it("writes a scenario that passed as one line", () => {
    const passed = view({
      name: "Pays by card",
      attempts: [attempt({ durationMs: 4, items: [item({ text: "a" }), item({ text: "b" })] })],
      outcome: { status: "passed", attempts: 1 },
    });
    expect(render([passed])).toEqual(["Feature: Orders", "  ✓ Scenario: Pays by card (4 ms)"]);
  });

  it("writes the feature's heading again when a scenario of another feature came between", () => {
    const one = view({ name: "One" });
    const other = view({ name: "Other", feature: { keyword: "Feature", name: "Refunds", uri: "refunds.feature" } });
    const lines = render([one, one, other, one]);
    expect(lines.filter((line) => line.startsWith("Feature:"))).toEqual([
      "Feature: Orders",
      "Feature: Refunds",
      "Feature: Orders",
    ]);
  });

  it("writes a rule's and an outline's headings once, and the row's values under a failing example", () => {
    const row = (name: string, status: "passed" | "failed", values: Record<string, string>) =>
      view({
        name,
        keyword: "Example",
        rule: { keyword: "Rule", name: "Cards" },
        outline: { keyword: "Scenario Outline", name: "Paying by <method>" },
        example: { index: 0, values },
        attempts: [
          attempt({
            status,
            items: [item({ keyword: "Given ", text: "a till", status: status === "passed" ? "passed" : "failed" })],
          }),
        ],
        outcome: { status, attempts: 1 },
      });
    const lines = render([
      row("Paying by voucher", "passed", { method: "voucher" }),
      row("Paying by cash", "failed", { method: "cash", amount: "5" }),
    ]);
    expect(lines).toEqual([
      "Feature: Orders",
      "  Rule: Cards",
      "    Scenario Outline: Paying by <method>",
      "      ✓ Example: Paying by voucher [method: voucher]",
      "      ✗ Example: Paying by cash",
      "        method: cash · amount: 5",
      "        ✗ Given a till",
    ]);
  });

  it("writes a skipped scenario as one line with the reason, and a pending one with its steps", () => {
    const skipped = view({
      name: "Tagged out",
      attempts: [attempt({ status: "skipped", reason: "tag-filter" })],
      outcome: { status: "skipped", attempts: 0 },
    });
    const pending = view({
      name: "Waits for the menu",
      attempts: [
        attempt({
          status: "pending",
          reason: "waiting for the menu",
          items: [
            item({ keyword: "Given ", text: "a till" }),
            item({ keyword: "When ", text: "the menu loads", status: "skipped" }),
          ],
        }),
      ],
      outcome: { status: "pending", attempts: 1 },
    });
    expect(render([skipped, pending])).toEqual([
      "Feature: Orders",
      "  ○ Scenario: Tagged out (not selected)",
      "  ◌ Scenario: Waits for the menu (pending: waiting for the menu)",
      "    ✓ Given a till",
      "    ○ When the menu loads",
    ]);
  });

  it("names a status that says no verdict after the scenario, and shows its steps", () => {
    const judged = view({
      name: "Judged",
      attempts: [attempt({ status: "inconclusive", items: [item({ keyword: "Then ", text: "the judge agrees", status: "failed" })] })],
      outcome: { status: "inconclusive", attempts: 1 },
    });
    expect(render([judged])).toEqual([
      "Feature: Orders",
      "  ? Scenario: Judged [inconclusive]",
      "    ✗ Then the judge agrees",
    ]);
  });

  it("prints a failure no step owns, a failing hook with its label, and hides a hook that passed", () => {
    const error: ViewError = { name: "ExecutionTimeoutError", message: "Scenario timed out after 5000 ms", frames: [] };
    const broken = view({
      name: "Slow",
      attempts: [
        attempt({
          status: "failed",
          items: [
            item({ kind: "hook", text: "Before: open the till", status: "passed" }),
            item({ kind: "hook", text: "After: close the till", status: "failed", error: { ...error, message: "till stuck" } }),
          ],
          error,
        }),
      ],
      outcome: { status: "failed", attempts: 1 },
    });
    expect(render([broken])).toEqual([
      "Feature: Orders",
      "  ✗ Scenario: Slow",
      "    ✗ After: close the till",
      "        ExecutionTimeoutError: till stuck",
      "    ExecutionTimeoutError: Scenario timed out after 5000 ms",
    ]);
  });

  it("falls back to the step definition's line when the error has no frame of the project's", () => {
    const failed = view({
      name: "Times out",
      attempts: [
        attempt({
          status: "failed",
          items: [
            item({
              keyword: "Then ",
              text: "it answers",
              status: "failed",
              location: { file: "orders.feature", line: 7 },
              definition: { file: STEPS_FILE, line: 41, column: 1 },
              error: { name: "ExecutionTimeoutError", message: "step timed out", frames: [{ text: "at node:timers:1:1", framework: true }] },
            }),
          ],
        }),
      ],
      outcome: { status: "failed", attempts: 1 },
    });
    expect(render([failed])).toEqual([
      "Feature: Orders",
      "  ✗ Scenario: Times out",
      "    ✗ Then it answers  orders.feature:7",
      "        ExecutionTimeoutError: step timed out",
      "",
      `        Step definition ${STEPS_FILE}:41`,
      "          39 | // line 39",
      "          40 | // line 40",
      '        > 41 | Then("the order was accepted", ({ state, ensure }) => {',
      "             | ^",
      "          42 |   console.log(\"placed order\", state.placed.status);",
      "        1 frame inside Autometa hidden (AUTOMETA_STACK=full shows them)",
    ]);
  });

  it("shows the project's other frames, and cuts them after eight", () => {
    const frames: ViewFrame[] = Array.from({ length: 11 }, (_, index) => ({
      text: `at step${index} (src/a.ts:${index + 1}:1)`,
      location: { file: "src/a.ts", line: index + 1, column: 1 },
      framework: false,
    }));
    const failed = view({
      name: "Deep",
      attempts: [
        attempt({
          status: "failed",
          items: [item({ text: "boom", status: "failed", error: { name: "Error", message: "x", location: frames[0]?.location ?? { file: "src/a.ts", line: 1 }, frames } })],
        }),
      ],
      outcome: { status: "failed", attempts: 1 },
    });
    const lines = render([failed], { readSource: () => undefined });
    expect(lines.filter((line) => line.trim().startsWith("at "))).toHaveLength(8);
    expect(lines[lines.length - 1]).toBe("        … 2 more");
  });
});

describe("the terminal report: log entries", () => {
  const passedWith = (entries: Record<string, ViewLogEntry[]>): ScenarioView =>
    view({
      name: "Logs",
      attempts: [
        attempt({
          items: Object.entries(entries).map(([name, logs]) => item({ keyword: "Given ", text: name, logs })),
        }),
      ],
      outcome: { status: "passed", attempts: 1 },
    });
  const logs = {
    "a quiet step": [entry("breadcrumb"), entry("dbg", { level: "debug" })],
    "a loud step": [entry("seen now", { source: "console" }), entry("slow", { level: "warn" }), entry("broke", { level: "error", source: "console" })],
  };

  it("hides an info entry from log on a passed scenario and shows a console one, under its step", () => {
    expect(render([passedWith(logs)])).toEqual([
      "Feature: Orders",
      "  ✓ Scenario: Logs",
      "    Given a loud step",
      "        seen now",
      "        warn  slow",
      "        error broke",
    ]);
  });

  it("shows every entry with logs: all, and none of a passed scenario's with logs: failed", () => {
    expect(render([passedWith(logs)], { logs: "all" })).toContain("        breadcrumb");
    expect(render([passedWith(logs)], { logs: "failed" })).toEqual(["Feature: Orders", "  ✓ Scenario: Logs"]);
  });

  it("shows every entry of a scenario that failed, whatever logs says, and its attachments by name", () => {
    const failed = view({
      name: "Fails",
      attempts: [
        attempt({
          status: "failed",
          items: [
            item({
              keyword: "Then ",
              text: "it works",
              status: "failed",
              logs: [entry("breadcrumb")],
              attachments: [
                { name: "order payload", mediaType: "application/json", bytes: 1234 },
                { mediaType: "application/vnd.autometa.http-exchange+json", bytes: 90 },
              ],
            }),
          ],
        }),
      ],
      outcome: { status: "failed", attempts: 1 },
    });
    expect(render([failed], { logs: "failed" })).toEqual([
      "Feature: Orders",
      "  ✗ Scenario: Fails",
      "    ✗ Then it works",
      "        breadcrumb",
      "        attached order payload (application/json, 1.2 kB)",
    ]);
  });
});

describe("the terminal report: what has no scenario", () => {
  it("writes a failure that belongs to no scenario under its own name, and the next scenario writes its headings again", () => {
    const lines: string[] = [];
    const report = createTerminalReport({ write: (line) => lines.push(line), color: false });
    const passed = view({
      name: "Fine",
      attempts: [attempt({ durationMs: 2, items: [item({ text: "a" })] })],
      outcome: { status: "passed", attempts: 1 },
    });
    report.scenario(passed);
    report.failure("groups/api/login.feature", {
      name: "ProjectError",
      message: "AM2108: Feature is not placed.\nDeclare the group.",
      frames: [],
    });
    report.scenario(passed);
    expect(lines).toEqual([
      "Feature: Orders",
      "  ✓ Scenario: Fine (2 ms)",
      "✗ groups/api/login.feature",
      "  ProjectError: AM2108: Feature is not placed.",
      "  Declare the group.",
      "Feature: Orders",
      "  ✓ Scenario: Fine (2 ms)",
    ]);
  });

  it("shows no duration for a scenario that was never run", () => {
    const skipped = view({
      name: "Tagged out",
      attempts: [attempt({ status: "skipped", reason: "tag-filter", durationMs: 0 })],
      outcome: { status: "skipped", attempts: 0 },
    });
    expect(render([skipped])).toEqual(["Feature: Orders", "  ○ Scenario: Tagged out (not selected)"]);
  });
});

describe("the terminal report: outcomes", () => {
  it("writes a flaky pass with a line for each earlier attempt", () => {
    const failure: ViewError = { name: "Error", message: "boom\nsecond line", frames: [] };
    const flaky = view({
      name: "Sometimes",
      attempts: [
        attempt({ attempt: 0, status: "failed", items: [item({ text: "x", status: "failed", error: failure })] }),
        attempt({ attempt: 1, status: "passed", durationMs: 3 }),
      ],
      outcome: { status: "passed", attempts: 2, flaky: true },
    });
    expect(render([flaky])).toEqual([
      "Feature: Orders",
      "  ✓ Scenario: Sometimes (flaky: passed on attempt 2) (3 ms)",
      "    attempt 1 failed: boom",
    ]);
  });

  it("says how many attempts a flaky pass was allowed when the host knows", () => {
    const flaky = view({
      name: "Sometimes",
      attempts: [
        attempt({ attempt: 0, status: "failed", items: [item({ text: "x", status: "failed" })] }),
        attempt({ attempt: 1, status: "passed", durationMs: 3 }),
      ],
      outcome: { status: "passed", attempts: 2, flaky: true },
    });
    expect(render([flaky], { attemptsAllowed: 3 })[1]).toBe("  ✓ Scenario: Sometimes (flaky: passed on attempt 2 of 3) (3 ms)");
    // A count that cannot be right (fewer than the attempt it passed on) is not written.
    expect(render([flaky], { attemptsAllowed: 1 })[1]).toBe("  ✓ Scenario: Sometimes (flaky: passed on attempt 2) (3 ms)");
  });

  it("writes a repeated scenario's count and the block of the first failing repetition only", () => {
    const repetition = (index: number, status: "passed" | "failed") =>
      attempt({
        attempt: index,
        repeat: { index, of: 20 },
        status,
        items: [item({ keyword: "Then ", text: `repetition ${index + 1}`, status })],
      });
    const repeated = view({
      name: "Steady",
      attempts: [repetition(0, "passed"), repetition(1, "failed"), repetition(2, "failed")],
      outcome: { status: "failed", attempts: 3, repeat: { of: 20, passed: 1, failed: 2, other: 0 } },
    });
    expect(render([repeated])).toEqual([
      "Feature: Orders",
      "  ✗ Scenario: Steady (2 of 20 failed)",
      "    ✗ Then repetition 2",
    ]);
    const allPassed = view({
      name: "Steady",
      attempts: [repetition(0, "passed")],
      outcome: { status: "passed", attempts: 5, repeat: { of: 5, passed: 5, failed: 0, other: 0 } },
    });
    expect(render([allPassed])[1]).toBe("  ✓ Scenario: Steady (5 of 5 passed)");
  });

  it("shows the block of the first failing repetition, not of an attempt a retry later cleared", () => {
    const failing = (text: string) => [item({ keyword: "Then ", text, status: "failed" as const })];
    const repeated = view({
      name: "Steady",
      attempts: [
        // Repetition 0 failed once and passed on its retry: it passed.
        attempt({ attempt: 0, repeat: { index: 0, of: 3 }, status: "failed", items: failing("repetition 1, attempt 1") }),
        attempt({ attempt: 1, repeat: { index: 0, of: 3 }, status: "passed" }),
        // Repetition 1 failed on both attempts: this is the one to show.
        attempt({ attempt: 0, repeat: { index: 1, of: 3 }, status: "failed", items: failing("repetition 2, attempt 1") }),
        attempt({ attempt: 1, repeat: { index: 1, of: 3 }, status: "failed", items: failing("repetition 2, attempt 2") }),
        attempt({ attempt: 0, repeat: { index: 2, of: 3 }, status: "passed" }),
      ],
      outcome: { status: "failed", attempts: 5, repeat: { of: 3, passed: 2, failed: 1, other: 0 } },
    });
    expect(render([repeated])).toEqual([
      "Feature: Orders",
      "  ✗ Scenario: Steady (1 of 3 failed)",
      "    ✗ Then repetition 2, attempt 2",
    ]);
  });

  it("writes a repeated scenario that needed a retry as flaky, without the attempt it passed on", () => {
    const repeated = view({
      name: "Steady",
      attempts: [
        attempt({ attempt: 0, repeat: { index: 0, of: 3 }, status: "failed", items: [item({ text: "x", status: "failed" })] }),
        attempt({ attempt: 1, repeat: { index: 0, of: 3 }, status: "passed" }),
        attempt({ attempt: 0, repeat: { index: 1, of: 3 }, status: "passed" }),
        attempt({ attempt: 0, repeat: { index: 2, of: 3 }, status: "passed" }),
      ],
      outcome: { status: "passed", attempts: 4, flaky: true, repeat: { of: 3, passed: 3, failed: 0, other: 0 } },
    });
    expect(render([repeated], { attemptsAllowed: 2 })).toEqual(["Feature: Orders", "  ✓ Scenario: Steady (flaky) (3 of 3 passed)"]);
  });

  it("gives no count for a repeated scenario that a repetition ended pending, and says why", () => {
    const pending = view({
      name: "Not yet",
      attempts: [attempt({ attempt: 0, repeat: { index: 0, of: 5 }, status: "pending", reason: "waiting on the till" })],
      outcome: { status: "pending", attempts: 1, repeat: { of: 5, passed: 0, failed: 0, other: 1 } },
    });
    expect(render([pending])).toEqual(["Feature: Orders", "  ◌ Scenario: Not yet (pending: waiting on the till)"]);
  });

  it("shows a held quarantine's failing step and last error under its Held mark, as for a failure", () => {
    const held = view({
      name: "Known bad",
      attempts: [
        attempt({
          status: "failed",
          items: [
            item({ keyword: "Given ", text: "the till drops the sale", status: "failed", error: { name: "Error", message: "drawer jammed", frames: [] } }),
          ],
        }),
      ],
      outcome: {
        status: "failed",
        attempts: 1,
        quarantine: { state: "held", reason: "flaky till", owner: "till-team", since: "2026-12-01" },
      },
    });
    const output = render([held]);
    expect(output.slice(0, 3)).toEqual([
      "Feature: Orders",
      "  ◇ Scenario: Known bad (quarantined: flaky till, till-team, since 2026-12-01)",
      expect.stringContaining("✗ Given the till drops the sale"),
    ]);
    expect(output.join("\n")).toContain("Error: drawer jammed");
  });

  it("says a quarantine entry holds nothing when the scenario passed, and that it can go (AM7005)", () => {
    const fixed = view({
      name: "Fixed since",
      attempts: [attempt({ status: "passed" })],
      outcome: {
        status: "passed",
        attempts: 1,
        quarantine: { state: "passed", reason: "flaky till", owner: "till-team", since: "2026-12-01" },
      },
    });
    expect(render([fixed])).toEqual([
      "Feature: Orders",
      "  ✓ Scenario: Fixed since (AM7005: its quarantine entry holds nothing: remove it)",
    ]);
  });
});

describe("the terminal report: notes and the end", () => {
  it("writes a note as it is, and starts the headings over after end()", () => {
    const lines: string[] = [];
    const report = createTerminalReport({ write: (line) => lines.push(line), color: false });
    report.scenario(view({ name: "A" }));
    report.note("Feature could not load: broken.feature");
    report.end();
    report.scenario(view({ name: "A" }));
    expect(lines).toEqual([
      "Feature: Orders",
      "  ✓ Scenario: A",
      "Feature could not load: broken.feature",
      "Feature: Orders",
      "  ✓ Scenario: A",
    ]);
  });

  it("reads AUTOMETA_STACK=full from the environment", async () => {
    const before = process.env["AUTOMETA_STACK"];
    process.env["AUTOMETA_STACK"] = "full";
    try {
      expect(render([await captureView()], { stack: undefined as never }).join("\n")).not.toContain("hidden");
    } finally {
      if (before === undefined) {
        delete process.env["AUTOMETA_STACK"];
      } else {
        process.env["AUTOMETA_STACK"] = before;
      }
    }
  });
});

describe("the terminal report: what a host adds", () => {
  it("writes the project dim after the scenario's name, before an example's values and the qualifiers", () => {
    const row = view({
      name: "Paying by voucher",
      keyword: "Example",
      outline: { keyword: "Scenario Outline", name: "Paying by <method>" },
      example: { index: 0, values: { method: "voucher" } },
      attempts: [attempt({ durationMs: 4 })],
      outcome: { status: "passed", attempts: 1 },
    });
    const lines: string[] = [];
    const report = createTerminalReport({ write: (line) => lines.push(line), color: false });
    report.scenario(row, { project: "chromium" });
    expect(lines).toEqual([
      "Feature: Orders",
      "  Scenario Outline: Paying by <method>",
      "    ✓ Example: Paying by voucher [chromium] [method: voucher] (4 ms)",
    ]);
  });

  it("takes the attempts a scenario may make from the host, over the report's own", () => {
    const flaky = view({
      name: "Sometimes",
      attempts: [attempt({ attempt: 0, status: "failed" }), attempt({ attempt: 1, durationMs: 3 })],
      outcome: { status: "passed", attempts: 2, flaky: true },
    });
    const lines: string[] = [];
    const report = createTerminalReport({ write: (line) => lines.push(line), color: false, attemptsAllowed: 5 });
    report.scenario(flaky, { attemptsAllowed: 3 });
    expect(lines[1]).toBe("  ✓ Scenario: Sometimes (flaky: passed on attempt 2 of 3) (3 ms)");
  });

  it("draws a heading and a scenario with no keyword as their names alone", () => {
    const plain = view({
      name: "takes cash",
      keyword: "",
      feature: { keyword: "", name: "Till", uri: "till.spec.ts" },
      rule: { keyword: "", name: "Cash" },
      attempts: [attempt({ durationMs: 5 })],
      outcome: { status: "passed", attempts: 1 },
    });
    const lines: string[] = [];
    const report = createTerminalReport({ write: (line) => lines.push(line), color: false });
    report.scenario(plain);
    expect(lines).toEqual(["Till", "  Cash", "    ✓ takes cash (5 ms)"]);
  });
});


describe("a scenario the run did not select", () => {
  const left = (reason: string, attempts = 0, durationMs = 0) =>
    view({
      name: "Left out",
      attempts: [attempt({ status: "skipped", reason, durationMs })],
      outcome: { status: "skipped", attempts },
    });

  it("is told from a skipped one: the selection left it out before anything ran", () => {
    expect(isNotSelected(left("tag-filter"))).toBe(true);
  });

  it("is not one skip-tag, no-steps or a step skipped", () => {
    expect(isNotSelected(left("skip-tag"))).toBe(false);
    expect(isNotSelected(left("no-steps"))).toBe(false);
    // A step that gives the same words as its reason ran: it took time, and an attempt.
    expect(isNotSelected(left("tag-filter", 1, 3))).toBe(false);
  });
});
