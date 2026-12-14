import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { resolveProjectCacheDir, resolveProjectRoot } from "@autometa/project";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { loadExecutorConfig } from "../loaders/config";
import { executeStandalonePlan, planStandaloneRun } from "./standalone-run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "standalone-run-plan");

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  "AUTOMETA_RETRIES",
  "AUTOMETA_REPEAT",
  "AUTOMETA_CACHE_DIR",
];

/**
 * The standalone run in two halves (D-144): a plan registers every feature without running a scenario, and executing it
 * runs them in this process. The project is written to a scratch folder; the plan is made from the config the CLI loads.
 */
describe("the standalone run, planned and then executed", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;

  beforeAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
    mkdirSync(workRoot, { recursive: true });
  });

  afterAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    for (const key of environmentKeys) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    dir = join(workRoot, `project-${++counter}`);
    mkdirSync(dir, { recursive: true });
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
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

  const scaffold = (): void => {
    const all: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
});
`,
      "src/helper.ts": `export const price = (): number => 4;\n`,
      "src/suite.ts": `import { defineSuite } from "@autometa/autometa";

import { price } from "./helper";

export const root = defineSuite({});
root.Given("a coffee costs {int}", (cost: number) => {
  if (cost !== price()) {
    throw new Error("the price moved");
  }
});
`,
      "src/features/coffee.feature": `Feature: Coffee
  Scenario: a coffee is priced
    Given a coffee costs 4
`,
      "src/features/tea.feature": `Feature: Tea
  Scenario: a tea is priced
    Given a coffee costs 4
`,
    };
    for (const [rel, content] of Object.entries(all)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  const plan = async (overrides: { readonly dryRun?: boolean } = {}) => {
    const { resolved, config, filePath } = await loadExecutorConfig(dir, {});
    const projectRoot = resolveProjectRoot(filePath);
    return planStandaloneRun({
      cwd: dir,
      projectRoot,
      cacheDir: resolveProjectCacheDir(projectRoot),
      config,
      configPath: filePath,
      executorConfig: resolved.config,
      environment: resolved.environment,
      retriesAllowed: 0,
      ...overrides,
    });
  };

  it("registers every feature file in file order and runs nothing", async () => {
    scaffold();
    const planned = await plan();
    expect(planned.featureFiles.map((file) => file.slice(dir.length + 1).replace(/\\/gu, "/"))).toEqual([
      "src/features/coffee.feature",
      "src/features/tea.feature",
    ]);
    expect(planned.failures).toEqual([]);
    expect(planned.catalogue.steps).toHaveLength(1);
    expect(planned.model.files?.steps).toBeDefined();
  });

  it("exposes the compiled bundle and the files it was built from", async () => {
    scaffold();
    const planned = await plan();
    expect(planned.bundle).toBeDefined();
    const bundle = planned.bundle;
    expect(bundle?.path.startsWith(bundle?.outDir ?? "?")).toBe(true);
    expect(readFileSync(bundle?.path ?? "", "utf8")).toContain("loaders");
    const inputs = Object.keys(bundle?.metafile?.inputs ?? {}).map((file) => file.replace(/\\/gu, "/"));
    // The import graph reaches the helper the step file imports, which is not a listed file itself.
    expect(inputs.some((file) => file.endsWith("src/helper.ts"))).toBe(true);
    expect(inputs.some((file) => file.endsWith("src/suite.ts"))).toBe(true);
  });

  it("executes the plan in this process and returns the summary", async () => {
    scaffold();
    const planned = await plan();
    const summary = await executeStandalonePlan(planned, { cwd: dir, projectRoot: dir, formatSpecs: [] });
    expect(summary.success).toBe(true);
    expect(summary).toMatchObject({ total: 2, passed: 2, failed: 0 });
  });

  it("writes the Messages stream when a format is asked for, from the plan's catalogue", async () => {
    scaffold();
    const planned = await plan();
    const file = join(dir, "reports", "run.ndjson");
    await executeStandalonePlan(planned, {
      cwd: dir,
      projectRoot: dir,
      formatSpecs: [{ format: "messages", path: file }],
    });
    const kinds = readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .map((line) => Object.keys(JSON.parse(line) as object)[0]);
    expect(kinds).toContain("stepDefinition");
    expect(kinds).toContain("testRunFinished");
  });

  it("stops with an error when no feature file matches", async () => {
    scaffold();
    rmSync(join(dir, "src", "features"), { recursive: true, force: true });
    await expect(plan()).rejects.toThrow(/No feature files found/u);
  });
});
