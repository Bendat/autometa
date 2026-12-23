/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the process it starts */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * What a standalone run does with a promise nobody awaited that rejects, and with an error thrown in a callback: each is a
 * failure of the run (AM5003), reported in the run's own words, with no stack Node printed itself. The fixture is in
 * ./late-rejections; LATE picks what goes wrong. The same file checks that a `BeforeRun` or `BeforeAll` hook that
 * throws is named.
 */

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "late-rejections");
const cli = join(here, "..", "node_modules", "@autometa", "autometa", "dist", "bin.cjs");

let reports = "";
beforeAll(() => {
  reports = mkdtempSync(join(tmpdir(), "autometa-late-"));
});
afterAll(() => {
  rmSync(reports, { recursive: true, force: true });
});

interface Run {
  readonly exitCode: number;
  readonly output: string;
  readonly finished: { readonly success: boolean; readonly message?: string } | undefined;
  readonly messages: string;
}

let counter = 0;
const run = (workers: number, variables: Record<string, string>): Run => {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(VITEST|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS)/u.test(key)) env[key] = value;
  }
  Object.assign(env, variables, { FORCE_COLOR: "0", NO_COLOR: "1" });
  const file = join(reports, `run-${++counter}.ndjson`);
  const result = spawnSync(
    process.execPath,
    [cli, "run", "--standalone", "--no-preflight", "--workers", String(workers), "--format", `messages:${file}`],
    { cwd: fixture, env, encoding: "utf8", timeout: 60_000 }
  );
  let messages = "";
  try {
    messages = readFileSync(file, "utf8");
  } catch {
    // A run that never finished may have written nothing.
  }
  const finished = messages
    .split("\n")
    .filter((line) => line.startsWith('{"testRunFinished"'))
    .map((line) => (JSON.parse(line) as { testRunFinished: Run["finished"] }).testRunFinished)[0];
  return { exitCode: result.status ?? -1, output: stripVTControlCharacters(`${result.stdout}${result.stderr}`), finished, messages };
};

// A frame of a stack Node printed itself: the report words its own.
const RAW_FRAME = /^\s+at /m;
const DURING_ORDERS = 'surfaced during "Orders › an order is taken"';

describe.each([1, 2])("late failures on the standalone runtime, --workers %i", (workers) => {
  it.each([
    ["rejection", "A promise rejected and nothing handled it: Error: the receipt was lost"],
    ["timer", "A promise rejected and nothing handled it: Error: the receipt was lost"],
    ["throw", "An error was thrown and nothing caught it: Error: the till was dropped"],
  ])("fails the run for a late %s, and says which scenario was running", (late, what) => {
    const { exitCode, output, finished } = run(workers, { LATE: late });

    expect(output).toContain(`AM5003: ${what}`);
    expect(output).toContain("suite.ts:");
    expect(output).toContain(DURING_ORDERS);
    // The scenarios keep their results; the summary line says the run has an error besides.
    expect(output).toMatch(/Total: 2 \| Passed: 2 \|.*\| Errors: 1/u);
    expect(output).not.toMatch(RAW_FRAME);
    expect(finished?.success).toBe(false);
    expect(finished?.message).toContain("AM5003");
    expect(exitCode).toBe(1);
  });

  it("fails the run for a rejection with a value that is not an Error", () => {
    const { exitCode, output } = run(workers, { LATE: "value" });

    expect(output).toContain("AM5003: A promise rejected and nothing handled it: a bare string");
    expect(exitCode).toBe(1);
  });

  it.each(["BeforeRun", "AfterAll"])("fails the run for a rejection a %s hook left behind", (hook) => {
    const { exitCode, output, finished } = run(workers, { LATE: hook });

    expect(output).toContain(`AM5003: A promise rejected and nothing handled it: Error: the receipt was lost in ${hook}`);
    expect(output).toContain("Passed: 2");
    expect(output).not.toMatch(RAW_FRAME);
    expect(finished?.success).toBe(false);
    expect(exitCode).toBe(1);
  });

  it("fails the run for a rejection a file made as it loaded", () => {
    const { exitCode, output } = run(workers, { LATE: "module" });

    expect(output).toContain("AM5003: A promise rejected and nothing handled it: Error: the till was never counted");
    expect(output).not.toMatch(RAW_FRAME);
    expect(exitCode).toBe(1);
  });

  it("still reports, and exits 1, when the rejection comes after the summary", () => {
    const { exitCode, output } = run(workers, { LATE: "after-summary" });

    expect(output).toContain("AM5003: A promise rejected and nothing handled it: Error: the receipt was lost");
    expect(output).not.toMatch(RAW_FRAME);
    expect(exitCode).toBe(1);
  });

  it("does not end as a success when the error leaves a step waiting for ever", () => {
    const { exitCode, output } = run(workers, { LATE: "hang" });

    expect(output).toContain("AM5003: An error was thrown and nothing caught it: Error: the till was dropped");
    expect(output).not.toMatch(RAW_FRAME);
    expect(exitCode).toBe(1);
  });

  it("reports a BeforeRun hook that throws once, under its name, and each scenario it reaches says which hook it was", () => {
    for (const [name, label] of [
      ["open the till", 'BeforeRun "open the till" of "root"'],
      ["", 'BeforeRun of "root"'],
    ] as const) {
      const { output, messages, exitCode } = run(workers, { BROKEN_HOOK: "BeforeRun", HOOK_NAME: name });

      expect(output).toContain(`✗ ${label}\n  Error: the till would not open`);
      expect(output.match(/Error: the till would not open/gu)).toHaveLength(1);
      const line = `Error: ${label} failed, so this scenario did not run. Its error is reported once, under that hook.`;
      expect(output.split(line)).toHaveLength(3);
      // The stream keeps the error itself.
      expect(messages).toContain("the till would not open");
      expect(exitCode).toBe(1);
    }
  });

  it("names a BeforeAll hook that throws", () => {
    const named = run(workers, { BROKEN_HOOK: "BeforeAll", HOOK_NAME: "open the till" });

    expect(named.output).toContain("✗ BeforeAll: open the till  suite.ts:");
    expect(named.messages).toContain('BeforeAll hook \\"open the till\\" (suite.ts:');
    expect(named.exitCode).toBe(1);

    const unnamed = run(workers, { BROKEN_HOOK: "BeforeAll" });

    expect(unnamed.output).toContain("✗ BeforeAll hook  suite.ts:");
    expect(unnamed.messages).toContain("BeforeAll hook (suite.ts:");
    expect(unnamed.exitCode).toBe(1);
  });

  it.each(["BeforeRun", "BeforeAll"])("names a %s hook that throws a string, and keeps what it said", (hook) => {
    const { output, exitCode } = run(workers, { BROKEN_HOOK: hook, HOOK_NAME: "open the till", HOOK_THROWS: "string" });

    expect(output).toContain("open the till");
    expect(output).toContain("the till is jammed");
    expect(output).not.toContain("Scenario execution failed");
    expect(exitCode).toBe(1);
  });

  it.each(["AfterAll", "AfterRun"])("names an %s hook that throws", (hook) => {
    const { exitCode, output, finished } = run(workers, { BROKEN_HOOK: hook, HOOK_NAME: "close the till" });

    expect(output).toContain(`✗ ${hook} "close the till" (suite.ts:`);
    expect(finished?.message).toContain(`${hook} "close the till"`);
    expect(exitCode).toBe(1);
  });
});

describe("a run with nothing late", () => {
  it.each([1, 2])("passes and says nothing about it, --workers %i", (workers) => {
    const { exitCode, output, finished } = run(workers, {});

    expect(output).not.toContain("AM5003");
    expect(output).not.toContain("Errors:");
    expect(finished?.success).toBe(true);
    expect(exitCode).toBe(0);
  });
});
