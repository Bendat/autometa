/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the process it starts */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { loadProject, resolveLoadedProject, writeManifest } from "@autometa/project";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { runFeatures } from "./run";

/**
 * `autometa run` against a real Vitest process. The project's step file asks the worker what project
 * it sees (`getProject` from `@autometa/project/runtime`, the call every host adapter makes) and
 * writes the answer to a trace file, so the test can say which manifest the worker read and what it
 * recorded: the profile, the tag filter and the selection this run resolved.
 *
 * The scratch folders sit under `packages/cli/.conformance`, below this package's `node_modules`,
 * which holds `@autometa/config`, `@autometa/runner` and `@autometa/project` for the files in them.
 * The Vitest plugin is loaded from the sibling package's source, and the executor it generates
 * imports is linked into the scratch folder. The orchestrator starts `vitest` from the PATH, which a
 * package script (`pnpm test`) extends with this package's `node_modules/.bin`.
 */

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pluginEntry = join(packageDir, "..", "vitest-plugins", "src", "index.ts").replace(/\\/gu, "/");
const workRoot = join(packageDir, ".conformance", "run-manifest");

const VITEST_CONFIG = `import { defineConfig } from "vitest/config";
import { autometa } from ${JSON.stringify(pluginEntry)};

export default defineConfig({
  plugins: [autometa()],
  test: { include: ["**/*.feature"], pool: "forks", reporters: ["dot"] },
});
`;

const CONFIG = `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } },
  environments: { staging: {} },
});
`;

const FEATURE = `Feature: Orders

  @smoke
  Scenario: A customer places an order
    Given the worker reads the project

  Scenario: A customer cancels an order
    Given the worker reads the project
`;

const STEPS = `import { appendFileSync } from "node:fs";

import { getProject } from "@autometa/project/runtime";
import { CucumberRunner } from "@autometa/runner";

export const stepsEnvironment = CucumberRunner.builder().withWorld({}).steps();
export const { Given } = stepsEnvironment;

Given("the worker reads the project", async () => {
  const project = await getProject();
  const config = project.model.config.data as { test?: { tagFilter?: string } };
  appendFileSync(
    process.env.AUTOMETA_KIT_TRACE as string,
    JSON.stringify({
      source: project.source,
      manifest: project.manifestPath ?? null,
      profile: project.model.profile?.name ?? null,
      definitions: project.model.definitions ?? null,
      tagFilter: config.test?.tagFilter ?? null,
      selection: project.model.selection,
    }) + "\\n"
  );
});
`;

interface Seen {
  readonly source: string;
  readonly manifest: string | null;
  readonly profile: string | null;
  readonly definitions: boolean | null;
  readonly tagFilter: string | null;
  readonly selection: { readonly tags?: string; readonly paths: readonly string[] };
}

const environmentKeys = ["AUTOMETA_MANIFEST", "AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG", "AUTOMETA_DRY_RUN"];

describe("autometa run hands a manifest to a native runner", () => {
  const saved: Record<string, string | undefined> = {};
  let dir: string;
  let cache: string;
  let trace: string;
  let counter = 0;

  beforeAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
    // The module the Vitest plugin generates for a feature imports the executor, which this package
    // does not depend on. Link it where every scratch project below can find it.
    const scope = join(workRoot, "node_modules", "@autometa");
    mkdirSync(scope, { recursive: true });
    symlinkSync(join(packageDir, "..", "vitest-executor"), join(scope, "vitest-executor"), "junction");
  });

  beforeEach(() => {
    // The Vitest this test runs in must not leak its worker identity into the one `autometa run` starts.
    const nested = Object.keys(process.env).filter((key) => key.startsWith("VITEST") || key === "NODE_ENV");
    for (const key of [...environmentKeys, ...nested, "AUTOMETA_CACHE_DIR", "AUTOMETA_KIT_TRACE"]) {
      saved[key] = process.env[key];
    }
    for (const key of [...environmentKeys, ...nested]) {
      delete process.env[key];
    }
    dir = join(workRoot, `project-${++counter}`);
    cache = join(dir, ".cache");
    trace = join(dir, "trace.ndjson");
    const files: Record<string, string> = {
      "autometa.config.ts": CONFIG,
      "vitest.config.ts": VITEST_CONFIG,
      "features/orders.feature": FEATURE,
      "steps/orders.steps.ts": STEPS,
    };
    for (const [path, content] of Object.entries(files)) {
      const target = join(dir, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    writeFileSync(trace, "");
    process.env.AUTOMETA_CACHE_DIR = cache;
    process.env.AUTOMETA_KIT_TRACE = trace;
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  const seen = (): Seen[] =>
    readFileSync(trace, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Seen);

  /** The manifests written, as `<project key>/<rev>.json` under `manifests/`. */
  const manifests = (): string[] => {
    const folder = join(cache, "manifests");
    return existsSync(folder)
      ? readdirSync(folder).flatMap((key) => readdirSync(join(folder, key)).map((name) => `${key}/${name}`)).sort()
      : [];
  };

  it("writes a definitions manifest, sets AUTOMETA_MANIFEST, and every scenario's worker reads it", async () => {
    const result = await runFeatures({ cwd: dir });

    expect(result.exitCode).toBe(0);
    const files = manifests();
    expect(files).toHaveLength(1);
    const path = join(cache, "manifests", files[0] as string);

    const workers = seen();
    expect(workers).toHaveLength(2);
    for (const worker of workers) {
      expect(worker.source).toBe("manifest");
      expect(worker.manifest).toBe(path);
      expect(worker.profile).toBe("default");
      // The preflight imported the step files, so the manifest lists their definitions.
      expect(worker.definitions).toBe(true);
    }
    const manifest = JSON.parse(readFileSync(path, "utf8")) as {
      schema: string;
      rev: string;
      steps: Record<string, { expression: { source: string } }>;
      files: { steps: string[]; stepGlobs: string[] };
      bindings?: Record<string, Record<string, { step: string | null }>>;
    };
    expect(manifest.schema).toBe("autometa.project/v1");
    expect(basename(files[0] as string)).toMatch(new RegExp(`^${manifest.rev}-[0-9a-f]{16}\\.json$`, "u"));
    expect(Object.values(manifest.steps).map((step) => step.expression.source)).toEqual(["the worker reads the project"]);
    expect(manifest.files.steps).toEqual(["steps/orders.steps.ts"]);
    expect(manifest.files.stepGlobs).toEqual(["steps/**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}"]);
    // The preflight's plan is in it too: each feature's step lines, bound to the definition each runs.
    const [id] = Object.keys(manifest.steps);
    const recorded = Object.values(manifest.bindings ?? {});
    expect(recorded.length).toBeGreaterThan(0);
    for (const lines of recorded) {
      expect(Object.values(lines).map((binding) => binding.step)).toEqual(Array(Object.keys(lines).length).fill(id));
    }
  }, 120_000);

  it("writes a static manifest under --no-preflight, which imports no step file in the CLI", async () => {
    const result = await runFeatures({ cwd: dir, preflight: false });

    expect(result.exitCode).toBe(0);
    const files = manifests();
    expect(files).toHaveLength(1);
    const manifest = JSON.parse(readFileSync(join(cache, "manifests", files[0] as string), "utf8")) as {
      definitions: boolean;
      steps: object;
      bindings?: unknown;
    };
    expect(manifest.definitions).toBe(false);
    expect(manifest.steps).toEqual({});
    // Nothing was matched, so nothing is recorded: a worker matches for itself.
    expect(manifest.bindings).toBeUndefined();
    for (const worker of seen()) {
      expect(worker.definitions).toBe(false);
    }
  }, 120_000);

  it("fails a worker with AM1010 when a step file is added after the manifest was written", async () => {
    expect((await runFeatures({ cwd: dir })).exitCode).toBe(0);
    const [file] = manifests();
    const path = join(cache, "manifests", file as string);
    writeFileSync(trace, "");

    // A second run that reuses the first run's manifest, as a CI job that ran the workers later would.
    writeFileSync(join(dir, "steps", "late.steps.ts"), "export {};\n", "utf8");
    process.env.AUTOMETA_MANIFEST = path;
    const result = await runFeatures({ cwd: dir });

    expect(result.exitCode).not.toBe(0);
    expect(seen()).toEqual([]);
  }, 120_000);

  it("records the profile, tag filter and selection the run resolved", async () => {
    const result = await runFeatures({
      cwd: dir,
      environment: "staging",
      tags: "@smoke",
      patterns: ["features/orders.feature"],
    });

    expect(result.exitCode).toBe(0);
    // Only the @smoke scenario runs, so one worker reports.
    const [worker, ...rest] = seen();
    expect(rest).toEqual([]);
    expect(worker).toMatchObject({
      source: "manifest",
      profile: "staging",
      tagFilter: "@smoke",
      selection: { tags: "@smoke", paths: ["features/orders.feature"] },
    });
  }, 120_000);

  it("writes one manifest per profile and selection, so runs never overwrite each other's", async () => {
    await runFeatures({ cwd: dir });
    await runFeatures({ cwd: dir, environment: "staging" });
    await runFeatures({ cwd: dir });

    // The third run is the first again: the same project, the same file.
    expect(manifests()).toHaveLength(2);
    expect(seen().map((worker) => worker.profile)).toEqual(["default", "default", "staging", "staging", "default", "default"]);
  }, 180_000);

  it("leaves an AUTOMETA_MANIFEST the user set alone: the workers read theirs and the CLI writes none", async () => {
    // A manifest for the other profile, written the way a CI job might ahead of time.
    const own = join(dir, "ci", "manifests");
    const loaded = await loadProject({ cwd: dir, profile: "staging", env: {}, features: false });
    const ownPath = writeManifest(resolveLoadedProject(loaded), { cacheDir: join(dir, "ci") });
    expect(dirname(dirname(ownPath))).toBe(own);
    process.env.AUTOMETA_MANIFEST = ownPath;

    const result = await runFeatures({ cwd: dir });

    expect(result.exitCode).toBe(0);
    expect(manifests()).toEqual([]);
    for (const worker of seen()) {
      expect(worker.manifest).toBe(ownPath);
      expect(worker.profile).toBe("staging");
    }
  }, 120_000);

  it("fails the run with AM1011 when the manifest the user named does not exist, because the workers read it", async () => {
    process.env.AUTOMETA_MANIFEST = join(dir, "ci", "missing.json");

    const result = await runFeatures({ cwd: dir });

    expect(result.exitCode).not.toBe(0);
    expect(seen()).toEqual([]);
    expect(manifests()).toEqual([]);
  }, 120_000);
});
