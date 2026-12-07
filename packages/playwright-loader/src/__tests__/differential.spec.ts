import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

import { loadProject, planProject, resolveLoadedProject, writeManifest } from "@autometa/project";
import {
  conformanceProjects,
  judgeRun,
  materializeProject,
  renderParityTable,
  type ConformanceProject,
  type HostRun,
  type ParityCell,
} from "@autometa/project/testing";

/**
 * The differential run. Every conformance project is driven through a real Playwright process four ways:
 *
 * - `legacy`: the bridge the loader generated before the manifest (the temporary opt-out);
 * - `no-manifest`: the new bridge, resolving the project in the worker from the config alone;
 * - `static-manifest`: the new bridge, reading a manifest written without step definitions;
 * - `definitions-manifest`: the new bridge, reading a manifest that lists every step, which the
 *   worker checks (AM1010) against what it registers.
 *
 * The new modes must report exactly what the legacy path reports, scenario for scenario and trace
 * entry for trace entry, and must meet the project's expectations. Where the legacy path is the one
 * that is wrong (`LEGACY_DIFFERS`) the differential records how: legacy must fail the expectations,
 * the new modes must meet them, and the entry is removed if legacy ever stops failing. The parity
 * table is printed so the pull request can quote it.
 *
 * The loader under test is the built one (`dist`), as Node loads it from `--import`; run
 * `pnpm --filter @autometa/playwright-loader build` after changing it.
 */

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, "..", "..");
const registerUrl = pathToFileURL(join(packageDir, "dist", "register.js")).href;
const workDir = join(packageDir, ".conformance", "playwright");
const playwrightBin = join(dirname(createRequire(import.meta.url).resolve("@playwright/test/package.json")), "cli.js");

/**
 * Projects the legacy bridge gets wrong, and why. They are the behaviour changes of this switch. The
 * legacy bridge expands the step roots (so folders and globs work) but loads every file it finds,
 * whatever the feature's group, and registers the feature in the first steps environment it finds.
 */
const LEGACY_DIFFERS: Readonly<Record<string, string>> = {
  "scope/tree-scoped-groups": "the earlier code knows nothing of a suite tree, so a tree's steps are never registered",
  "behaviour/tree-world": "the earlier code knows nothing of a suite tree, so a tree's steps are never registered",
  "scope/scoped-groups": "legacy loads every group's step files and runs each feature in the first environment, so the other group's features lose their steps and out-of-scope steps are visible",
  "scope/global-groups": "legacy runs every feature in the first steps environment, so the other group's features lose their steps",
  "scope/hoisted-directory": "legacy never places a feature, so the feature in an undeclared group runs instead of failing with AM2108",
  "resolution/support-root": "legacy never imports roots.support",
  "scope/single-environment": "legacy runs a group's feature in the only environment, whatever its node",
  "hooks/order": "legacy runs hooks in the order the files registered them",
};

const MODES = ["legacy", "no-manifest", "static-manifest", "definitions-manifest"] as const;
type Mode = (typeof MODES)[number];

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
  /** Extra environment for the Playwright process, such as AUTOMETA_PLAYWRIGHT_LEGACY. */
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
    ...(mode === "legacy" ? { AUTOMETA_PLAYWRIGHT_LEGACY: "1" } : {}),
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
      [playwrightBin, "test", "--config", configNameFor(feature), "--output", join(dir, ".results", feature)],
      dir,
      { ...env, PLAYWRIGHT_JSON_OUTPUT_NAME: resultFile }
    );
    output += `\n${outcome.output}`;
    let found = 0;
    if (existsSync(resultFile)) {
      const result = JSON.parse(readFileSync(resultFile, "utf8")) as JsonResult;
      const visit = (suite: JsonSuite): void => {
        for (const spec of suite.specs ?? []) {
          found += 1;
          const passed = spec.tests.length > 0 && spec.tests.every((test) => test.status === "expected");
          scenarios.push({ file: feature, title: spec.title, status: passed ? "passed" : "failed" });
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

const withLegacyKnown = (project: ConformanceProject, mode: Mode): ConformanceProject => {
  const differs = mode === "legacy" ? LEGACY_DIFFERS[project.name] : undefined;
  return differs ? { ...project, known: { ...project.known, playwright: differs } } : project;
};

describe("playwright differential: the manifest path agrees with the legacy path", () => {
  const runs = new Map<string, HostRun & { output: string }>();
  const key = (project: ConformanceProject, mode: Mode): string => `${project.name}|${mode}`;

  it(
    "drives every conformance project through every mode",
    async () => {
      // A few at a time: each run is a Playwright process.
      const queue = conformanceProjects.flatMap((project) => MODES.map((mode) => ({ project, mode })));
      const workers = Array.from({ length: 4 }, async () => {
        for (let item = queue.shift(); item; item = queue.shift()) {
          runs.set(key(item.project, item.mode), await driveProject(item.project, item.mode));
        }
      });
      await Promise.all(workers);
      expect(runs.size).toBe(conformanceProjects.length * MODES.length);
    },
    1_500_000
  );

  for (const project of conformanceProjects) {
    describe(project.name, () => {
      for (const mode of MODES) {
        it(`${mode} meets the project's expectations (or is a known failure)`, () => {
          const hostRun = runs.get(key(project, mode));
          expect(hostRun, "the run exists").toBeDefined();
          if (!hostRun) return;
          const cell = judgeRun(withLegacyKnown(project, mode), "playwright", mode, hostRun);
          expect(
            cell.outcome === "pass" || cell.outcome === "known",
            `${cell.outcome}: ${(cell.detail ?? []).join("; ")}\n${hostRun.output}`
          ).toBe(true);
        });
      }

      for (const mode of MODES.filter((candidate) => candidate !== "legacy")) {
        // Where legacy is wrong the check above proves it fails and the new modes pass, so the
        // new modes are held to each other instead.
        const reference = LEGACY_DIFFERS[project.name] ? "no-manifest" : "legacy";
        if (mode === reference) continue;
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
    for (const project of conformanceProjects) {
      for (const mode of MODES) {
        const hostRun = runs.get(key(project, mode));
        if (hostRun) cells.push(judgeRun(withLegacyKnown(project, mode), "playwright", mode, hostRun));
      }
    }
    const table = renderParityTable(cells);
    console.log(`\n${table}\n`);
    expect(cells.length).toBe(conformanceProjects.length * MODES.length);
  });
});

describe("playwright and the manifest: failures name their code", () => {
  const scoped = conformanceProjects.find((project) => project.name === "scope/scoped-groups") as ConformanceProject;
  const rename = (dir: string): void => {
    const file = join(dir, "steps", "root.steps.ts");
    writeFileSync(file, readFileSync(file, "utf8").replace("the service is up", "the service is running"));
  };

  it("a manifest that no longer matches the step files stops the feature with AM1010", async () => {
    const outcome = await driveProject(scoped, "definitions-manifest", {
      directory: join(workDir, "stale"),
      afterManifest: rename,
    });
    expect(outcome.output).toContain("AM1010");
    expect(outcome.output).toContain("steps/root.steps.ts");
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
});

describe("playwright loader: the temporary opt-out", () => {
  const scoped = conformanceProjects.find((project) => project.name === "scope/scoped-groups") as ConformanceProject;
  const passedTitles = (scenarios: HostRun["scenarios"]): string[] =>
    scenarios.filter((scenario) => scenario.status === "passed").map((scenario) => `${scenario.file}::${scenario.title}`).sort();

  it("AUTOMETA_PLAYWRIGHT_LEGACY selects the legacy bridge, and its absence the new one", async () => {
    const legacy = await driveProject(scoped, "no-manifest", {
      directory: join(workDir, "env-legacy"),
      env: { AUTOMETA_PLAYWRIGHT_LEGACY: "1" },
    });
    const current = await driveProject(scoped, "no-manifest", { directory: join(workDir, "env-current") });
    expect(passedTitles(current.scenarios)).toEqual(passedTitles(scoped.expect.scenarios));
    // Legacy gets the other group's two features wrong and lets the two out-of-scope scenarios through.
    expect(passedTitles(legacy.scenarios)).not.toEqual(passedTitles(scoped.expect.scenarios));
  }, 180_000);
});

describe("playwright loader: what differs from the legacy bridge outside the kit", () => {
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
      "steps/base-runner.ts": `import { CucumberRunner } from "@autometa/runner";
export const baseRunner = CucumberRunner.builder().withWorld({}).derivable();
`,
      "steps/main.steps.ts": `import { baseRunner } from "./base-runner";
import { trace } from "../support/trace";
export const stepsEnvironment = baseRunner.steps();
export const { Given } = stepsEnvironment;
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

  it("applies the config's test.tagFilter, which the legacy bridge never read", async () => {
    const legacy = await driveProject(base, "legacy", { directory: join(workDir, "extra-legacy") });
    const current = await driveProject(base, "no-manifest", { directory: join(workDir, "extra-current") });
    // Legacy ran with an empty config, so both scenarios ran; the new bridge honours @keep.
    expect(legacy.trace.filter((label) => label === "step")).toHaveLength(2);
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
