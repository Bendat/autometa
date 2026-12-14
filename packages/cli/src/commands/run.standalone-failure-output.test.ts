import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-standalone-failure-output");

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  "PROBE_NEEDED_URL",
];

/**
 * What the standalone report prints under the step that failed, line by line: the error's whole message in
 * one block (never split around a step row), and a code frame that is the user's own file or none at all
 * (never a file of Autometa's). The project is written to a scratch folder and run in this process, the way
 * `run.standalone-golden.test.ts` does; unlike that test, the stack frames and code excerpts are kept here,
 * because they are what is being checked.
 */
describe("the standalone report's failure output", () => {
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

  const scaffold = (suite: string, feature: string): void => {
    const files: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
});
`,
      "src/suite.ts": suite,
      "src/features/probe.feature": feature,
    };
    for (const [rel, content] of Object.entries(files)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  /** Everything printed, one entry per line, without the timings. */
  const lines = (): string[] =>
    printed
      .flatMap((entry) => entry.split("\n"))
      .map((line) => line.replace(/ \(\d+(\.\d+)? (ms|s)\)/gu, " (<t>)").trimEnd());

  /** The `file:line:column` heading lines: one per code frame the report printed. */
  const codeFrameHeaders = (): string[] => lines().filter((line) => /^\s+\S+:\d+:\d+$/u.test(line));

  /** The file a heading names, without its line and column. */
  const frameFile = (header: string): string => header.trim().replace(/:\d+:\d+$/u, "").replace(/\\/gu, "/");

  /** Whether a code frame header names the project's own step file rather than a file of Autometa's. */
  const isUserFrame = (header: string): boolean => frameFile(header).endsWith("src/suite.ts");

  it("keeps the user's own step file as the code frame of a failed ensure", async () => {
    scaffold(
      `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
root.Given("the stock is {int}", (count: number, { ensure }) => {
  ensure(count).toBe(99);
});
`,
      `Feature: Stock
  Scenario: count
    Given the stock is 5
`
    );

    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect(summary.failed).toBe(1);
    const headers = codeFrameHeaders();
    expect(headers).toHaveLength(1);
    expect(isUserFrame(headers[0] ?? "")).toBe(true);
    expect(headers[0]?.trim()).toMatch(/^src\/suite\.ts:5:/u);
    expect(lines().join("\n")).toContain("ensure(count).toBe(99);");
  }, 60_000);

  it("shows no Autometa file as the code frame of an undefined step", async () => {
    scaffold(
      `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
root.Given("a step that passes", () => undefined);
`,
      `Feature: Nothing
  Scenario: undefined
    Given a step nobody wrote
`
    );

    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect(summary.failed).toBe(1);
    expect(lines().join("\n")).toContain("AM2101");
    expect(codeFrameHeaders()).toEqual([]);
  }, 60_000);

  it("shows no Autometa file as the code frame of a missing required env key, and keeps its message in one block", async () => {
    scaffold(
      `import { defineEnv, defineSuite, e } from "@autometa/autometa";

export const root = defineSuite({ env: defineEnv({ PROBE_NEEDED_URL: e.string() }) });
root.Given("a needy step", () => undefined);
`,
      `Feature: Needy
  Scenario: missing required env key
    Given a needy step
`
    );

    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect(summary.failed).toBe(1);
    // Either no code frame, or the project's own step file: never a file of Autometa's.
    for (const header of codeFrameHeaders()) {
      expect(isUserFrame(header)).toBe(true);
    }
    const all = lines();
    const headline = all.findIndex((line) => line.includes("AM2524"));
    const detail = all.findIndex((line) => line.includes("missing: PROBE_NEEDED_URL"));
    const stepRow = all.findIndex((line) => /✗ Given a needy step/u.test(line));
    expect(headline).toBeGreaterThanOrEqual(0);
    // The error is under the step that failed, and its whole message is one block: no row of the report cuts it in two.
    expect(stepRow).toBeGreaterThanOrEqual(0);
    expect(headline).toBeGreaterThan(stepRow);
    expect(detail).toBe(headline + 1);
    // Under CI the message also carries a `note:` line (local override files are skipped): it is part of the message.
    const afterDetail = all.slice(detail + 1);
    const end = afterDetail.findIndex((line) => line.trim() === "" || /^\s*Environment:/u.test(line));
    expect(afterDetail.slice(0, end < 0 ? afterDetail.length : end).every((line) => line.includes("note:"))).toBe(true);
  }, 60_000);

  it("prints the whole message of an error in one block, under the step that failed", async () => {
    scaffold(
      `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
root.Given("a step that passes", () => undefined);
root.Given("a step that explains itself at length", () => {
  throw new Error("first line of the message\\nsecond line of the message\\nthird line of the message");
});
`,
      `Feature: Long
  Scenario: long message
    Given a step that passes
    And a step that explains itself at length
`
    );

    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect(summary.failed).toBe(1);
    const all = lines();
    const first = all.findIndex((line) => line.includes("first line of the message"));
    expect(first).toBeGreaterThanOrEqual(0);
    expect(all.slice(first, first + 3).map((line) => line.trim())).toEqual([
      "Error: first line of the message",
      "second line of the message",
      "third line of the message",
    ]);
    // The step that passed is above the one that failed, which names the error's block.
    const passed = all.findIndex((line) => /✓ Given a step that passes/u.test(line));
    const failed = all.findIndex((line) => /✗ And a step that explains itself at length/u.test(line));
    expect(passed).toBeGreaterThanOrEqual(0);
    expect(failed).toBe(passed + 1);
    expect(first).toBe(failed + 1);
  }, 60_000);

  it("prints a step's log entry, then its error and code frame, under that step, and a scenario that passed in one line", async () => {
    scaffold(
      `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
root.Given("the customer is Maya", () => undefined);
root.Then("the order was accepted", ({ log, ensure }: { log: (message: string) => void; ensure: (value: unknown) => { toBe(value: unknown): void } }) => {
  log("placed order 201");
  ensure(201).toBe(200);
});
`,
      `Feature: Orders
  Scenario: Fails under its step
    Given the customer is Maya
    Then the order was accepted
    And the customer is Maya

  Scenario: Passes
    Given the customer is Maya
`
    );

    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect([summary.passed, summary.failed]).toEqual([1, 1]);
    const all = lines();
    const failedRow = all.findIndex((line) => line.includes("✗ Then the order was accepted"));
    expect(all.slice(0, failedRow + 1)).toEqual([
      "Feature: Orders",
      "  ✗ Scenario: Fails under its step (<t>)",
      "    ✓ Given the customer is Maya",
      "    ✗ Then the order was accepted  src/features/probe.feature:4",
    ]);
    // The entry first, a blank line, then the error's whole message, a blank line and the code frame.
    expect(all[failedRow + 1]).toBe("        placed order 201");
    expect(all[failedRow + 2]).toBe("");
    expect(all[failedRow + 3]).toMatch(/^\s+EnsureError: ensure\(received\)\.toBe\(expected\)$/u);
    expect(all.join("\n")).toContain("> 7 |   ensure(201).toBe(200);");
    // The steps after the failure did not run, and the scenario that passed is one line.
    expect(all.filter((line) => line.includes("○ And the customer is Maya"))).toHaveLength(1);
    expect(all.at(-2)).toBe("  ✓ Scenario: Passes (<t>)");
  }, 60_000);
});
