import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-standalone-golden");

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
 * The whole of what `autometa run --standalone` prints for a small project, compared line by line: the
 * heading of each feature, the mark and name of each scenario, a failing step with its error block, an
 * undefined step, the examples of a Scenario Outline and the closing summary. The project is written to a
 * scratch folder and run in this process, the way `run.standalone-reporting.test.ts` does.
 *
 * Three kinds of line are not stable and are left out of the comparison: durations (replaced by a
 * placeholder), and the stack frames and code excerpts under an error, which name the monorepo's own source
 * files and lines. Everything else is compared as printed.
 */
describe("the standalone reporter's printed output", () => {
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
      "src/suite.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
root.Given("a step that passes", () => undefined);
root.Given("a step that fails", () => {
  throw new Error("the apples ran out");
});
root.Given("a step that skips itself", ({ skip }: { skip: (reason: string) => never }) => {
  skip("not today");
});
root.Given("a number {int}", (_n: number) => undefined);
root.Given("a failing number {int}", (n: number) => {
  if (n === 2) {
    throw new Error("two is bad");
  }
});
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

  it("prints each feature with its scenarios, a failing step's error block, an undefined step, outline examples and the summary", async () => {
    scaffold({
      "src/features/apples.feature": `Feature: Apples
  Scenario: count
    Given a step that passes
    And a step that fails
    And a step that passes

  Scenario: undefined
    Given a step nobody wrote

  Scenario Outline: numbers
    Given a failing number <n>

    Examples:
      | n |
      | 1 |
      | 2 |
`,
      "src/features/pears.feature": `Feature: Pears
  Scenario: count
    Given a step that passes
`,
    });

    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect([summary.total, summary.passed, summary.failed, summary.skipped, summary.pending]).toEqual([5, 2, 3, 0, 0]);
    expect(summary.success).toBe(false);
    expect(golden()).toEqual([
      "Feature: Apples",
      "  ✗ Scenario: count (<t>)",
      "    ✓ Given a step that passes",
      "    ✗ And a step that fails  src/features/apples.feature:4",
      "        Error: the apples ran out",
      "    ○ And a step that passes",
      "  ✗ Scenario: undefined (<t>)",
      "    ✗ Given a step nobody wrote  src/features/apples.feature:8",
      "        DiagnosticError: AM2101: No step definition matched:",
      "",
      "        'Given a step nobody wrote'",
      "",
      "        in scenario 'undefined' for feature 'Apples'.",
      "  Scenario Outline: numbers",
      "    ✓ Example: numbers [n: 1] (<t>)",
      "    ✗ Example: numbers (<t>)",
      "      n: 2",
      "      ✗ Given a failing number 2  src/features/apples.feature:11",
      "          Error: two is bad",
      "Feature: Pears",
      "  ✓ Scenario: count (<t>)",
      "Environment: default | Total: 5 | Passed: 2 | Failed: 3 | Duration: <t>",
    ]);
  }, 60_000);

  it("files a repeated scenario name under each feature and counts both, and the passing one is not marked by the other's failure", async () => {
    scaffold({
      "src/features/a.feature": `Feature: First
  Scenario: shared
    Given a step that fails
`,
      "src/features/b.feature": `Feature: Second
  Scenario: shared
    Given a step that passes
`,
    });

    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect(summary.scenarios.map((s) => [s.fullName, s.status])).toEqual([
      ["First › shared", "failed"],
      ["Second › shared", "passed"],
    ]);
    expect(golden()).toEqual([
      "Feature: First",
      "  ✗ Scenario: shared (<t>)",
      "    ✗ Given a step that fails  src/features/a.feature:3",
      "        Error: the apples ran out",
      "Feature: Second",
      "  ✓ Scenario: shared (<t>)",
      "Environment: default | Total: 2 | Passed: 1 | Failed: 1 | Duration: <t>",
    ]);
  }, 60_000);

  it("prints a pending scenario with its reason and a scenario left out by the tag filter, and counts one as pending and one as skipped", async () => {
    scaffold({
      "src/features/day.feature": `Feature: The day
  Scenario: runs
    Given a step that passes

  Scenario: skips itself
    Given a step that skips itself

  @later
  Scenario: filtered out
    Given a step that passes
`,
    });

    const summary = await runFeatures({ cwd: dir, mode: "standalone", tags: "not @later" });

    // The block says pending, and so does the count: a scenario that ended pending is not folded into `Skipped`.
    expect([summary.total, summary.passed, summary.failed, summary.skipped, summary.pending]).toEqual([3, 1, 0, 1, 1]);
    expect(summary.success).toBe(true);
    expect(golden()).toEqual([
      "Feature: The day",
      "  ✓ Scenario: runs (<t>)",
      "  ◌ Scenario: skips itself (pending: not today) (<t>)",
      "    ○ Given a step that skips itself",
      "  ○ Scenario: filtered out (skipped: tag-filter)",
      "Environment: default | Total: 3 | Passed: 1 | Skipped: 1 | Pending: 1 | Duration: <t>",
    ]);
  }, 60_000);

  it("prints a scenario with no steps as skipped with the reason no-steps, runs nothing of its Background, and counts it as skipped", async () => {
    scaffold({
      "src/features/drafts.feature": `Feature: Drafts
  Background:
    Given a step that fails

  Scenario: not written yet

  Scenario Outline: rows not written yet
    Examples:
      | n |
      | 1 |
`,
      "src/features/written.feature": `Feature: Written
  Scenario: runs
    Given a step that passes

  Scenario: not written yet either
`,
    });

    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect([summary.total, summary.passed, summary.failed, summary.skipped, summary.pending]).toEqual([4, 1, 0, 3, 0]);
    expect(summary.success).toBe(true);
    expect(golden()).toEqual([
      "Feature: Drafts",
      "  ○ Scenario: not written yet (skipped: no-steps)",
      "  Scenario Outline: rows not written yet",
      "    ○ Example: rows not written yet [n: 1] (skipped: no-steps)",
      "Feature: Written",
      "  ✓ Scenario: runs (<t>)",
      "  ○ Scenario: not written yet either (skipped: no-steps)",
      "Environment: default | Total: 4 | Passed: 1 | Skipped: 3 | Duration: <t>",
    ]);
  }, 60_000);

  it("prints a scenario with no steps as skipped with its reason in a dry run too, beside the pending ones", async () => {
    scaffold({
      "src/features/drafts.feature": `Feature: Drafts
  Background:
    Given a step that passes

  Scenario: runs
    Given a step that passes

  Scenario: not written yet
`,
    });

    const summary = await runFeatures({ cwd: dir, mode: "standalone", dryRun: true });

    expect([summary.total, summary.passed, summary.failed, summary.skipped, summary.pending]).toEqual([2, 0, 0, 1, 1]);
    expect(golden()).toEqual([
      "Feature: Drafts",
      "  ◌ Scenario: runs (pending: dry run) (<t>)",
      "  ○ Scenario: not written yet (skipped: no-steps)",
      "Environment: default | Total: 2 | Skipped: 1 | Pending: 1 | Duration: <t>",
    ]);
  }, 60_000);

  it("prints every scenario of a dry run as pending with the reason, and an undefined step as the one failure", async () => {
    scaffold({
      "src/features/day.feature": `Feature: The day
  Scenario: runs
    Given a step that passes

  Scenario: undefined
    Given a step nobody wrote

  Scenario Outline: numbers
    Given a number <n>

    Examples:
      | n |
      | 1 |
      | 2 |
`,
    });

    const summary = await runFeatures({ cwd: dir, mode: "standalone", dryRun: true });

    expect([summary.total, summary.passed, summary.failed, summary.skipped, summary.pending]).toEqual([4, 0, 1, 0, 3]);
    expect(golden()).toEqual([
      "Feature: The day",
      "  ◌ Scenario: runs (pending: dry run) (<t>)",
      "  ✗ Scenario: undefined (<t>)",
      "    DryRunStepResolutionError: Dry run found 1 unresolved step in scenario 'undefined':",
      "",
      "    Undefined step at src/features/day.feature:6:5",
      "      Given a step nobody wrote",
      "      Closest step (weak match):",
      "        - Given a number {int}",
      "  Scenario Outline: numbers",
      "    ◌ Scenario: numbers [Example 1 · n=1] (pending: dry run) (<t>)",
      "    ◌ Scenario: numbers [Example 2 · n=2] (pending: dry run) (<t>)",
      "Environment: default | Total: 4 | Failed: 1 | Pending: 3 | Duration: <t>",
    ]);
  }, 60_000);
});
