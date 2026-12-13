import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { materializeProject, type ConformanceProject } from "@autometa/project/testing";

import {
  cleanEnv,
  PACKAGE_JSON,
  playwrightBin,
  registerUrl,
  run,
  specStatus,
  workDir,
  type JsonResult,
  type JsonSuite,
} from "./differential-harness";

/**
 * D-111: what a suite keeps for a worker (a `worker` fixture, `BeforeAll`, `AfterAll`) is kept for the Playwright worker
 * process, for as long as Playwright keeps it, and ends with it: not with each feature, and not with each spec file.
 *
 * Every project here is the same: a root with a `worker` fixture that counts its builds, `BeforeAll` and `AfterAll`, and a
 * trace line for each, with the process id. A line reads `<what> pid=<process>`.
 */
describe("playwright worker scope (D-111)", () => {
  const workerProbe = (extra: Readonly<Record<string, string>> = {}): ConformanceProject => ({
    name: "extra/worker-scope",
    group: "behaviour",
    summary: "A worker fixture, BeforeAll and AfterAll over several features, each noting the process it ran in.",
    files: {
      "support/trace.ts": `import { appendFileSync } from "node:fs";
export const note = (what: string): void => {
  const file = process.env.AUTOMETA_KIT_TRACE;
  if (file) appendFileSync(file, \`\${what} pid=\${process.pid}\\n\`);
};
`,
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: { runner: "playwright", roots: { features: ["features"], steps: ["suite.ts"] } },
});
`,
      "suite.ts": `import { defineSuite } from "@autometa/suite-tree";
import { note } from "./support/trace";

let built = 0;
export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      pool: fixture(({ cleanup }) => {
        built += 1;
        note(\`worker-fixture-built#\${built}\`);
        cleanup.add("pool", () => note("worker-fixture-ended"));
        return { id: built };
      }, { scope: "worker" }),
    };
  },
});
export const { Given, BeforeAll, AfterAll, BeforeFeature, AfterFeature } = root;

BeforeAll(() => note("BeforeAll"));
AfterAll(() => {
  note("AfterAll");
  if (process.env.WORKER_PROBE_AFTERALL_THROWS) {
    throw new Error("AfterAll failed on purpose");
  }
});
BeforeFeature(({ feature }) => note(\`BeforeFeature \${feature.name}\`));
AfterFeature(({ feature }) => note(\`AfterFeature \${feature.name}\`));

Given("the pool is read in {word} by {word}", (feature: string, scenario: string, { app }) => {
  note(\`step \${feature}/\${scenario} pool=\${app.pool.id}\`);
  if (process.env.WORKER_PROBE_FAIL === \`\${feature}/\${scenario}\`) {
    throw new Error(\`step failed on purpose in \${feature}/\${scenario}\`);
  }
});
`,
      "features/one.feature": `Feature: one
  Scenario: reads the pool
    Given the pool is read in one by first
  Scenario: reads it again
    Given the pool is read in one by second
`,
      "features/two.feature": `Feature: two
  Scenario: reads the pool
    Given the pool is read in two by first
  Scenario: reads it again
    Given the pool is read in two by second
`,
      ...extra,
    },
    expect: { model: { features: {} }, scenarios: [], trace: [] },
  });

  interface WorkerRun {
    readonly code: number;
    readonly output: string;
    readonly scenarios: readonly { readonly title: string; readonly status: string }[];
    /** The trace lines, in order, as `{ what, pid }`. */
    readonly trace: readonly { readonly what: string; readonly pid: string }[];
    /** The distinct process ids of the trace, in the order they first appear. */
    readonly pids: readonly string[];
    /** What one process did, in order. */
    readonly of: (pid: string) => readonly string[];
  }

  /** One Playwright run of the probe, with `specs` (path to file text) and the `workers` and `fullyParallel` the config sets. */
  const driveWorkers = async (
    name: string,
    specs: Readonly<Record<string, string>>,
    options: { readonly workers: number; readonly env?: NodeJS.ProcessEnv; readonly project?: ConformanceProject }
  ): Promise<WorkerRun> => {
    const dir = join(workDir, "worker-scope", name);
    rmSync(dir, { recursive: true, force: true });
    const config = `import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./specs",
  testMatch: ${JSON.stringify(Object.keys(specs).map((path) => path.replace(/^specs\//u, "")))},
  workers: ${options.workers},
  retries: 0,
  reporter: [["list"], ["json"]],
});
`;
    materializeProject(options.project ?? workerProbe(), dir, { "package.json": PACKAGE_JSON, "playwright.config.mjs": config, ...specs });
    const traceFile = join(dir, "trace.txt");
    writeFileSync(traceFile, "");
    const resultFile = join(dir, "result.json");
    const outcome = await run([playwrightBin, "test", "--config", "playwright.config.mjs", "--output", join(dir, ".results")], dir, {
      ...cleanEnv(),
      AUTOMETA_KIT_TRACE: traceFile,
      AUTOMETA_CACHE_DIR: join(dir, ".cache"),
      NODE_OPTIONS: `--import ${registerUrl}`,
      PWTEST_CACHE_DIR: join(dir, ".pw-cache"),
      PLAYWRIGHT_JSON_OUTPUT_NAME: resultFile,
      ...options.env,
    });
    const scenarios: { title: string; status: string }[] = [];
    if (existsSync(resultFile)) {
      const visit = (suite: JsonSuite): void => {
        for (const spec of suite.specs ?? []) scenarios.push({ title: `${suite.title}/${spec.title}`, status: specStatus(spec) });
        for (const child of suite.suites ?? []) visit(child);
      };
      (JSON.parse(readFileSync(resultFile, "utf8")) as JsonResult).suites.forEach(visit);
    }
    const trace = readFileSync(traceFile, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [, what = line, pid = ""] = /^(.*) pid=(\d+)$/u.exec(line) ?? [];
        return { what, pid };
      });
    const pids = [...new Set(trace.map((entry) => entry.pid))];
    return {
      code: outcome.code,
      output: outcome.output,
      scenarios,
      trace,
      pids,
      of: (pid) => trace.filter((entry) => entry.pid === pid).map((entry) => entry.what),
    };
  };

  const entry = (...features: string[]): string => features.map((feature) => `import "../features/${feature}.feature";\n`).join("");
  const count = (lines: readonly string[], what: string | RegExp): number =>
    lines.filter((line) => (typeof what === "string" ? line === what : what.test(line))).length;
  const indexOf = (lines: readonly string[], what: string, from = 0): number => lines.indexOf(what, from);
  /** What a worker that ran both features should have done: built and began once, and ended once, after both `AfterFeature`s. */
  const expectOneWorkerLife = (lines: readonly string[]): void => {
    expect(count(lines, /^worker-fixture-built#/u)).toBe(1);
    expect(count(lines, "BeforeAll")).toBe(1);
    expect(count(lines, "AfterAll")).toBe(1);
    expect(count(lines, "worker-fixture-ended")).toBe(1);
    const lastAfterFeature = Math.max(indexOf(lines, "AfterFeature one"), indexOf(lines, "AfterFeature two"));
    expect(indexOf(lines, "AfterFeature one")).toBeGreaterThan(-1);
    expect(indexOf(lines, "AfterFeature two")).toBeGreaterThan(-1);
    expect(indexOf(lines, "AfterAll")).toBeGreaterThan(lastAfterFeature);
    expect(indexOf(lines, "worker-fixture-ended")).toBeGreaterThan(lastAfterFeature);
    // Both features read the one fixture.
    expect(lines.filter((line) => line.startsWith("step ")).every((line) => line.endsWith("pool=1"))).toBe(true);
  };
  const allPassed = (run: WorkerRun, expected: number): void => {
    expect(run.scenarios).toHaveLength(expected);
    expect(run.scenarios.every((scenario) => scenario.status === "passed")).toBe(true);
  };

  it("one spec file that imports two features, one worker: one fixture, one BeforeAll, one AfterAll, after both features", async () => {
    const outcome = await driveWorkers("one-spec", { "specs/all.spec.mjs": entry("one", "two") }, { workers: 1 });
    expect(outcome.code, outcome.output).toBe(0);
    allPassed(outcome, 4);
    expect(outcome.pids).toHaveLength(1);
    expectOneWorkerLife(outcome.of(outcome.pids[0] as string));
  }, 180_000);

  it("the features of one spec file are declared and run in the order it imports them (D-116)", async () => {
    // The slow group's node file awaits 300 ms at its top level, so its feature finishes loading last. Without the
    // load queue the fast feature is declared first whichever spec file imports them, and the slow-first file fails.
    const orderProbe = (): ConformanceProject => ({
      name: "extra/import-order",
      group: "behaviour",
      summary: "Two features in two groups under stepScoping scoped; the slow group's node file awaits before it registers.",
      files: {
        "support/trace.ts": `import { appendFileSync } from "node:fs";
export const note = (what: string): void => {
  const file = process.env.AUTOMETA_KIT_TRACE;
  if (file) appendFileSync(file, \`\${what} pid=\${process.pid}\\n\`);
};
`,
        "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: {
    runner: "playwright",
    roots: { features: ["groups"], steps: ["suite.ts", "groups/**/node.ts", "groups/**/*.steps.ts"] },
    modules: { stepScoping: "scoped", groups: { slow: { root: "groups/slow" }, fast: { root: "groups/fast" } } },
  },
});
`,
        "suite.ts": `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given } = root;
`,
        "groups/slow/node.ts": `import { root } from "../../suite";

// Loads slowly on purpose.
await new Promise((resolve) => setTimeout(resolve, 300));
export const slow = root.group("slow", {});
export const { Given } = slow;
`,
        "groups/slow/slow.steps.ts": `import { Given } from "./node";
import { note } from "../../support/trace";

Given("the slow group runs", () => note("slow"));
`,
        "groups/fast/node.ts": `import { root } from "../../suite";

export const fast = root.group("fast", {});
export const { Given } = fast;
`,
        "groups/fast/fast.steps.ts": `import { Given } from "./node";
import { note } from "../../support/trace";

Given("the fast group runs", () => note("fast"));
`,
        "groups/slow/slow.feature": `Feature: Slow
  Scenario: slow scenario
    Given the slow group runs
`,
        "groups/fast/fast.feature": `Feature: Fast
  Scenario: fast scenario
    Given the fast group runs
`,
      },
      expect: { model: { features: {} }, scenarios: [], trace: [] },
    });
    const importing = (...paths: string[]): string => paths.map((path) => `import "../${path}";\n`).join("");
    const slowFirst = await driveWorkers(
      "import-order-slow-first",
      { "specs/slow-first.spec.mjs": importing("groups/slow/slow.feature", "groups/fast/fast.feature") },
      { workers: 1, project: orderProbe() }
    );
    expect(slowFirst.code, slowFirst.output).toBe(0);
    expect(slowFirst.scenarios.map((scenario) => scenario.title)).toEqual(["Slow/slow scenario", "Fast/fast scenario"]);
    expect(slowFirst.trace.map((entry) => entry.what)).toEqual(["slow", "fast"]);

    const fastFirst = await driveWorkers(
      "import-order-fast-first",
      { "specs/fast-first.spec.mjs": importing("groups/fast/fast.feature", "groups/slow/slow.feature") },
      { workers: 1, project: orderProbe() }
    );
    expect(fastFirst.code, fastFirst.output).toBe(0);
    expect(fastFirst.scenarios.map((scenario) => scenario.title)).toEqual(["Fast/fast scenario", "Slow/slow scenario"]);
    expect(fastFirst.trace.map((entry) => entry.what)).toEqual(["fast", "slow"]);
  }, 180_000);

  it("two spec files, one worker: the same one fixture, BeforeAll and AfterAll, whatever the spec file", async () => {
    const outcome = await driveWorkers(
      "two-specs",
      { "specs/one.spec.mjs": entry("one"), "specs/two.spec.mjs": entry("two") },
      { workers: 1 }
    );
    expect(outcome.code, outcome.output).toBe(0);
    allPassed(outcome, 4);
    expect(outcome.pids).toHaveLength(1);
    expectOneWorkerLife(outcome.of(outcome.pids[0] as string));
  }, 180_000);

  it("two spec files, two workers: one of each in each process, each ended", async () => {
    const outcome = await driveWorkers(
      "two-workers",
      { "specs/one.spec.mjs": entry("one"), "specs/two.spec.mjs": entry("two") },
      { workers: 2 }
    );
    expect(outcome.code, outcome.output).toBe(0);
    allPassed(outcome, 4);
    expect(outcome.pids).toHaveLength(2);
    for (const pid of outcome.pids) {
      const lines = outcome.of(pid);
      expect(count(lines, /^worker-fixture-built#/u), `process ${pid}: ${lines.join(", ")}`).toBe(1);
      expect(count(lines, "BeforeAll")).toBe(1);
      expect(count(lines, "AfterAll")).toBe(1);
      expect(count(lines, "worker-fixture-ended")).toBe(1);
      expect(indexOf(lines, "AfterAll")).toBeGreaterThan(Math.max(...lines.map((line, at) => (line.startsWith("AfterFeature") ? at : -1))));
    }
  }, 180_000);

  it("a scenario that fails ends its worker, and Playwright builds a new one for what is left", async () => {
    const outcome = await driveWorkers(
      "failed-scenario",
      { "specs/all.spec.mjs": entry("one", "two") },
      { workers: 1, env: { WORKER_PROBE_FAIL: "one/first" } }
    );
    expect(outcome.code).toBe(1);
    expect(outcome.scenarios.filter((scenario) => scenario.status === "failed")).toHaveLength(1);
    expect(outcome.scenarios.filter((scenario) => scenario.status === "passed")).toHaveLength(3);
    // The process that ran the failed scenario ended its worker (its AfterAll and the fixture's cleanup ran), and the next
    // process built its own, which the rest of the scenarios share. Playwright does not promise which feature of the file
    // runs first, so the failed one may come after others in its worker: it is that worker's last scenario.
    expect(outcome.pids).toHaveLength(2);
    const stepsOf = (pid: string): string[] => outcome.of(pid).filter((line) => line.startsWith("step "));
    const failedStep = "step one/first pool=1";
    const failedWorker = outcome.pids.find((pid) => stepsOf(pid).includes(failedStep)) as string;
    const nextWorker = outcome.pids.find((pid) => pid !== failedWorker) as string;
    for (const pid of [failedWorker, nextWorker]) {
      const lines = outcome.of(pid);
      expect(count(lines, /^worker-fixture-built#/u), `process ${pid}: ${lines.join(", ")}`).toBe(1);
      expect(count(lines, "BeforeAll")).toBe(1);
      expect(count(lines, "AfterAll")).toBe(1);
      expect(count(lines, "worker-fixture-ended")).toBe(1);
      expect(indexOf(lines, "AfterAll")).toBeGreaterThan(indexOf(lines, "BeforeAll"));
    }
    expect(stepsOf(failedWorker).at(-1)).toBe(failedStep);
    expect(stepsOf(nextWorker)).not.toContain(failedStep);
    expect(stepsOf(failedWorker).length + stepsOf(nextWorker).length).toBe(4);
    // Each worker has its own pool: the one the failure ended is not reused.
    for (const line of [...stepsOf(failedWorker), ...stepsOf(nextWorker)]) {
      expect(line).toMatch(/ pool=1$/u);
    }
  }, 180_000);

  it("an AfterAll that throws is an error outside any test: exit code 1, its message in the output, every scenario passed", async () => {
    const outcome = await driveWorkers(
      "afterall-throws",
      { "specs/all.spec.mjs": entry("one", "two") },
      { workers: 1, env: { WORKER_PROBE_AFTERALL_THROWS: "1" } }
    );
    expect(outcome.code).toBe(1);
    expect(outcome.output).toContain("AfterAll failed on purpose");
    allPassed(outcome, 4);
  }, 180_000);

  it("a plain Playwright test beside a feature import: both run, each in its own worker", async () => {
    const outcome = await driveWorkers(
      "plain-test",
      {
        "specs/mixed.spec.mjs": `import { test } from "@playwright/test";
import { note } from "../support/trace.ts";
${entry("one")}
test("a plain test", () => {
  note("plain test");
});
`,
      },
      { workers: 1 }
    );
    expect(outcome.code, outcome.output).toBe(0);
    allPassed(outcome, 3);
    // MEASURED (Playwright 1.57): the runtime's tests carry the worker-scoped fixture that ends the stores, and Playwright
    // does not run tests whose worker fixtures differ in one worker. So the plain `test` of the same spec file runs in a
    // process of its own, one that builds nothing of the suite's, and the feature's worker is ended by its own last test.
    const plain = outcome.trace.find((entry) => entry.what === "plain test");
    expect(plain).toBeDefined();
    expect(outcome.pids).toHaveLength(2);
    expect(outcome.of(plain?.pid as string)).toEqual(["plain test"]);
    const featureWorker = outcome.pids.find((pid) => pid !== plain?.pid) as string;
    const lines = outcome.of(featureWorker);
    expect(count(lines, "BeforeAll")).toBe(1);
    expect(count(lines, "AfterAll")).toBe(1);
    expect(indexOf(lines, "AfterAll")).toBeGreaterThan(indexOf(lines, "AfterFeature one"));
  }, 180_000);
});
