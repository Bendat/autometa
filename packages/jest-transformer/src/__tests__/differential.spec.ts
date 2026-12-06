import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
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
 * The differential run. Every conformance project is driven through a real Jest process four ways:
 *
 * - `legacy`: the transform the package shipped before the manifest (the temporary opt-out);
 * - `no-manifest`: the new transform, resolving the project in the test's process from the config alone;
 * - `static-manifest`: the new transform, reading a manifest written without step definitions;
 * - `definitions-manifest`: the new transform, reading a manifest that lists every step, which the
 *   test process checks (AM1010) against what it registers.
 *
 * The new modes must report exactly what the legacy path reports, scenario for scenario and trace
 * entry for trace entry, unless the legacy path is the one that is wrong (`LEGACY_DIFFERENCES`). The
 * parity table is printed so the pull request can quote it.
 *
 * The transformer under test is the built one (`dist`), as Jest loads it from a config; run
 * `pnpm --filter @autometa/jest-transformer build` after changing it.
 */

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, "..", "..");
const transformerEntry = join(packageDir, "dist", "index.cjs");
const workDir = join(packageDir, ".conformance", "jest");
const jestBin = join(dirname(createRequire(import.meta.url).resolve("jest/package.json")), "bin", "jest.js");

/**
 * Projects the legacy transform gets wrong, and why. They are the behaviour changes of this switch.
 * Legacy `require`s each step root as written: a glob is skipped (`existsSync` is false for it) and a
 * folder is required as a module, so it needs an `index` file. It also uses the first steps environment
 * it finds whatever the feature's group, and has no scoping.
 */
const LEGACY_DIFFERS: Readonly<Record<string, string>> = {
  "resolution/named-config": "legacy requires the folder roots.steps names, which has no index file",
  "scope/scoped-groups": "legacy skips glob step roots, so no group's steps load, and it has no scoping",
  "scope/global-groups": "legacy skips glob step roots, so no group's steps load, and it picks one environment",
  "scope/hoisted-directory": "legacy skips glob step roots and picks one environment, so group folders lose their steps",
  "resolution/support-root": "legacy never loads roots.support",
  "scope/single-environment": "legacy runs a group's feature in the only environment, whatever its node",
  "scope/tree-scoped-groups": "the earlier code knows nothing of a suite tree, so a tree's steps are never registered",
  "behaviour/tree-world": "the earlier code knows nothing of a suite tree, so a tree's steps are never registered",
  "hooks/order": "legacy runs hooks in the order the files registered them",
  "scope/equal-rank-tie": "legacy requires the folder roots.steps names, which has no index file",
};

const MODES = ["legacy", "no-manifest", "static-manifest", "definitions-manifest"] as const;
type Mode = (typeof MODES)[number];

/** Jest has no TypeScript of its own: the step files are transpiled, not type-checked. */
const TS_TRANSFORM = `const ts = require("typescript");

module.exports = {
  process(source, path) {
    const out = ts.transpileModule(source, {
      fileName: path,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    });
    return { code: out.outputText };
  },
};
`;

const JEST_CONFIG = `module.exports = {
  rootDir: __dirname,
  testEnvironment: "node",
  testMatch: ["**/*.feature"],
  moduleFileExtensions: ["ts", "js", "json", "feature"],
  cache: false,
  transform: {
    "^.+\\\\.feature$": [${JSON.stringify(transformerEntry)}, { legacy: process.env.KIT_LEGACY === "1" }],
    "^.+\\\\.ts$": "<rootDir>/ts-transform.cjs",
  },
};
`;

interface JsonResult {
  readonly testResults: readonly {
    readonly name: string;
    readonly status: string;
    readonly message?: string;
    readonly assertionResults: readonly { readonly title: string; readonly status: string }[];
  }[];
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
    if (!/^(VITEST|JEST_|AUTOMETA_|CUCUMBER_FILTER_TAGS)/u.test(key) && key !== "NODE_ENV") {
      env[key] = value;
    }
  }
  return env;
};

const directoryFor = (project: ConformanceProject, mode: Mode): string =>
  join(workDir, mode, project.name.replace(/\//gu, "__"));

interface Drive {
  /** Write the manifest this way and name it with AUTOMETA_MANIFEST. */
  readonly manifest?: "static" | "definitions" | "missing";
  /** Change the project's files after the manifest is written. */
  readonly afterManifest?: (dir: string) => void;
  readonly directory?: string;
  /** Extra environment for the Jest process, such as AUTOMETA_JEST_LEGACY. */
  readonly env?: NodeJS.ProcessEnv;
  /** Replace the generated Jest config. */
  readonly jestConfig?: string;
}

const driveProject = async (
  project: ConformanceProject,
  mode: Mode,
  drive: Drive = {}
): Promise<HostRun & { output: string }> => {
  const dir = drive.directory ?? directoryFor(project, mode);
  rmSync(dir, { recursive: true, force: true });
  materializeProject(project, dir, {
    "jest.config.cjs": drive.jestConfig ?? JEST_CONFIG,
    "ts-transform.cjs": TS_TRANSFORM,
  });
  mkdirSync(dir, { recursive: true });

  const traceFile = join(dir, "trace.txt");
  writeFileSync(traceFile, "");
  const env: NodeJS.ProcessEnv = {
    ...cleanEnv(),
    ...project.env,
    AUTOMETA_KIT_TRACE: traceFile,
    AUTOMETA_CACHE_DIR: join(dir, ".cache"),
    KIT_LEGACY: mode === "legacy" ? "1" : "0",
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

  const resultFile = join(dir, "result.json");
  let { output } = await run([jestBin, "--config", "jest.config.cjs", "--json", `--outputFile=${resultFile}`], dir, env);
  const scenarios: HostRun["scenarios"][number][] = [];
  if (existsSync(resultFile)) {
    const result = JSON.parse(readFileSync(resultFile, "utf8")) as JsonResult;
    for (const file of result.testResults) {
      output += `\n${file.message ?? ""}`;
      const uri = relative(dir, file.name).replace(/\\/gu, "/");
      if (file.assertionResults.length === 0) {
        scenarios.push({ file: uri, title: uri, status: "failed" });
      }
      for (const assertion of file.assertionResults) {
        scenarios.push({
          file: uri,
          title: assertion.title,
          status: assertion.status === "passed" ? "passed" : "failed",
        });
      }
    }
  }
  const trace = readFileSync(traceFile, "utf8").split("\n").filter(Boolean);
  return { scenarios, trace, output };
};

const sorted = (hostRun: HostRun): HostRun => ({
  scenarios: [...hostRun.scenarios].sort((a, b) => `${a.file}::${a.title}`.localeCompare(`${b.file}::${b.title}`)),
  trace: [...hostRun.trace].sort(),
});

describe("jest differential: the manifest path agrees with the legacy path", () => {
  const runs = new Map<string, HostRun & { output: string }>();
  const key = (project: ConformanceProject, mode: Mode): string => `${project.name}|${mode}`;

  it(
    "drives every conformance project through every mode",
    async () => {
      // A few at a time: each run is a Jest process.
      const queue = conformanceProjects.flatMap((project) => MODES.map((mode) => ({ project, mode })));
      const workers = Array.from({ length: 4 }, async () => {
        for (let item = queue.shift(); item; item = queue.shift()) {
          runs.set(key(item.project, item.mode), await driveProject(item.project, item.mode));
        }
      });
      await Promise.all(workers);
      expect(runs.size).toBe(conformanceProjects.length * MODES.length);
    },
    900_000
  );

  for (const project of conformanceProjects) {
    describe(project.name, () => {
      for (const mode of MODES) {
        it(`${mode} meets the project's expectations (or is a known failure)`, () => {
          const hostRun = runs.get(key(project, mode));
          expect(hostRun, "the run exists").toBeDefined();
          if (!hostRun) return;
          const differs = mode === "legacy" ? LEGACY_DIFFERS[project.name] : undefined;
          const judged = differs ? { ...project, known: { ...project.known, jest: differs } } : project;
          const cell = judgeRun(judged, "jest", mode, hostRun);
          expect(cell.outcome === "pass" || cell.outcome === "known", `${cell.outcome}: ${(cell.detail ?? []).join("; ")}\n${hostRun.output}`).toBe(true);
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
        if (!hostRun) continue;
        const differs = mode === "legacy" ? LEGACY_DIFFERS[project.name] : undefined;
        cells.push(judgeRun(differs ? { ...project, known: { ...project.known, jest: differs } } : project, "jest", mode, hostRun));
      }
    }
    const table = renderParityTable(cells);
    console.log(`\n${table}\n`);
    expect(cells.length).toBe(conformanceProjects.length * MODES.length);
  });
});

describe("jest and the manifest: failures name their code", () => {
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
  }, 120_000);

  it("a static manifest is never stale, whatever changes in the step files", async () => {
    const outcome = await driveProject(scoped, "static-manifest", {
      directory: join(workDir, "static-edit"),
      afterManifest: rename,
    });
    expect(outcome.output).not.toContain("AM1010");
  }, 120_000);

  it("a manifest that does not exist stops the run with AM1011", async () => {
    const outcome = await driveProject(scoped, "no-manifest", {
      directory: join(workDir, "missing"),
      manifest: "missing",
    });
    expect(outcome.output).toContain("AM1011");
    expect(outcome.scenarios.every((scenario) => scenario.status === "failed")).toBe(true);
  }, 120_000);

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
  }, 120_000);
});

describe("jest transformer: the temporary opt-out and the transform cache", () => {
  const scoped = conformanceProjects.find((project) => project.name === "scope/scoped-groups") as ConformanceProject;
  const expectedPassed = (project: ConformanceProject): number =>
    project.expect.scenarios.filter((scenario) => scenario.status === "passed").length;
  const passed = (outcome: HostRun): number => outcome.scenarios.filter((scenario) => scenario.status === "passed").length;

  it("AUTOMETA_JEST_LEGACY=1 selects the legacy transform when the config does not say", async () => {
    const config = JEST_CONFIG.replace("{ legacy: process.env.KIT_LEGACY === \"1\" }", "{}");
    const legacy = await driveProject(scoped, "no-manifest", {
      directory: join(workDir, "env-legacy"),
      env: { AUTOMETA_JEST_LEGACY: "1" },
      jestConfig: config,
    });
    const current = await driveProject(scoped, "no-manifest", { directory: join(workDir, "env-current"), jestConfig: config });
    // Legacy gets only the root's scenario right (see LEGACY_DIFFERS); the new transform gets all of them.
    expect(passed(legacy)).toBe(1);
    expect(passed(current)).toBe(expectedPassed(scoped));
  }, 120_000);

  it("the legacy option wins over the variable, in both directions", async () => {
    const off = await driveProject(scoped, "no-manifest", {
      directory: join(workDir, "option-off"),
      env: { AUTOMETA_JEST_LEGACY: "1" },
      jestConfig: JEST_CONFIG.replace("process.env.KIT_LEGACY === \"1\"", "false"),
    });
    expect(passed(off)).toBe(expectedPassed(scoped));
    const on = await driveProject(scoped, "no-manifest", {
      directory: join(workDir, "option-on"),
      jestConfig: JEST_CONFIG.replace("process.env.KIT_LEGACY === \"1\"", "true"),
    });
    expect(passed(on)).toBe(1);
  }, 120_000);

  it("a cached feature transform still sees a step file added later, because nothing about the project is pasted into it", async () => {
    const dir = join(workDir, "cache");
    const cached = JEST_CONFIG.replace("cache: false", `cache: true, cacheDirectory: ${JSON.stringify(join(dir, ".jest-cache"))}`);
    const late = "groups/shop/late.feature";
    const withLate: ConformanceProject = {
      ...scoped,
      files: { ...scoped.files, [late]: "Feature: Late\n  Scenario: a step defined after the first run\n    Given a late step\n" },
    };
    const first = await driveProject(withLate, "no-manifest", { directory: dir, jestConfig: cached });
    expect(first.scenarios.find((scenario) => scenario.file === late)?.status).toBe("failed");
    expect(existsSync(join(dir, ".jest-cache"))).toBe(true);

    mkdirSync(join(dir, "groups", "shop", "steps"), { recursive: true });
    writeFileSync(
      join(dir, "groups", "shop", "steps", "late.steps.ts"),
      'import { Given } from "../autometa.steps";\n\nGiven("a late step", () => undefined);\n'
    );
    const resultFile = join(dir, "second.json");
    const env = { ...cleanEnv(), AUTOMETA_KIT_TRACE: join(dir, "trace.txt"), AUTOMETA_CACHE_DIR: join(dir, ".cache") };
    await run([jestBin, "--config", "jest.config.cjs", "--json", `--outputFile=${resultFile}`], dir, env);
    const result = JSON.parse(readFileSync(resultFile, "utf8")) as JsonResult;
    const lateResult = result.testResults.find((file) => file.name.endsWith("late.feature"));
    expect(lateResult?.assertionResults.map((assertion) => assertion.status)).toEqual(["passed"]);
  }, 180_000);
});

describe("jest transformer: the configPath option", () => {
  it("names a config the search would not find, and the project still resolves in the test's process", async () => {
    const named = conformanceProjects.find((project) => project.name === "resolution/named-config") as ConformanceProject;
    const { "autometa.e2e.config.ts": config, ...rest } = named.files as Record<string, string>;
    const renamed: ConformanceProject = { ...named, files: { ...rest, "settings.ts": config as string } };
    const withOption = JEST_CONFIG.replace(
      "{ legacy: process.env.KIT_LEGACY === \"1\" }",
      '{ configPath: "./settings.ts" }'
    );

    const outcome = await driveProject(renamed, "no-manifest", { directory: join(workDir, "config-path"), jestConfig: withOption });
    expect(outcome.scenarios).toEqual(named.expect.scenarios);
    expect(outcome.trace).toEqual(named.expect.trace);

    const without = await driveProject(renamed, "no-manifest", {
      directory: join(workDir, "config-path-missing"),
      jestConfig: JEST_CONFIG,
    });
    expect(without.output).toContain("AM1001");
    expect(without.scenarios.every((scenario) => scenario.status === "failed")).toBe(true);
  }, 120_000);
});
