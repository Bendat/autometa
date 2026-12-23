import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import type { ScenarioView, ViewAttempt } from "../../view/types.js";
import { captureView } from "../../view/__tests__/capture.js";
import { createTerminalReport } from "../render.js";
import { attempt, entry, item, view } from "./views.js";

/**
 * The blocks on the page `reference/technical/terminal-output.md` are the renderer's own output. Each is built here and must appear
 * on the page, word for word, so the page cannot drift from what a run prints.
 */
const here = dirname(fileURLToPath(import.meta.url));
// Read with LF line ends: a Windows checkout may have turned them into CRLF, and the renderer writes LF.
const lf = (text: string): string => text.replace(/\r\n/g, "\n");
const page = lf(
  readFileSync(
    resolve(here, "..", "..", "..", "..", "..", "documentation", "website", "docs", "reference", "technical", "terminal-output.md"),
    "utf8"
  )
);
const golden = (name: string): string => lf(readFileSync(join(here, "golden", `${name}.txt`), "utf8"));

const STEPS_FILE = "src/groups/api/orders/orders.steps.ts";
const STEPS_SOURCE = [
  ...Array.from({ length: 40 }, (_, index) => `// line ${index + 1}`),
  'Then("the order was accepted", ({ state, ensure }) => {',
  '  console.log("placed order", state.placed.status);',
  "  ensure(state.placed.status).toBe(200);",
  "});",
].join("\n");

function render(views: readonly ScenarioView[], attemptsAllowed?: number): string {
  const lines: string[] = [];
  const report = createTerminalReport({
    write: (line) => lines.push(line),
    color: false,
    ...(attemptsAllowed !== undefined ? { attemptsAllowed } : {}),
    readSource: (file) => (file === STEPS_FILE ? STEPS_SOURCE : undefined),
  });
  for (const each of views) {
    report.scenario(each);
  }
  return `${lines.join("\n")}\n`;
}

/** The text of a fenced block on the page must contain this output. */
function expectOnPage(output: string): void {
  expect(page, `The page has no block with this output:\n${output}`).toContain(`\`\`\`text\n${output}\`\`\``);
}

const passedLine = (name: string, durationMs: number): ScenarioView =>
  view({
    name,
    feature: { keyword: "Feature", name: "Orders share what a scenario created", uri: "orders.feature" },
    attempts: [attempt({ durationMs, items: [item({ text: "a step" })] })],
    outcome: { status: "passed", attempts: 1 },
  });

const failedOutcome = { status: "failed" as const, attempts: 1 };

describe("reference/technical/terminal-output.md", () => {
  it("shows a scenario that passed as one line", () => {
    expectOnPage(
      render([
        passedLine("A later step adds to what an earlier one stored", 4),
        passedLine("A refused order is kept whole, status and all", 2),
      ])
    );
  });

  it("shows the failure of the capture", async () => {
    const output = render([await captureView()]);
    expect(output).toBe(golden("failing-scenario"));
    expectOnPage(output);
  });

  it("shows the step definition when the stack has no frame of the project's", () => {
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
              error: {
                name: "ExecutionTimeoutError",
                message: "step timed out",
                frames: [{ text: "at node:timers:1:1", framework: true }],
              },
            }),
          ],
        }),
      ],
      outcome: failedOutcome,
    });
    expectOnPage(render([{ ...failed, feature: { keyword: "Feature", name: "Orders" } }]));
  });

  it("shows a failing hook and a failure no step owns", () => {
    const error = { name: "ExecutionTimeoutError", message: "Scenario timed out after 5000 ms", frames: [] };
    const broken = view({
      name: "Slow",
      feature: { keyword: "Feature", name: "Orders" },
      attempts: [
        attempt({
          status: "failed",
          items: [
            item({ kind: "hook", text: "Before: open the till" }),
            item({ kind: "hook", text: "After: close the till", status: "failed", error: { ...error, message: "till stuck" } }),
          ],
          error,
        }),
      ],
      outcome: failedOutcome,
    });
    expectOnPage(render([broken]));
  });

  it("shows a skipped and a pending scenario", () => {
    const feature = { keyword: "Feature", name: "Orders" };
    const skipped = view({
      name: "Gift cards",
      feature,
      attempts: [attempt({ status: "skipped", reason: "skip-tag" })],
      outcome: { status: "skipped", attempts: 0 },
    });
    const pending = view({
      name: "Waits for the menu",
      feature,
      attempts: [
        attempt({
          status: "pending",
          reason: "waiting for the menu",
          items: [item({ keyword: "Given ", text: "a till" }), item({ keyword: "When ", text: "the menu loads", status: "skipped" })],
        }),
      ],
      outcome: { status: "pending", attempts: 1 },
    });
    expectOnPage(render([skipped, pending]));
  });

  it("shows a scenario the run did not select, which only --verbose lists", () => {
    const leftOut = view({
      name: "Refunds",
      feature: { keyword: "Feature", name: "Orders" },
      attempts: [attempt({ status: "skipped", reason: "tag-filter" })],
      outcome: { status: "skipped", attempts: 0 },
    });
    expectOnPage(render([leftOut]));
  });

  it("shows the rows of an outline", () => {
    const row = (name: string, status: "passed" | "failed", values: Record<string, string>) =>
      view({
        name,
        feature: { keyword: "Feature", name: "Orders" },
        keyword: "Example",
        rule: { keyword: "Rule", name: "Cards" },
        outline: { keyword: "Scenario Outline", name: "Paying by <method>" },
        example: { index: 0, values },
        attempts: [attempt({ status, items: [item({ keyword: "Given ", text: "a till", status })] })],
        outcome: { status, attempts: 1 },
      });
    expectOnPage(
      render([row("Paying by voucher", "passed", { method: "voucher" }), row("Paying by cash", "failed", { method: "cash", amount: "5" })])
    );
  });

  it("shows the log entries of a passed scenario", () => {
    const logs = view({
      name: "Logs",
      feature: { keyword: "Feature", name: "Orders" },
      attempts: [
        attempt({
          items: [
            item({ keyword: "Given ", text: "a quiet step", logs: [entry("breadcrumb"), entry("dbg", { level: "debug" })] }),
            item({
              keyword: "Given ",
              text: "a loud step",
              logs: [
                entry("seen now", { source: "console" }),
                entry("slow", { level: "warn" }),
                entry("broke", { level: "error", source: "console" }),
              ],
            }),
          ],
        }),
      ],
      outcome: { status: "passed", attempts: 1 },
    });
    expectOnPage(render([logs]));
  });

  it("shows a feature that could not load", () => {
    const lines: string[] = [];
    const report = createTerminalReport({ write: (line) => lines.push(line), color: false });
    report.scenario(passedLine("The root steps run", 3));
    report.failure("src/groups/ghost/ghost.feature", {
      name: "ProjectError",
      message:
        'AM2108: Feature "src/groups/ghost/ghost.feature" is under "src/groups" and implies group "ghost", but "ghost" is not declared in config.modules.groups.',
      frames: [],
    });
    expectOnPage(`${lines.join("\n")}\n`);
  });

  it("shows a flaky pass, a repeated scenario and a held quarantine", () => {
    const feature = { keyword: "Feature", name: "Orders" };
    const flaky = view({
      name: "Sometimes",
      feature,
      attempts: [
        attempt({
          status: "failed",
          items: [item({ text: "x", status: "failed", error: { name: "Error", message: "boom", frames: [] } })],
        }),
        attempt({ attempt: 1, durationMs: 3 }),
      ],
      outcome: { status: "passed", attempts: 2, flaky: true },
    });
    const repetition = (index: number, status: ViewAttempt["status"]) =>
      attempt({
        attempt: index,
        repeat: { index, of: 20 },
        status,
        items: [item({ keyword: "Then ", text: `repetition ${index + 1}`, status: status === "passed" ? "passed" : "failed" })],
      });
    const repeated = view({
      name: "Steady",
      feature,
      attempts: [repetition(0, "passed"), repetition(1, "failed")],
      outcome: { status: "failed", attempts: 2, repeat: { of: 20, passed: 1, failed: 2, other: 0 } },
    });
    const held = view({
      name: "Known bad",
      feature,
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
    expectOnPage(render([flaky, repeated, held], 3));
  });
});
