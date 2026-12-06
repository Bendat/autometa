import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
 * The differential run. Every conformance project is driven through a real Vitest process four ways:
 *
 * - `legacy`: the transform the plugin shipped before the manifest (the temporary opt-out);
 * - `no-manifest`: the new transform, resolving the project in the worker from the config alone;
 * - `static-manifest`: the new transform, reading a manifest written without step definitions;
 * - `definitions-manifest`: the new transform, reading a manifest that lists every step, which the
 *   worker checks (AM1010) against what it registers.
 *
 * The new modes must report exactly what the legacy path reports, scenario for scenario and trace
 * entry for trace entry. The parity table is printed so the pull request can quote it.
 */

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, "..", "..");
const sourceEntry = join(packageDir, "src", "index.ts").replace(/\\/gu, "/");
const workDir = join(packageDir, ".conformance", "vitest");
const vitestBin = join(dirname(createRequire(import.meta.url).resolve("vitest/package.json")), "vitest.mjs");

/**
 * Conformance cases where the legacy transform (the temporary opt-out) disagrees with the model on
 * purpose. Legacy must fail the expectations, and the new modes are held to each other instead.
 */
const LEGACY_DIFFERS: Readonly<Record<string, string>> = {
  "resolution/support-root": "legacy never imports roots.support",
  "scope/single-environment": "legacy runs a group's feature in the only environment, whatever its node",
  "scope/tree-scoped-groups": "the earlier code knows nothing of a suite tree, so a tree's steps are never registered",
  "behaviour/tree-world": "the earlier code knows nothing of a suite tree, so a tree's steps are never registered",
  "hooks/order": "legacy runs hooks in the order the files registered them",
};

const MODES = ["legacy", "no-manifest", "static-manifest", "definitions-manifest"] as const;
type Mode = (typeof MODES)[number];

const VITEST_CONFIG = `import { defineConfig } from "vitest/config";
import { autometa } from ${JSON.stringify(sourceEntry)};

export default defineConfig({
  plugins: [autometa({ legacy: process.env.KIT_LEGACY === "1" })],
  test: { include: ["**/*.feature"], pool: "forks", reporters: ["json"] },
});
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
    // A nested run must not inherit this run's Vitest worker identity or any Autometa selection.
    if (!/^(VITEST|AUTOMETA_|CUCUMBER_FILTER_TAGS)/u.test(key) && key !== "NODE_ENV") {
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
}

const driveProject = async (
  project: ConformanceProject,
  mode: Mode,
  drive: Drive = {}
): Promise<HostRun & { output: string }> => {
  const dir = drive.directory ?? directoryFor(project, mode);
  rmSync(dir, { recursive: true, force: true });
  materializeProject(project, dir, { "vitest.config.ts": VITEST_CONFIG });
  mkdirSync(dir, { recursive: true });

  const traceFile = join(dir, "trace.txt");
  writeFileSync(traceFile, "");
  const env: NodeJS.ProcessEnv = {
    ...cleanEnv(),
    ...project.env,
    AUTOMETA_KIT_TRACE: traceFile,
    AUTOMETA_CACHE_DIR: join(dir, ".cache"),
    KIT_LEGACY: mode === "legacy" ? "1" : "0",
  };

  const manifest = drive.manifest ?? (mode === "static-manifest" ? "static" : mode === "definitions-manifest" ? "definitions" : undefined);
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
  let { output } = await run([vitestBin, "run", "--root", dir, "--outputFile", resultFile], dir, env);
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

describe("vitest differential: the manifest path agrees with the legacy path", () => {
  const runs = new Map<string, HostRun & { output: string }>();
  const key = (project: ConformanceProject, mode: Mode): string => `${project.name}|${mode}`;

  it(
    "drives every conformance project through every mode",
    async () => {
      // A few at a time: each run is a Vitest process.
      const queue = conformanceProjects.flatMap((project) => MODES.map((mode) => ({ project, mode })));
      const workers = Array.from({ length: 4 }, async () => {
        for (let item = queue.shift(); item; item = queue.shift()) {
          runs.set(key(item.project, item.mode), await driveProject(item.project, item.mode));
        }
      });
      await Promise.all(workers);
      expect(runs.size).toBe(conformanceProjects.length * MODES.length);
    },
    600_000
  );

  for (const project of conformanceProjects) {
    describe(project.name, () => {
      for (const mode of MODES) {
        it(`${mode} meets the project's expectations (or is a known failure)`, () => {
          const hostRun = runs.get(key(project, mode));
          expect(hostRun, "the run exists").toBeDefined();
          if (!hostRun) return;
          const differs = mode === "legacy" ? LEGACY_DIFFERS[project.name] : undefined;
          const judged = differs ? { ...project, known: { ...project.known, vitest: differs } } : project;
          const cell = judgeRun(judged, "vitest", mode, hostRun);
          expect(cell.outcome === "pass" || cell.outcome === "known", `${cell.outcome}: ${(cell.detail ?? []).join("; ")}\n${hostRun.output}`).toBe(true);
        });
      }

      for (const mode of MODES.filter((candidate) => candidate !== "legacy")) {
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
        if (hostRun) {
          const differs = mode === "legacy" ? LEGACY_DIFFERS[project.name] : undefined;
          cells.push(judgeRun(differs ? { ...project, known: { ...project.known, vitest: differs } } : project, "vitest", mode, hostRun));
        }
      }
    }
    const table = renderParityTable(cells);
    console.log(`\n${table}\n`);
    expect(cells.length).toBe(conformanceProjects.length * MODES.length);
  });
});

describe("vitest and the manifest: failures name their code", () => {
  const scoped = conformanceProjects.find((project) => project.name === "scope/scoped-groups") as ConformanceProject;

  it("a manifest that no longer matches the step files stops the feature with AM1010", async () => {
    const outcome = await driveProject(scoped, "definitions-manifest", {
      directory: join(workDir, "stale"),
      afterManifest: (dir) => {
        const file = join(dir, "steps", "root.steps.ts");
        writeFileSync(file, readFileSync(file, "utf8").replace("the service is up", "the service is running"));
      },
    });
    expect(outcome.output).toContain("AM1010");
    expect(outcome.output).toContain("steps/root.steps.ts");
    expect(outcome.scenarios.some((scenario) => scenario.status === "passed")).toBe(false);
  }, 120_000);

  it("a static manifest is never stale, whatever changes in the step files", async () => {
    const outcome = await driveProject(scoped, "static-manifest", {
      directory: join(workDir, "static-edit"),
      afterManifest: (dir) => {
        const file = join(dir, "steps", "root.steps.ts");
        writeFileSync(file, readFileSync(file, "utf8").replace("the service is up", "the service is running"));
      },
    });
    expect(outcome.output).not.toContain("AM1010");
  }, 120_000);

  it("a manifest that does not exist stops the run with AM1011", async () => {
    const outcome = await driveProject(scoped, "no-manifest", {
      directory: join(workDir, "missing"),
      manifest: "missing",
    });
    expect(outcome.output).toContain("AM1011");
    expect(outcome.scenarios).toEqual([]);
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

describe("vitest runs the bindings the manifest records", () => {
  const ties = conformanceProjects.find((project) => project.name === "scope/equal-rank-tie") as ConformanceProject;

  /** The manifest the run wrote, and the id of the second definition of "a tied step". */
  const rebind = (dir: string): void => {
    const folder = join(dir, ".cache", "manifests");
    const [projectKey] = readdirSync(folder);
    const [name] = readdirSync(join(folder, projectKey as string));
    const path = join(folder, projectKey as string, name as string);
    const manifest = JSON.parse(readFileSync(path, "utf8")) as {
      steps: Record<string, { expression: { source: string } }>;
      bindings: Record<string, Record<string, { step?: string }>>;
    };
    const [first, second] = Object.entries(manifest.steps)
      .filter(([, step]) => step.expression.source === "a tied step")
      .map(([id]) => id);
    const lines = manifest.bindings["features/ties.feature"] as Record<string, { step?: string }>;
    const line = Object.keys(lines).find((key) => lines[key]?.step === first);
    expect(line).toBeDefined();
    (lines[line as string] as { step?: string }).step = second as string;
    writeFileSync(path, JSON.stringify(manifest));
  };

  it("runs the recorded definition where matching again would have picked another", async () => {
    const matched = await driveProject(ties, "definitions-manifest", { directory: join(workDir, "ties-matched") });
    expect(matched.trace).toContain("tie:first");
    expect(matched.trace).not.toContain("tie:second");

    const recorded = await driveProject(ties, "definitions-manifest", {
      directory: join(workDir, "ties-recorded"),
      afterManifest: rebind,
    });
    expect(recorded.trace).toContain("tie:second");
    expect(recorded.trace).not.toContain("tie:first");
    expect(recorded.output).not.toContain("AM101");
  }, 180_000);

  it("matches the steps of a feature the manifest does not list", async () => {
    const outcome = await driveProject(ties, "definitions-manifest", {
      directory: join(workDir, "ties-new-feature"),
      afterManifest: (dir) => {
        writeFileSync(join(dir, "features", "late.feature"), "Feature: Late\n  Scenario: Added later\n    Given a tied step\n");
      },
    });
    expect(outcome.output).not.toContain("AM101");
    expect(outcome.scenarios).toContainEqual({ file: "features/late.feature", title: "Added later", status: "passed" });
  }, 180_000);
});
