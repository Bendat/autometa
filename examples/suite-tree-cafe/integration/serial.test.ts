/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the process it starts */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, describe, expect, it } from "vitest";

/**
 * Parallel files, then the serial files alone (D-146): three feature files run on three workers, and two files that must not
 * run beside another one, `closing.feature` (named by `test.serial`) and `counting.feature` (tagged `@serial`), run after all of
 * them have finished, one after another. The fixture in ./serial is a project of its own; each step notes when it begins and ends
 * and in which process. This drives the built `autometa` binary as `features:standalone` does. Build it first:
 * `pnpm --filter @autometa/autometa --filter @autometa/cli build`.
 */

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "serial");
const cli = join(here, "..", "node_modules", "@autometa", "autometa", "dist", "bin.cjs");
const cacheDirs: string[] = [];

interface Entry {
  readonly kind: "begin" | "finish";
  readonly file: string;
  readonly pid: string;
}

const run = (workers: number): { readonly exitCode: number; readonly summary: string; readonly trace: readonly Entry[] } => {
  const dir = mkdtempSync(join(tmpdir(), "autometa-cafe-serial-"));
  cacheDirs.push(dir);
  const trace = join(dir, "trace.txt");
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(VITEST|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS)/u.test(key)) env[key] = value;
  }
  env.AUTOMETA_CACHE_DIR = join(dir, "cache");
  env.CAFE_SERIAL_TRACE = trace;
  env.FORCE_COLOR = "0";
  const result = spawnSync(process.execPath, [cli, "run", "--standalone", "--no-preflight", "--workers", String(workers)], {
    cwd: fixture,
    env,
    encoding: "utf8",
  });
  const lines = stripVTControlCharacters(`${result.stdout}${result.stderr}`).split("\n");
  const entries = readFileSync(trace, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line): Entry => {
      const [kind, file, pid] = line.split(":");
      return { kind: kind as Entry["kind"], file: file as string, pid: pid as string };
    });
  return { exitCode: result.status ?? -1, summary: lines.find((line) => line.startsWith("Environment:")) ?? "", trace: entries };
};

afterAll(() => {
  for (const dir of cacheDirs) rmSync(dir, { recursive: true, force: true });
});

describe("the parallel files, then the serial files alone", () => {
  const { exitCode, summary, trace } = run(3);
  const at = (kind: Entry["kind"], file: string): number => trace.findIndex((entry) => entry.kind === kind && entry.file === file);
  const parallel = ["espresso", "latte", "cortado"];
  const serial = ["closing", "counting"];

  it("passes, with every file run once on three workers", () => {
    expect(exitCode).toBe(0);
    expect(summary).toMatch(/Total: 5 \| Passed: 5/u);
    expect(summary).toMatch(/ \| Workers: 3$/u);
    expect(trace).toHaveLength(10);
  });

  it("starts no serial file until every parallel file has finished", () => {
    const lastParallelFinish = Math.max(...parallel.map((file) => at("finish", file)));
    for (const file of serial) {
      expect(at("begin", file)).toBeGreaterThan(lastParallelFinish);
    }
  });

  it("runs the serial files one after another, in file order, with nothing between a file's beginning and its end", () => {
    const tail = trace.slice(-4).map((entry) => `${entry.kind}:${entry.file}`);
    expect(tail).toEqual(["begin:closing", "finish:closing", "begin:counting", "finish:counting"]);
  });

  it("runs the serial files in one process, which is not a process of its own for each file", () => {
    const pids = new Set(trace.filter((entry) => serial.includes(entry.file)).map((entry) => entry.pid));
    expect(pids.size).toBe(1);
  });
});
