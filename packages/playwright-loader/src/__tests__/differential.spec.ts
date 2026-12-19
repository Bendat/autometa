import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

import { loadProject, planProject, resolveLoadedProject, writeManifest } from "@autometa/project";
import {
  conformanceProjects,
  selectConformanceProjects,
  judgeRun,
  materializeProject,
  renderParityTable,
  type ConformanceProject,
  type HostRun,
  type ParityCell,
} from "@autometa/project/testing";

/**
 * The differential run. Every conformance project is driven through a real Playwright process three ways:
 *
 * - `no-manifest`: the bridge resolves the project in the worker from the config alone;
 * - `static-manifest`: the bridge reads a manifest written without step definitions;
 * - `definitions-manifest`: the bridge reads a manifest that lists every step, which the
 *   worker checks (AM1010) against what it registers.
 *
 * Each mode must meet the project's expectations, and the two manifest modes must report exactly what
 * `no-manifest` reports, scenario for scenario and trace entry for trace entry. The parity table is
 * printed so the pull request can quote it.
 *
 * The loader under test is the built one (`dist`), as Node loads it from `--import`; run
 * `pnpm --filter @autometa/playwright-loader build` after changing it.
 */

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, "..", "..");
const registerUrl = pathToFileURL(join(packageDir, "dist", "register.js")).href;
const workDir = join(packageDir, ".conformance", "playwright");
const playwrightBin = join(dirname(createRequire(import.meta.url).resolve("@playwright/test/package.json")), "cli.js");

const MODES = ["no-manifest", "static-manifest", "definitions-manifest"] as const;
type Mode = (typeof MODES)[number];

/** Every conformance project, or the platform subset when AUTOMETA_CONFORMANCE=platform (see the project package's testing kit). */
const selectedProjects = selectConformanceProjects();

const PACKAGE_JSON = `{ "name": "kit-project", "private": true, "type": "module" }\n`;

/**
 * A config that matches exactly one spec. Playwright filters tests by the file that called `test()`,
 * which for a feature is the executor's, so a file argument on the command line would match nothing.
 */
const configFor = (spec: string): string => `import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./specs",
  testMatch: ${JSON.stringify(spec.replace(/^specs\//u, ""))},
  workers: 1,
  retries: 0,
  reporter: [["json"]],
});
`;

interface JsonTest {
  readonly status: string;
}
interface JsonSpec {
  readonly title: string;
  readonly file: string;
  readonly tests: readonly JsonTest[];
}
interface JsonSuite {
  readonly title: string;
  readonly file?: string;
  readonly specs?: readonly JsonSpec[];
  readonly suites?: readonly JsonSuite[];
}
interface JsonResult {
  readonly suites: readonly JsonSuite[];
  readonly errors?: readonly { readonly message?: string; readonly location?: { readonly file?: string } }[];
}

const run = (command: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<{ code: number; output: string }> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, command, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, output }));
  });

const cleanEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    // A nested run must not inherit this run's Vitest identity or any Autometa selection.
    if (!/^(VITEST|PLAYWRIGHT_|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS)/u.test(key) && key !== "NODE_ENV") {
      env[key] = value;
    }
  }
  return env;
};

/**
 * What Playwright reports for a spec: `passed` when every test met its expectation, `skipped` when every test was
 * skipped (a scenario that ended pending calls `test.skip()` at run time), and `failed` otherwise.
 */
const specStatus = (spec: JsonSpec): "passed" | "failed" | "skipped" => {
  if (spec.tests.length > 0 && spec.tests.every((test) => test.status === "expected")) {
    return "passed";
  }
  return spec.tests.length > 0 && spec.tests.every((test) => test.status === "skipped") ? "skipped" : "failed";
};

/** Where the command runs: the project's folder, or the folder the project says (`cwd`), which is below it. */
const commandFolder = (project: ConformanceProject, dir: string): string =>
  project.cwd === undefined ? dir : join(dir, ...project.cwd.split("/"));

const directoryFor = (project: ConformanceProject, mode: Mode): string =>
  join(workDir, mode, project.name.replace(/\//gu, "__"));

/**
 * One spec per feature file, and one Playwright process per spec. The bridge module waits for the
 * project (a top-level await), and Playwright attributes a test to whichever spec file it is loading
 * when `test.describe` runs, so two specs loading at once swap tests. A project's entry spec in real
 * use imports its features one after another; running each feature alone also keeps a feature that
 * fails to load (the ghost feature) from taking its neighbours with it, as it does under Vitest and Jest.
 */
const specFor = (feature: string): string => `specs/${feature.replace(/\//gu, "__")}.entry.mjs`;

const configNameFor = (feature: string): string => `playwright.${feature.replace(/\//gu, "__")}.config.mjs`;

const specFiles = (project: ConformanceProject): Record<string, string> => {
  const files: Record<string, string> = {};
  for (const path of Object.keys(project.files)) {
    if (path.endsWith(".feature")) {
      files[specFor(path)] = `import ${JSON.stringify(`../${path}`)};\n`;
    }
  }
  return files;
};

interface Drive {
  /** Write the manifest this way and name it with AUTOMETA_MANIFEST. */
  readonly manifest?: "static" | "definitions" | "missing";
  /** Change the project's files after the manifest is written. */
  readonly afterManifest?: (dir: string) => void;
  readonly directory?: string;
  /** Extra environment for the Playwright process, such as AUTOMETA_TAGS. */
  readonly env?: NodeJS.ProcessEnv;
  /** Extra files, such as a different config, added to the project. */
  readonly extraFiles?: Readonly<Record<string, string>>;
}

const driveProject = async (
  project: ConformanceProject,
  mode: Mode,
  drive: Drive = {}
): Promise<HostRun & { output: string }> => {
  const dir = drive.directory ?? directoryFor(project, mode);
  rmSync(dir, { recursive: true, force: true });
  const configs: Record<string, string> = {};
  for (const path of Object.keys(project.files)) {
    if (path.endsWith(".feature")) {
      configs[configNameFor(path)] = configFor(specFor(path));
    }
  }
  materializeProject(project, dir, {
    "package.json": PACKAGE_JSON,
    ...configs,
    ...specFiles(project),
    ...drive.extraFiles,
  });
  mkdirSync(dir, { recursive: true });

  const traceFile = join(dir, "trace.txt");
  writeFileSync(traceFile, "");
  const env: NodeJS.ProcessEnv = {
    ...cleanEnv(),
    ...project.env,
    AUTOMETA_KIT_TRACE: traceFile,
    AUTOMETA_CACHE_DIR: join(dir, ".cache"),
    NODE_OPTIONS: `--import ${registerUrl}`,
    // Playwright keeps a transform cache in the temp folder. Runs in parallel share it, and on Windows
    // one run can read a file another is still writing, so each project gets its own.
    PWTEST_CACHE_DIR: join(dir, ".pw-cache"),
    ...drive.env,
  };

  const manifest =
    drive.manifest ?? (mode === "static-manifest" ? "static" : mode === "definitions-manifest" ? "definitions" : undefined);
  if (manifest === "missing") {
    env.AUTOMETA_MANIFEST = join(dir, ".cache", "manifests", "missing.json");
  } else if (manifest) {
    // A definitions manifest is what `autometa run` writes after its preflight: the features and every step
    // definition, with the plan's recorded bindings, which each worker then runs without matching a step.
    const definitions = manifest === "definitions";
    const loaded = await loadProject({ cwd: dir, env: { ...env }, features: definitions, definitions });
    const model = resolveLoadedProject(loaded);
    const bindings = definitions ? planProject(model, { live: loaded.live }).bindings : undefined;
    env.AUTOMETA_MANIFEST = writeManifest(bindings ? { ...model, bindings } : model, { cacheDir: join(dir, ".cache"), env });
  }
  drive.afterManifest?.(dir);

  let output = "";
  const scenarios: HostRun["scenarios"][number][] = [];
  const features = Object.keys(project.files).filter((path) => path.endsWith(".feature"));
  for (const feature of features) {
    const resultFile = join(dir, `result-${feature.replace(/\//gu, "__")}.json`);
    const outcome = await run(
      [playwrightBin, "test", "--config", join(dir, configNameFor(feature)), "--output", join(dir, ".results", feature)],
      commandFolder(project, dir),
      { ...env, PLAYWRIGHT_JSON_OUTPUT_NAME: resultFile }
    );
    output += `\n${outcome.output}`;
    let found = 0;
    if (existsSync(resultFile)) {
      const result = JSON.parse(readFileSync(resultFile, "utf8")) as JsonResult;
      const visit = (suite: JsonSuite): void => {
        for (const spec of suite.specs ?? []) {
          found += 1;
          scenarios.push({ file: feature, title: spec.title, status: specStatus(spec) });
        }
        for (const child of suite.suites ?? []) visit(child);
      };
      result.suites.forEach(visit);
      for (const error of result.errors ?? []) {
        output += `\n${error.message ?? ""}`;
      }
    }
    // A feature that failed before registering any scenario is one failed scenario named by its uri.
    if (found === 0) {
      scenarios.push({ file: feature, title: feature, status: "failed" });
    }
  }
  const trace = readFileSync(traceFile, "utf8").split("\n").filter(Boolean);
  return { scenarios, trace, output };
};

const sorted = (hostRun: HostRun): HostRun => ({
  scenarios: [...hostRun.scenarios].sort((a, b) => `${a.file}::${a.title}`.localeCompare(`${b.file}::${b.title}`)),
  trace: [...hostRun.trace].sort(),
});

describe("playwright differential: the manifest modes agree with the run that has none", () => {
  const runs = new Map<string, HostRun & { output: string }>();
  const key = (project: ConformanceProject, mode: Mode): string => `${project.name}|${mode}`;

  it(
    "drives every conformance project through every mode",
    async () => {
      // A few at a time: each run is a Playwright process.
      const queue = selectedProjects.flatMap((project) => MODES.map((mode) => ({ project, mode })));
      const workers = Array.from({ length: 4 }, async () => {
        for (let item = queue.shift(); item; item = queue.shift()) {
          runs.set(key(item.project, item.mode), await driveProject(item.project, item.mode));
        }
      });
      await Promise.all(workers);
      expect(runs.size).toBe(selectedProjects.length * MODES.length);
    },
    1_500_000
  );

  for (const project of selectedProjects) {
    describe(project.name, () => {
      for (const mode of MODES) {
        it(`${mode} meets the project's expectations (or is a known failure)`, () => {
          const hostRun = runs.get(key(project, mode));
          expect(hostRun, "the run exists").toBeDefined();
          if (!hostRun) return;
          const cell = judgeRun(project, "playwright", mode, hostRun);
          expect(
            cell.outcome === "pass" || cell.outcome === "known",
            `${cell.outcome}: ${(cell.detail ?? []).join("; ")}\n${hostRun.output}`
          ).toBe(true);
        });
      }

      for (const mode of MODES.filter((candidate) => candidate !== "no-manifest")) {
        const reference = "no-manifest";
        it(`${mode} reports exactly what ${reference} reports`, () => {
          const wanted = runs.get(key(project, reference));
          const other = runs.get(key(project, mode));
          expect(wanted).toBeDefined();
          expect(other).toBeDefined();
          if (!wanted || !other) return;
          expect(sorted(other)).toEqual(sorted(wanted));
        });
      }
    });
  }

  it("prints the parity table", () => {
    const cells: ParityCell[] = [];
    for (const project of selectedProjects) {
      for (const mode of MODES) {
        const hostRun = runs.get(key(project, mode));
        if (hostRun) cells.push(judgeRun(project, "playwright", mode, hostRun));
      }
    }
    const table = renderParityTable(cells);
    console.log(`\n${table}\n`);
    expect(cells.length).toBe(selectedProjects.length * MODES.length);
  });
});

describe("playwright and the manifest: failures name their code", () => {
  const scoped = conformanceProjects.find((project) => project.name === "scope/scoped-groups") as ConformanceProject;
  const rename = (dir: string): void => {
    const file = join(dir, "suite.ts");
    writeFileSync(file, readFileSync(file, "utf8").replace("the service is up", "the service is running"));
  };

  it("a manifest that no longer matches the step files stops the feature with AM1010", async () => {
    const outcome = await driveProject(scoped, "definitions-manifest", {
      directory: join(workDir, "stale"),
      afterManifest: rename,
    });
    expect(outcome.output).toContain("AM1010");
    expect(outcome.output).toContain("suite.ts");
    expect(outcome.scenarios.some((scenario) => scenario.status === "passed")).toBe(false);
  }, 180_000);

  it("a static manifest is never stale, whatever changes in the step files", async () => {
    const outcome = await driveProject(scoped, "static-manifest", {
      directory: join(workDir, "static-edit"),
      afterManifest: rename,
    });
    expect(outcome.output).not.toContain("AM1010");
  }, 180_000);

  it("a manifest that does not exist stops the run with AM1011", async () => {
    const outcome = await driveProject(scoped, "no-manifest", {
      directory: join(workDir, "missing"),
      manifest: "missing",
    });
    expect(outcome.output).toContain("AM1011");
    expect(outcome.scenarios.every((scenario) => scenario.status === "failed")).toBe(true);
  }, 180_000);

  it("a config file that throws stops the feature with AM1002 and names the config file", async () => {
    const outcome = await driveProject(scoped, "no-manifest", {
      directory: join(workDir, "config-throws"),
      afterManifest: (dir) => {
        const file = join(dir, "autometa.config.ts");
        writeFileSync(file, `throw new Error("ORDERS_API_URL is not set");\n${readFileSync(file, "utf8")}`);
      },
    });
    expect(outcome.output).toContain("AM1002");
    expect(outcome.output).toContain("autometa.config.ts");
    expect(outcome.output).toContain("ORDERS_API_URL is not set");
    expect(outcome.scenarios.some((scenario) => scenario.status === "passed")).toBe(false);
  }, 180_000);

  it("a feature that declares the run stops with AM2534, and nothing of the run is built (D-109)", async () => {
    const declared = conformanceProjects.find((project) => project.name === "behaviour/tree-run-scope") as ConformanceProject;
    const outcome = await driveProject(declared, "no-manifest", { directory: join(workDir, "run-scope") });
    expect(outcome.output).toContain("AM2534");
    expect(outcome.output).toContain("on Playwright no one process is sure to run all of it");
    expect(outcome.output).toContain("it is what Playwright keeps, for one worker process.");
    expect(outcome.output).toContain('the run-scoped fixture "licence" of "root"');
    expect(outcome.output).toContain('BeforeRun of "root"');
    expect(outcome.output).toContain('AfterRun of "root"');
    expect(sorted(outcome).scenarios).toEqual([
      { file: "features/one.feature", title: "features/one.feature", status: "failed" },
      { file: "features/two.feature", title: "features/two.feature", status: "failed" },
    ]);
    expect(outcome.trace).toEqual([]);
  }, 180_000);
});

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

describe("playwright loader: behaviour outside the kit", () => {
  const base: ConformanceProject = {
    name: "extra/config-and-spec-files",
    group: "behaviour",
    summary: "The config reaches the executor, and test files in a steps root are not step files.",
    files: {
      "support/trace.ts": `import { appendFileSync } from "node:fs";
export const trace = (label: string): void => {
  const file = process.env.AUTOMETA_KIT_TRACE;
  if (file) appendFileSync(file, label + "\\n");
};
`,
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: { runner: "playwright", roots: { features: ["features"], steps: ["steps"] }, test: { tagFilter: "@keep" } },
});
`,
      "steps/suite.ts": `import { defineSuite } from "@autometa/suite-tree";
export const root = defineSuite({});
export const { Given } = root;
`,
      "steps/main.steps.ts": `import { Given } from "./suite";
import { trace } from "../support/trace";
Given("a step runs", () => trace("step"));
`,
      // A test of the step code itself, next to it. It is not a step file and must never be imported.
      "steps/main.steps.spec.ts": `import { appendFileSync } from "node:fs";
appendFileSync(process.env.AUTOMETA_KIT_TRACE as string, "SPEC FILE WAS IMPORTED\\n");
export {};
`,
      "features/tagged.feature": `Feature: Tagged

  @keep
  Scenario: kept
    Given a step runs

  @drop
  Scenario: dropped
    Given a step runs
`,
    },
    expect: { model: { features: {} }, scenarios: [], trace: [] },
  };

  it("applies the config's test.tagFilter", async () => {
    const current = await driveProject(base, "no-manifest", { directory: join(workDir, "extra-current") });
    // Both scenarios are in the feature; the bridge honours @keep.
    expect(current.trace.filter((label) => label === "step")).toHaveLength(1);
    expect(current.scenarios.filter((scenario) => scenario.status === "passed")).toEqual([
      { file: "features/tagged.feature", title: "kept", status: "passed" },
    ]);
  }, 180_000);

  it("AUTOMETA_TAGS still overrides the config's tag filter at run time", async () => {
    const outcome = await driveProject(base, "no-manifest", {
      directory: join(workDir, "extra-tags"),
      env: { AUTOMETA_TAGS: "@drop" },
    });
    expect(outcome.scenarios.filter((scenario) => scenario.status === "passed")).toEqual([
      { file: "features/tagged.feature", title: "dropped", status: "passed" },
    ]);
  }, 180_000);

  it("does not import a spec file that sits in a steps root", async () => {
    const outcome = await driveProject(base, "no-manifest", { directory: join(workDir, "extra-spec") });
    expect(outcome.trace).not.toContain("SPEC FILE WAS IMPORTED");
    expect(outcome.trace).toContain("step");
  }, 180_000);
});
