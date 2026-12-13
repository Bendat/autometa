import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { loadProject, planProject, resolveLoadedProject, writeManifest } from "@autometa/project";
import { materializeProject, type ConformanceProject, type HostRun } from "@autometa/project/testing";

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
 *
 * The differential is split into `differential*.spec.ts` files so that Vitest runs them in parallel, and this module is
 * what they share. Each file drives its own project folders under `.conformance/playwright`, so none writes where another
 * reads: the parity files by `<mode>/<project>`, the others by a folder of their own name.
 */

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, "..", "..");
export const registerUrl = pathToFileURL(join(packageDir, "dist", "register.js")).href;
export const workDir = join(packageDir, ".conformance", "playwright");
export const playwrightBin = join(dirname(createRequire(import.meta.url).resolve("@playwright/test/package.json")), "cli.js");

export const MODES = ["no-manifest", "static-manifest", "definitions-manifest"] as const;
export type Mode = (typeof MODES)[number];

export const PACKAGE_JSON = `{ "name": "kit-project", "private": true, "type": "module" }\n`;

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

export interface JsonTest {
  readonly status: string;
}
export interface JsonSpec {
  readonly title: string;
  readonly file: string;
  readonly tests: readonly JsonTest[];
}
export interface JsonSuite {
  readonly title: string;
  readonly file?: string;
  readonly specs?: readonly JsonSpec[];
  readonly suites?: readonly JsonSuite[];
}
export interface JsonResult {
  readonly suites: readonly JsonSuite[];
  readonly errors?: readonly { readonly message?: string; readonly location?: { readonly file?: string } }[];
}

export const run = (command: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<{ code: number; output: string }> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, command, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, output }));
  });

export const cleanEnv = (): NodeJS.ProcessEnv => {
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
export const specStatus = (spec: JsonSpec): "passed" | "failed" | "skipped" => {
  if (spec.tests.length > 0 && spec.tests.every((test) => test.status === "expected")) {
    return "passed";
  }
  return spec.tests.length > 0 && spec.tests.every((test) => test.status === "skipped") ? "skipped" : "failed";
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

export interface Drive {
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

export const driveProject = async (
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

export const sorted = (hostRun: HostRun): HostRun => ({
  scenarios: [...hostRun.scenarios].sort((a, b) => `${a.file}::${a.title}`.localeCompare(`${b.file}::${b.title}`)),
  trace: [...hostRun.trace].sort(),
});
