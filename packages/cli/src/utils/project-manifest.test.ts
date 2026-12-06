import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { defineConfig } from "@autometa/config";
import { loadProject, projectCacheKey, resolveLoadedProject } from "@autometa/project";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { AM1013, prepareRunManifest } from "./project-manifest";

let base: string;

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), "autometa-run-manifest-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const write = (root: string, files: Record<string, string>): string => {
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return root;
};

const FEATURE = (name: string): string => `Feature: ${name}\n  Scenario: Only\n    Given a thing\n`;

const configSource = `export default {};\n`;

const project = (name: string) => {
  const root = write(join(base, name), {
    "autometa.config.ts": configSource,
    "features/orders.feature": FEATURE("Orders"),
    "features/billing/invoices.feature": FEATURE("Invoices"),
    "steps/orders.steps.ts": "throw new Error('the CLI must not import step files');\n",
  });
  const config = defineConfig({
    default: {
      runner: "vitest",
      roots: { features: ["features"], steps: ["steps"] },
      modules: {
        groups: { billing: { root: "features/billing", modules: ["invoices"] } },
      },
    },
    environments: { alt: { roots: { steps: ["steps/alt"] } } },
  });
  return { root, config, configPath: join(root, "autometa.config.ts"), cacheDir: join(root, ".cache") };
};

const readModel = (path: string | undefined) => JSON.parse(readFileSync(path as string, "utf8")) as {
  schema: string;
  rev: string;
  definitions?: boolean;
  profile?: { name: string; source: string };
  config: { data?: { test?: { tagFilter?: string } } };
  selection: { groups: string[]; modules: string[]; tags?: string; paths: string[] };
  steps: Record<string, unknown>;
  features: unknown[];
};

describe("prepareRunManifest", () => {
  it("writes a static manifest under the cache folder and returns its path", async () => {
    const { root, config, configPath, cacheDir } = project("written");
    const result = await prepareRunManifest({ cwd: root, projectRoot: root, config, configPath, cacheDir, env: {} });

    expect(result.status).toBe("written");
    expect(dirname(result.path)).toBe(join(cacheDir, "manifests", projectCacheKey(root)));
    expect(basename(result.path)).toMatch(new RegExp(`^${result.rev}-[0-9a-f]{16}\\.json$`, "u"));
    const manifest = readModel(result.path);
    expect(manifest.schema).toBe("autometa.project/v1");
    expect(manifest.rev).toBe(result.rev);
    // Static: the step file above throws if imported, and the manifest lists no steps.
    expect(manifest.definitions).toBe(false);
    expect(manifest.steps).toEqual({});
  });

  it("puts the manifest where the project package says the cache folder is, without --cache-dir", async () => {
    const { root, config, configPath } = project("default-cache");
    mkdirSync(join(root, "node_modules"));
    const result = await prepareRunManifest({ cwd: root, projectRoot: root, config, configPath, env: {} });

    expect(dirname(result.path as string)).toBe(join(root, "node_modules", ".cache", "autometa", "manifests", projectCacheKey(root)));
  });

  it("honours AUTOMETA_CACHE_DIR through the same rule", async () => {
    const { root, config, configPath } = project("env-cache");
    const result = await prepareRunManifest({
      cwd: root,
      projectRoot: root,
      config,
      configPath,
      env: { AUTOMETA_CACHE_DIR: "elsewhere" },
    });

    expect(dirname(result.path)).toBe(join(root, "elsewhere", "manifests", projectCacheKey(root)));
  });

  it("gives two checkouts with identical files their own manifests in one shared cache folder", async () => {
    const shared = join(base, "shared-cache");
    const first = project("checkout-a");
    const second = project("checkout-b");
    const env = { AUTOMETA_CACHE_DIR: shared };
    const a = await prepareRunManifest({ cwd: first.root, projectRoot: first.root, config: first.config, configPath: first.configPath, env });
    const b = await prepareRunManifest({ cwd: second.root, projectRoot: second.root, config: second.config, configPath: second.configPath, env });

    // The revision leaves the root out, so the two are the same revision...
    expect(a.rev).toBe(b.rev);
    // ...and must still be two files, each recording its own checkout.
    expect(a.path).not.toBe(b.path);
    expect(readdirSync(join(shared, "manifests")).sort()).toEqual([projectCacheKey(first.root), projectCacheKey(second.root)].sort());
    expect((readModel(a.path) as unknown as { root: string }).root).toBe(first.root);
    expect((readModel(b.path) as unknown as { root: string }).root).toBe(second.root);
  });

  it("writes the model a preflight resolved as a definitions manifest, without loading the project again", async () => {
    const { root, config, configPath, cacheDir } = project("from-preflight");
    // The project's own step file throws if it is imported, so a second load here would fail; the model
    // the preflight resolved is written as it is, and says it carries definitions.
    const loaded = await loadProject({ cwd: root, loaded: { config, path: configPath }, env: {}, features: false });
    const model = { ...resolveLoadedProject(loaded), definitions: true };
    const result = await prepareRunManifest({ cwd: root, projectRoot: root, config, configPath, cacheDir, env: {}, model });

    expect(result).toMatchObject({ status: "written", definitions: true, rev: model.rev });
    expect(readModel(result.path).definitions).toBe(true);
  });

  it("reports a static manifest as one without definitions", async () => {
    const { root, config, configPath, cacheDir } = project("static-flag");
    const result = await prepareRunManifest({ cwd: root, projectRoot: root, config, configPath, cacheDir, env: {} });
    expect(result.definitions).toBe(false);
  });

  it("prunes the project's manifests to the newest ten as it writes", async () => {
    const { root, config, configPath, cacheDir } = project("prune");
    const base = { cwd: root, projectRoot: root, config, configPath, cacheDir, env: {} };
    // Each selection is its own revision, so each run adds a file.
    for (let count = 0; count < 13; count += 1) {
      await prepareRunManifest({ ...base, patterns: [`features/run-${count}.feature`] });
    }
    const folder = join(cacheDir, "manifests", projectCacheKey(root));
    expect(readdirSync(folder).filter((name) => name.endsWith(".json"))).toHaveLength(10);
  });

  it("leaves a manifest the user already named alone: nothing is loaded or written", async () => {
    const { root, config, configPath, cacheDir } = project("user-manifest");
    const result = await prepareRunManifest({
      cwd: root,
      projectRoot: root,
      config,
      configPath,
      cacheDir,
      env: { AUTOMETA_MANIFEST: "ci/project.json" },
    });

    expect(result).toEqual({ status: "user", path: join(root, "ci", "project.json") });
    expect(existsSync(cacheDir)).toBe(false);
  });

  it("treats a blank AUTOMETA_MANIFEST as unset", async () => {
    const { root, config, configPath, cacheDir } = project("blank-manifest");
    const result = await prepareRunManifest({ cwd: root, projectRoot: root, config, configPath, cacheDir, env: { AUTOMETA_MANIFEST: "  " } });

    expect(result.status).toBe("written");
  });

  describe("what the manifest records", () => {
    it("records the profile the run selected, and gives each profile its own file", async () => {
      const { root, config, configPath, cacheDir } = project("profiles");
      const base = { cwd: root, projectRoot: root, config, configPath, cacheDir, env: {} };
      const standard = await prepareRunManifest(base);
      const alt = await prepareRunManifest({ ...base, environment: "alt" });

      expect(readModel(standard.path).profile).toMatchObject({ name: "default", source: "default" });
      expect(readModel(alt.path).profile).toMatchObject({ name: "alt", source: "flag" });
      expect(alt.profile).toBe("alt");
      expect(alt.path).not.toBe(standard.path);
      expect(readdirSync(join(cacheDir, "manifests", projectCacheKey(root))).sort()).toEqual(
        [basename(standard.path as string), basename(alt.path as string)].sort()
      );
      // The resolved config is the profile's, so a worker sees the same steps root the CLI resolved.
      expect(readModel(alt.path).config.data).toMatchObject({ roots: { steps: ["steps/alt"] } });
    });

    it("reads AUTOMETA_ENVIRONMENT like the runner does", async () => {
      const { root, config, configPath, cacheDir } = project("env-profile");
      const result = await prepareRunManifest({
        cwd: root,
        projectRoot: root,
        config,
        configPath,
        cacheDir,
        env: { AUTOMETA_ENVIRONMENT: "alt" },
      });

      expect(readModel(result.path).profile).toMatchObject({ name: "alt", source: "env-var" });
    });

    it("carries --tags into the resolved config and the selection", async () => {
      const { root, config, configPath, cacheDir } = project("tags");
      const result = await prepareRunManifest({
        cwd: root,
        projectRoot: root,
        config,
        configPath,
        cacheDir,
        env: {},
        tags: " @smoke ",
        effectiveTags: "@smoke",
      });

      const manifest = readModel(result.path);
      expect(manifest.config.data?.test?.tagFilter).toBe("@smoke");
      expect(manifest.selection.tags).toBe("@smoke");
    });

    it("records -g, -m and the paths typed on the command line, relative to the project root", async () => {
      const { root, config, configPath, cacheDir } = project("selection");
      const result = await prepareRunManifest({
        cwd: join(root, "features"),
        projectRoot: root,
        config,
        configPath,
        cacheDir,
        env: {},
        groups: ["billing"],
        patterns: ["orders.feature", "billing/**/*.feature"],
      });

      const { selection } = readModel(result.path);
      expect(selection.groups).toEqual(["billing"]);
      expect(selection.paths.sort()).toEqual(["features/billing/invoices.feature", "features/orders.feature"]);
    });

    it("gives two different selections two different files", async () => {
      const { root, config, configPath, cacheDir } = project("selection-rev");
      const base = { cwd: root, projectRoot: root, config, configPath, cacheDir, env: {} };
      const all = await prepareRunManifest(base);
      const one = await prepareRunManifest({ ...base, patterns: ["features/orders.feature"] });

      expect(one.rev).not.toBe(all.rev);
    });
  });

  it("warns with AM1013 and gives no path when the manifest cannot be written", async () => {
    const { root, config, configPath } = project("unwritable");
    // The cache "folder" is a file, so the manifests folder cannot be created under it.
    const cacheDir = join(root, "not-a-folder");
    writeFileSync(cacheDir, "", "utf8");
    const warn = vi.fn();

    const result = await prepareRunManifest({ cwd: root, projectRoot: root, config, configPath, cacheDir, env: {}, warn });

    expect(result).toEqual({ status: "failed" });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain(`${AM1013} warning: Could not write the project manifest`);
  });
});
