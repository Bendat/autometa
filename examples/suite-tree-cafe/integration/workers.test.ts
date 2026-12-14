/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the process it starts */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, describe, expect, it } from "vitest";

/**
 * The café on one worker and on three (D-144): the same scenarios, the same results and the same terminal order. The
 * standalone runtime is the CLI's own, so this drives the built `autometa` binary the way `features:standalone` does.
 * The preflight is skipped: it runs in the main process before any worker, the same for both counts, and what is compared
 * here is the run. Build it first: `pnpm --filter @autometa/autometa --filter @autometa/cli build`.
 */

const here = dirname(fileURLToPath(import.meta.url));
const project = join(here, "..");
const cli = join(project, "node_modules", "@autometa", "autometa", "dist", "bin.cjs");
const cacheDirs: string[] = [];

interface Run {
  readonly exitCode: number;
  /** The terminal report with what varies from run to run (durations, the worker count) taken out. */
  readonly lines: string[];
  readonly summary: string;
}

const run = (workers: number): Run => {
  const cacheDir = mkdtempSync(join(tmpdir(), "autometa-cafe-workers-"));
  cacheDirs.push(cacheDir);
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(VITEST|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS)/u.test(key)) env[key] = value;
  }
  env.AUTOMETA_CACHE_DIR = cacheDir;
  env.FORCE_COLOR = "0";
  const result = spawnSync(process.execPath, [cli, "run", "--standalone", "--no-preflight", "--workers", String(workers)], {
    cwd: project,
    env,
    encoding: "utf8",
  });
  const lines = stripVTControlCharacters(`${result.stdout}${result.stderr}`).split("\n");
  const summary = lines.find((line) => line.startsWith("Environment:")) ?? "";
  const normalised = lines
    .filter((line) => line !== summary)
    .map((line) => line.replace(/ \(\d+(?:\.\d+)? (?:ms|s)\)/gu, ""));
  return { exitCode: result.status ?? -1, lines: normalised, summary };
};

const totals = (summary: string): string => summary.replace(/ \| Duration: [^|]+?(?= \| |$)/u, "").replace(/ \| Workers: \d+$/u, "");

afterAll(() => {
  for (const dir of cacheDirs) rmSync(dir, { recursive: true, force: true });
});

describe("the café with one worker and with three", () => {
  const serial = run(1);
  const parallel = run(3);

  it("passes on both", () => {
    expect(serial.exitCode).toBe(0);
    expect(parallel.exitCode).toBe(0);
  });

  it("reports the same results: the same totals on the summary line, which names the workers only when more than one ran", () => {
    expect(serial.summary).not.toContain("Workers:");
    expect(parallel.summary).toMatch(/ \| Workers: 3$/u);
    expect(totals(parallel.summary)).toBe(totals(serial.summary));
  });

  it("prints the same report in the same order, whichever worker finishes first", () => {
    expect(parallel.lines).toEqual(serial.lines);
    expect(serial.lines.filter((line) => line.startsWith("Feature:")).length).toBeGreaterThan(3);
  });
});
