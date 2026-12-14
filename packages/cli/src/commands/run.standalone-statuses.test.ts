import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-standalone-statuses");

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
];

/**
 * A scenario that a step ended with no verdict (`endScenario`) in the standalone runtime: its own mark and its own name
 * in the report, its own count in the summary, and a failed run (`success` is false, which makes `autometa run` exit 1).
 * What is printed is compared line by line, as `run.standalone-golden.test.ts` does, with durations replaced and the
 * stack frames and code excerpts under an error left out. The project is written to a scratch folder and run in this process.
 */
describe("the standalone reporter, for a scenario a step ended with no verdict", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;
  let printed: string[] = [];

  beforeAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
    mkdirSync(workRoot, { recursive: true });
  });

  afterAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    for (const key of [...environmentKeys, "AUTOMETA_CACHE_DIR"]) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    dir = join(workRoot, `project-${++counter}`);
    mkdirSync(dir, { recursive: true });
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    printed = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      printed.push(stripVTControlCharacters(args.map(String).join(" ")));
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  const scaffold = (files: Record<string, string>): void => {
    const all: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
});
`,
      "src/suite.ts": `import { defineSuite, endScenario } from "@autometa/autometa";

export const root = defineSuite({});
root.Given("a step that passes", () => undefined);
root.Given("a step that fails", () => {
  throw new Error("the apples ran out");
});
root.Given("a step that skips itself", ({ skip }: { skip: (reason: string) => never }) => {
  skip("not today");
});
root.Given("a number {int}", (_n: number) => undefined);
root.When("the judge abstains", () => endScenario({ status: "inconclusive", reason: "the judge abstained" }));
root.When("the judge is down", () => endScenario({ status: "judge-error", reason: "the judge returned no verdict" }));
root.When("the budget runs out", () => endScenario({ status: "budget-exceeded", reason: "the token budget ran out" }));
`,
      ...files,
    };
    for (const [rel, content] of Object.entries(all)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  /** A frame the project's code or the monorepo's own source is in: where the error was thrown, and what is hidden. */
  const isStackNoise = (line: string): boolean =>
    /^\s*at /u.test(line) ||
    /^\s*\S+:\d+:\d+$/u.test(line) ||
    /^\s*>?\s*\d+ \|/u.test(line) ||
    /^\s*\|\s*\^*\s*$/u.test(line) ||
    /^\s*… \d+ more$/u.test(line) ||
    /^\s*\d+ frames? inside Autometa hidden/u.test(line);

  /**
   * What was printed, line by line, with durations replaced and stack frames and code excerpts left out (with the blank
   * line that sets the location or the hidden-frames note apart from the message).
   */
  const golden = (): string[] => {
    const kept: string[] = [];
    for (const line of printed
      .flatMap((entry) => entry.split("\n"))
      .map((text) => text.replace(/ \(\d+(\.\d+)? (ms|s)\)/gu, " (<t>)").replace(/Duration: \d+(\.\d+)? (ms|s)/u, "Duration: <t>").trimEnd())) {
      if (!isStackNoise(line)) {
        kept.push(line);
      } else if (/^\s*(\S+:\d+:\d+|\d+ frames? inside Autometa hidden.*)$/u.test(line) && kept[kept.length - 1] === "") {
        kept.pop();
      }
    }
    return kept;
  };

  it("shows each no-verdict status under its own name, counts it apart from failed, and fails the run", async () => {
    scaffold({
      "src/features/graded.feature": `Feature: Graded answers
  Scenario: fine
    Given a step that passes

  Scenario: the judge abstains
    Given a step that passes
    When the judge abstains
    Then a step that passes

  Scenario: the judge is down
    When the judge is down

  Scenario: the budget runs out
    When the budget runs out

  Scenario: an ordinary failure
    Given a step that fails
`,
    });

    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect(summary.success).toBe(false);
    expect(summary).toMatchObject({
      total: 5,
      passed: 1,
      failed: 1,
      inconclusive: 1,
      judgeError: 1,
      budgetExceeded: 1,
      skipped: 0,
      pending: 0,
    });
    expect(summary.scenarios.map((s) => [s.name, s.status])).toEqual([
      ["fine", "passed"],
      ["the judge abstains", "inconclusive"],
      ["the judge is down", "judge-error"],
      ["the budget runs out", "budget-exceeded"],
      ["an ordinary failure", "failed"],
    ]);
    expect(golden()).toEqual([
      "Feature: Graded answers",
      "  ✓ Scenario: fine (<t>)",
      "  ? Scenario: the judge abstains [inconclusive] (<t>)",
      "    ✓ Given a step that passes",
      "    ✗ When the judge abstains  src/features/graded.feature:7",
      "        ScenarioEndSignal: inconclusive: the judge abstained",
      "    ○ Then a step that passes",
      "  ! Scenario: the judge is down [judge-error] (<t>)",
      "    ✗ When the judge is down  src/features/graded.feature:11",
      "        ScenarioEndSignal: judge-error: the judge returned no verdict",
      "  ◔ Scenario: the budget runs out [budget-exceeded] (<t>)",
      "    ✗ When the budget runs out  src/features/graded.feature:14",
      "        ScenarioEndSignal: budget-exceeded: the token budget ran out",
      "  ✗ Scenario: an ordinary failure (<t>)",
      "    ✗ Given a step that fails  src/features/graded.feature:17",
      "        Error: the apples ran out",
      "Environment: default | Total: 5 | Passed: 1 | Failed: 1 | Inconclusive: 1 | Judge error: 1 | Budget exceeded: 1 | Duration: <t>",
    ]);
  }, 60_000);
});
