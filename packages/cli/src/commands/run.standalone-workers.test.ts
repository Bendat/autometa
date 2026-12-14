/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the processes it starts */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

// How a killed worker is described. A POSIX process killed with SIGKILL ends with that signal; on Windows
// `process.kill(pid, "SIGKILL")` terminates the process with an exit code (Node gives no signal there), so the pool says
// "exit code 1". The accounting is the same on both: only the words for what ended the worker differ.
const KILLED = process.platform === "win32" ? "exit code \\d+" : "signal SIGKILL";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-standalone-workers");

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  "AUTOMETA_WORKERS",
  "WORKERS_TRACE",
  "WORKERS_RELEASE",
  "WORKERS_HANG",
  "WORKERS_FAILING_HOOKS",
];

/**
 * `autometa run --standalone --workers n` (D-144 to D-150), driven in this process: it forks the built worker entry
 * (`dist/worker.cjs`), so `@autometa/cli` has to be built first. The project is written to a scratch folder, as the
 * golden and reporting specs do.
 */
describe("the standalone runtime with workers", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;
  let printed: string[] = [];
  let warned: string[] = [];

  beforeAll(() => {
    expect(existsSync(join(packageDir, "dist", "worker.cjs")), "build @autometa/cli first: dist/worker.cjs is the worker entry").toBe(true);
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
    process.env.WORKERS_TRACE = join(dir, "trace.txt");
    printed = [];
    warned = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      printed.push(stripVTControlCharacters(args.map(String).join(" ")));
    });
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      warned.push(stripVTControlCharacters(args.map(String).join(" ")));
    });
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

  const scaffold = (files: Record<string, string>, config = `{ runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } }`): void => {
    const all: Record<string, string> = {
      "package.json": `{ "name": "workers-project", "private": true, "type": "module" }\n`,
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({ default: ${config} });
`,
      "src/suite.ts": `import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { defineSuite } from "@autometa/autometa";

const note = (line: string): void => appendFileSync(process.env.WORKERS_TRACE as string, line + "\\n");

export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      // One for each worker process: it is built the first time a scenario of the process reads it.
      till: fixture(({ cleanup }) => {
        note("till:" + process.pid);
        cleanup.add("close the till", () => note("till-down:" + process.pid));
        return { opened: process.pid };
      }, { scope: "worker" }),
    };
  },
});
const { Given, AfterAll } = root;

Given("a step that passes", () => undefined);
Given("a step that reads the till", ({ app }: { app: { till: { opened: number } } }) => {
  note("read:" + app.till.opened);
});
Given("a step that fails", () => {
  throw new Error("the apples ran out");
});
Given("a step that kills its process", () => {
  process.kill(process.pid, "SIGKILL");
});
Given("a step that prints a line", () => {
  process.stdout.write("listening on 4010\\n");
});
Given("a step that prints a split character", async () => {
  // "caf" and the first byte of "é" (two bytes), a pause, the second byte and the end of the line: two chunks on the pipe.
  const bytes = Buffer.from("café listening\\n", "utf8");
  process.stdout.write(bytes.subarray(0, 4));
  await new Promise((resolve) => setTimeout(resolve, 200));
  process.stdout.write(bytes.subarray(4));
});
Given("a step that waits for release", async () => {
  note("waiting:" + process.pid);
  for (let waited = 0; waited < 300 && !existsSync(process.env.WORKERS_RELEASE as string); waited += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
});
Given("a step that waits for the other worker", async () => {
  // Each of the first two files holds its worker until both workers have a scenario running, so that each worker is
  // handed one of them: the queue's order is what decides which, and a worker that is handed no file runs nothing.
  const busy = (process.env.WORKERS_TRACE as string) + ".busy";
  appendFileSync(busy, process.pid + "\\n");
  const seen = (): number => new Set(readFileSync(busy, "utf8").split("\\n").filter(Boolean)).size;
  for (let waited = 0; waited < 600 && seen() < 2; waited += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
});
if (process.env.WORKERS_FAILING_HOOKS === "1") {
  root.AfterFeature({ name: "count the till" }, () => {
    throw new Error("the till is short");
  });
  AfterAll({ name: "lock the door" }, () => {
    throw new Error("the door is stuck");
  });
}
AfterAll({ name: "hold a handle open" }, () => {
  if (process.env.WORKERS_HANG === "1") {
    setInterval(() => undefined, 1000);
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

  const feature = (name: string, scenarios: readonly (readonly [string, string])[]): string =>
    `Feature: ${name}\n\n${scenarios.map(([title, step]) => `  Scenario: ${title}\n    Given ${step}\n`).join("\n")}`;

  const files = (count: number): Record<string, string> =>
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [
        `src/features/f${index + 1}.feature`,
        feature(`File ${index + 1}`, [
          [`first of ${index + 1}`, "a step that reads the till"],
          [`second of ${index + 1}`, "a step that passes"],
        ]),
      ])
    );

  const output = (): string[] =>
    printed
      .flatMap((entry) => entry.split("\n"))
      .map((text) => text.replace(/ \(\d+(\.\d+)? (ms|s)\)/gu, " (<t>)").replace(/Duration: \d+(\.\d+)? (ms|s)/u, "Duration: <t>").trimEnd());

  const trace = (): string[] => (existsSync(join(dir, "trace.txt")) ? readFileSync(join(dir, "trace.txt"), "utf8").split("\n").filter(Boolean) : []);

  it("gives the results and the terminal order of a serial run, and says how many workers there were", async () => {
    scaffold(files(5));
    const serial = await runFeatures({ cwd: dir, mode: "standalone", workers: 1 });
    const serialOutput = output();
    printed = [];
    const parallel = await runFeatures({ cwd: dir, mode: "standalone", workers: 3 });

    expect([parallel.total, parallel.passed, parallel.failed]).toEqual([serial.total, serial.passed, serial.failed]);
    expect(parallel.scenarios.map((scenario) => scenario.fullName)).toEqual(serial.scenarios.map((scenario) => scenario.fullName));
    expect(output().slice(0, -1)).toEqual(serialOutput.slice(0, -1));
    expect(output().at(-1)).toMatch(/^Environment: default \| Total: 10 \| Passed: 10 \| Duration: <t> \| Workers: 3$/u);
    expect(serialOutput.at(-1)).not.toContain("Workers");
  }, 120_000);

  it("keeps the worker scope for each worker process: one till each, closed at the end, however many files a worker ran", async () => {
    scaffold(files(6));
    await runFeatures({ cwd: dir, mode: "standalone", workers: 2 });
    const built = trace().filter((line) => line.startsWith("till:"));
    const closed = trace().filter((line) => line.startsWith("till-down:"));
    expect(built.length).toBeGreaterThanOrEqual(1);
    expect(built.length).toBeLessThanOrEqual(2);
    expect(new Set(built).size).toBe(built.length);
    expect(closed.map((line) => line.replace("till-down:", "")).sort()).toEqual(built.map((line) => line.replace("till:", "")).sort());
    // The command's own process built none: it runs no scenario.
    expect(built).not.toContain(`till:${process.pid}`);
  }, 120_000);

  it("runs in this process with one worker, and the till is this process's", async () => {
    scaffold(files(2));
    await runFeatures({ cwd: dir, mode: "standalone", workers: 1 });
    expect(trace().filter((line) => line.startsWith("till:"))).toEqual([`till:${process.pid}`]);
  }, 60_000);

  it("never starts more workers than there are feature files, and keeps one file in this process", async () => {
    scaffold(files(1));
    const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 4 });
    expect(summary.success).toBe(true);
    expect(output().at(-1)).not.toContain("Workers");
    expect(trace().filter((line) => line.startsWith("till:"))).toEqual([`till:${process.pid}`]);
  }, 60_000);

  it("reads test.workers from the config, and lets the flag and the variable override it", async () => {
    scaffold(files(4), `{ runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] }, test: { workers: 2 } }`);
    await runFeatures({ cwd: dir, mode: "standalone" });
    expect(output().at(-1)).toContain("| Workers: 2");

    printed = [];
    process.env.AUTOMETA_WORKERS = "3";
    await runFeatures({ cwd: dir, mode: "standalone" });
    expect(output().at(-1)).toContain("| Workers: 3");

    printed = [];
    await runFeatures({ cwd: dir, mode: "standalone", workers: 1 });
    expect(output().at(-1)).not.toContain("Workers");
  }, 120_000);

  it("refuses an AUTOMETA_WORKERS that is not a number of workers with AM1024, before anything runs", async () => {
    scaffold(files(2));
    process.env.AUTOMETA_WORKERS = "lots";
    await expect(runFeatures({ cwd: dir, mode: "standalone" })).rejects.toMatchObject({ code: "AM1024", exitCode: 2 });
    expect(trace()).toEqual([]);
  }, 60_000);

  it("stops with a usage error when --format messages is asked for with more than one worker", async () => {
    scaffold(files(2));
    await expect(runFeatures({ cwd: dir, mode: "standalone", workers: 2, formats: ["messages"] })).rejects.toThrow(
      /--format messages cannot be written with more than one worker yet/u
    );
    expect(trace()).toEqual([]);
  }, 60_000);

  it("prefixes what a worker writes to its own output with its number, and passes it through at once", async () => {
    scaffold({
      "src/features/a.feature": feature("A", [["prints", "a step that prints a line"]]),
      "src/features/b.feature": feature("B", [["prints too", "a step that prints a line"]]),
    });
    await runFeatures({ cwd: dir, mode: "standalone", workers: 2, write: (line) => printed.push(stripVTControlCharacters(line)) });
    // The step's console output is the view's; a write to the stream is the worker's.
    expect(output().filter((line) => /^\[\d\] listening on 4010$/u.test(line)).length).toBe(2);
  }, 60_000);

  it("keeps a character that a worker wrote in two chunks whole", async () => {
    scaffold({
      "src/features/a.feature": feature("A", [["splits", "a step that prints a split character"]]),
      "src/features/b.feature": feature("B", [["splits too", "a step that prints a split character"]]),
    });
    await runFeatures({ cwd: dir, mode: "standalone", workers: 2, write: (line) => printed.push(stripVTControlCharacters(line)) });
    const lines = output().filter((line) => line.includes("listening"));
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).toMatch(/^\[\d\] café listening$/u);
    }
  }, 60_000);

  it("costs a dead worker its file only: the scenario in flight fails with AM3501, the rest of the file is skipped, a new worker goes on", async () => {
    scaffold({
      "src/features/a.feature": feature("Before", [["fine", "a step that passes"]]),
      "src/features/b.feature": feature("Crash", [
        ["finishes first", "a step that passes"],
        ["dies", "a step that kills its process"],
        ["never starts", "a step that passes"],
      ]),
      "src/features/c.feature": feature("After one", [["still runs", "a step that passes"]]),
      "src/features/d.feature": feature("After two", [["also runs", "a step that passes"]]),
    });
    const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 2 });

    expect(summary.success).toBe(false);
    expect([summary.total, summary.passed, summary.failed, summary.skipped]).toEqual([6, 4, 1, 1]);
    const dead = summary.scenarios.find((scenario) => scenario.name === "dies");
    expect(dead?.status).toBe("failed");
    expect(dead?.error).toMatchObject({ code: "AM3501" });
    expect(dead?.error?.message).toMatch(new RegExp(`Worker \\d ended while this scenario was running \\(${KILLED}\\)`, "u"));
    expect(dead?.error?.message).toContain("Run with --workers 1 to see it in one process.");
    expect(summary.scenarios.find((scenario) => scenario.name === "never starts")).toMatchObject({ status: "skipped", reason: "worker-ended" });
    expect(summary.workerFailures).toHaveLength(1);
    expect(summary.workerFailures?.[0]).toMatchObject({ file: "src/features/b.feature", ended: expect.stringMatching(new RegExp(`^${KILLED}$`, "u")) });

    const lines = output();
    // The scenarios the dead worker never reported are drawn under the feature's own heading, which is written once.
    expect(lines.filter((line) => line === "Feature: Crash")).toHaveLength(1);
    expect(lines.findIndex((line) => line === "Feature: After one")).toBeGreaterThan(lines.findIndex((line) => line === "Feature: Crash"));
    expect(lines.some((line) => line.includes("AM3501: Worker"))).toBe(true);
    expect(lines.some((line) => /skipped: worker-ended|worker-ended/u.test(line))).toBe(true);
    expect(lines.at(-1)).toMatch(new RegExp(`AM3501: worker \\d ended \\(${KILLED}\\) while it had src/features/b\\.feature`, "u"));
  }, 120_000);

  it("names the call sites of After hooks that failed on a worker from the project root, with forward slashes", async () => {
    // Both files wait until both workers are busy, so each worker has a file and its hooks run however long a worker takes to start.
    scaffold({
      "src/features/f1.feature": feature("File 1", [["waits in the first", "a step that waits for the other worker"]]),
      "src/features/f2.feature": feature("File 2", [["waits in the second", "a step that waits for the other worker"]]),
    });
    process.env.WORKERS_FAILING_HOOKS = "1";
    const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 2, write: (line) => printed.push(stripVTControlCharacters(line)) });

    expect(summary.success).toBe(false);
    const failures = summary.hookFailures ?? [];
    // What matters is where each is said to be, and that both kinds of hook are there.
    const kinds = new Set(failures.map((failure) => failure.kind));
    expect(kinds.has("AfterAll")).toBe(true);
    expect(kinds.has("AfterFeature")).toBe(true);
    for (const failure of failures) {
      expect(failure.source, `${failure.kind} ${failure.name}`).toMatch(/^src\/suite\.ts:\d+$/u);
    }
    const shown = output().filter((line) => line.includes("the till is short") || line.includes("the door is stuck"));
    expect(shown.length).toBeGreaterThan(0);
    expect(output().some((line) => line.includes(dir.replace(/\\/gu, "/")) || line.includes(dir))).toBe(false);
    expect(output().filter((line) => line.includes("src/suite.ts:")).length).toBeGreaterThanOrEqual(failures.length);
  }, 120_000);

  it("kills a worker that does not exit after its teardown, with one warning (AM3502) for each worker, and does not fail the run", async () => {
    // The AfterAll that holds the handle is the worker's own: only a worker that was handed a feature file registered it.
    // Both files wait until both workers are busy, so that each worker has one, however long a worker takes to start.
    scaffold({
      "src/features/f1.feature": feature("File 1", [["waits in the first", "a step that waits for the other worker"]]),
      "src/features/f2.feature": feature("File 2", [["waits in the second", "a step that waits for the other worker"]]),
    });
    process.env.WORKERS_HANG = "1";
    try {
      const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 2 });
      expect(summary.success).toBe(true);
    } finally {
      delete process.env.WORKERS_HANG;
    }
    expect(warned.filter((line) => line.includes("AM3502"))).toHaveLength(2);
    expect(warned.find((line) => line.includes("AM3502"))).toMatch(/Worker \d did not exit 2 seconds after its teardown/u);
  }, 120_000);

  it("fails a feature that a run-scoped fixture reaches with AM2534, and says to run with --workers 1", async () => {
    scaffold({
      "src/suite.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({
  fixtures({ fixture }) {
    return { licence: fixture(() => "licence", { scope: "run" }) };
  },
});
root.Given("the licence is read", ({ app }: { app: { licence: string } }) => void app.licence);
`,
      "src/features/a.feature": feature("A", [["reads", "the licence is read"]]),
      "src/features/b.feature": feature("B", [["reads too", "the licence is read"]]),
    });
    const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 2 });
    expect(summary.success).toBe(false);
    expect(summary.failed).toBe(2);
    const text = output().join("\n");
    expect(text).toContain("AM2534");
    expect(text).toContain("the standalone runtime with workers");
    expect(text).toContain("run with --workers 1");
    // With one worker the run is the one process, as it was.
    printed = [];
    const serial = await runFeatures({ cwd: dir, mode: "standalone", workers: 1 });
    expect(serial.success).toBe(true);
  }, 120_000);

  describe("a run that stays in one process is the whole run, whatever worker count was asked for", () => {
    const runScopes = (): void =>
      scaffold({
        "src/suite.ts": `import { appendFileSync } from "node:fs";
import { defineSuite } from "@autometa/autometa";

const note = (line: string): void => appendFileSync(process.env.WORKERS_TRACE as string, line + "\\n");

export const root = defineSuite({
  fixtures({ fixture }) {
    return { licence: fixture(() => "licence", { scope: "run" }) };
  },
});
root.BeforeRun(() => note("before-run"));
root.AfterRun(() => note("after-run"));
root.Given("the licence is read", ({ app }: { app: { licence: string } }) => void app.licence);
`,
        "src/features/a.feature": feature("A", [["reads", "the licence is read"]]),
        "src/features/b.feature": feature("B", [["reads too", "the licence is read"]]),
      });

    it("stays refused with two files, which do run on workers", async () => {
      runScopes();
      const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 3 });
      expect(summary.success).toBe(false);
      expect(output().join("\n")).toContain("AM2534");
      expect(trace()).toEqual([]);
    }, 120_000);

    it("loads them in a dry run, which runs nothing and so forks nothing", async () => {
      runScopes();
      const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 3, dryRun: true });
      expect(output().join("\n")).not.toContain("AM2534");
      expect(summary.success).toBe(true);
      expect(summary.total).toBe(2);
    }, 120_000);

    it("runs them for one selected feature file, which is one process", async () => {
      runScopes();
      const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 3, patterns: ["src/features/a.feature"] });
      expect(output().join("\n")).not.toContain("AM2534");
      expect(summary.success).toBe(true);
      expect(summary.total).toBe(1);
      expect(trace()).toEqual(["before-run", "after-run"]);
    }, 120_000);
  });

  it("keeps a dry run in this process, whatever the worker count", async () => {
    scaffold(files(3));
    const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 3, dryRun: true });
    expect(summary.success).toBe(true);
    expect(output().at(-1)).not.toContain("Workers");
    expect(trace()).toEqual([]);
  }, 60_000);

  // The terminal sends Ctrl-C to every process of the foreground group. A process group needs a POSIX system.
  it.skipIf(process.platform === "win32")(
    "stops on Ctrl-C: nothing new starts, the scenarios in flight finish, the workers tear down, what ran is reported, and the exit code is 130",
    async () => {
      scaffold({
        "src/features/a.feature": feature("Slow one", [["waits", "a step that waits for release"], ["is never reached", "a step that passes"]]),
        "src/features/b.feature": feature("Slow two", [["also waits", "a step that waits for release"]]),
        "src/features/c.feature": feature("Never started", [["is queued", "a step that reads the till"]]),
      });
      const release = join(dir, "release");
      const child = spawn(process.execPath, [join(packageDir, "dist", "bin.cjs"), "run", "--standalone", "--workers", "2"], {
        cwd: dir,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, WORKERS_RELEASE: release, WORKERS_TRACE: join(dir, "trace.txt"), AUTOMETA_CACHE_DIR: join(dir, ".cache") },
      });
      let text = "";
      child.stdout?.on("data", (chunk: Buffer) => (text += chunk.toString()));
      child.stderr?.on("data", (chunk: Buffer) => (text += chunk.toString()));
      const exited = new Promise<number | null>((resolveExit) => child.on("close", (code) => resolveExit(code)));
      for (let waited = 0; waited < 300 && trace().filter((line) => line.startsWith("waiting:")).length < 2; waited += 1) {
        await sleep(100);
      }
      expect(trace().filter((line) => line.startsWith("waiting:"))).toHaveLength(2);

      process.kill(-(child.pid as number), "SIGINT");
      // The scenarios in flight are not cut short: they finish when they are let go.
      await sleep(500);
      writeFileSync(release, "go");
      const code = await exited;

      const lines = text.split("\n").map((line) => stripVTControlCharacters(line));
      expect(code).toBe(130);
      expect(lines.some((line) => line.startsWith("Environment: default | Total: 2 | Passed: 2"))).toBe(true);
      expect(lines.some((line) => line.startsWith("Interrupted:"))).toBe(true);
      expect(lines).not.toContain("Feature: Never started");
      expect(lines.join("\n")).not.toContain("is never reached");
      // Each worker ran its teardown: the till was never read, so nothing was built to close, and nothing was killed.
      expect(lines.join("\n")).not.toContain("AM3501");
      expect(lines.join("\n")).not.toContain("AM3502");
    },
    120_000
  );
});
