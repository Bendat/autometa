import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { importUrl } from "../loaders/import-url";
import { loadModule } from "../loaders/module-loader";

import { ensureProjectModulesReachable, ModuleCacheLinkError, nodeModulesFrom } from "./module-cache-link";
import { compileModules } from "./module-compiler";

type Loaders = Record<string, () => Promise<Record<string, unknown>>>;

/**
 * A project whose dependencies live in its own node_modules, and a cache folder that does not: what
 * `AUTOMETA_CACHE_DIR=$(mktemp -d)` gives. The packages a bundle leaves out are imported by name when it
 * runs, so Node must find the project's copy of them, exactly as it would from the project.
 */
describe("a cache folder outside the project", () => {
  let root: string;
  let project: string;
  let cache: string;

  const file = (path: string, content: string): void => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  const pkg = (name: string, manifest: object, files: Record<string, string>): void => {
    const folder = join(project, "node_modules", ...name.split("/"));
    file(join(folder, "package.json"), JSON.stringify({ name, version: "1.0.0", ...manifest }));
    for (const [relative, content] of Object.entries(files)) {
      file(join(folder, relative), content);
    }
  };
  const step = (source: string): string => {
    const path = join(project, "steps", "a.ts");
    file(path, source);
    return path;
  };
  const keyOf = (path: string): string => path.replace(/\\/gu, "/");

  /** Compiles a step file into the cache folder outside the project, and returns the bundle. */
  const compile = async (source: string, format: "cjs" | "esm", external: string[] = []) =>
    compileModules([step(source)], { cwd: project, cacheDir: cache, lazy: true, builder: { format, external } });

  /** Runs the bundle in a Node process of its own, as the CLI does, and returns what the step file exported. */
  const runInNode = (bundlePath: string, format: "cjs" | "esm", flags: string[] = []): { requireEntry?: string; importEntry?: string } => {
    const entry = JSON.stringify(keyOf(join(project, "steps", "a.ts")));
    const code =
      format === "cjs"
        ? `const b = require(${JSON.stringify(bundlePath)}); const l = b.loaders ?? b.default; l[${entry}]().then(async (m) => console.log(JSON.stringify({ requireEntry: m.viaRequire, importEntry: await m.viaImport })));`
        : `const b = await import(${JSON.stringify(pathToFileURL(bundlePath).href)}); const l = b.loaders ?? b.default; const m = await l[${entry}](); console.log(JSON.stringify({ importEntry: m.viaImport }));`;
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.NODE_PATH;
    delete env.NODE_OPTIONS;
    const output = execFileSync(process.execPath, [...flags, ...(format === "esm" ? ["--input-type=module"] : []), "-e", code], { cwd: root, env, encoding: "utf8" });
    return JSON.parse(output.trim().split("\n").pop() as string) as { requireEntry?: string; importEntry?: string };
  };

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "autometa-outside-")));
    project = join(root, "project");
    cache = join(root, "elsewhere", "cache");
    pkg("@autometa/fake", { exports: { ".": { import: "./index.mjs", require: "./index.js" } } }, {
      "index.js": `module.exports = { origin: "fake-cjs" };\n`,
      "index.mjs": `export const origin = "fake-esm";\n`,
    });
    pkg("plain-dep", { main: "index.js" }, { "index.js": `module.exports = { origin: "plain" };\n` });
    file(join(project, "autometa.config.ts"), `import { origin } from "@autometa/fake";\nexport default { origin };\n`);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("loads a config that imports a package of the project", async () => {
    const loaded = (await loadModule(join(project, "autometa.config.ts"), { cwd: project, cacheDir: cache })) as {
      default: { default?: { origin: string }; origin?: string };
    };
    expect(loaded.default.default?.origin ?? loaded.default.origin).toBe("fake-cjs");
  });

  it("gives two projects that share one cache folder each its own compiled config and its own packages", async () => {
    const other = join(root, "other");
    file(join(other, "node_modules", "@autometa", "fake", "package.json"), JSON.stringify({ name: "@autometa/fake", main: "index.js" }));
    file(join(other, "node_modules", "@autometa", "fake", "index.js"), `exports.origin = "other-fake";\n`);
    file(join(other, "autometa.config.ts"), `import { origin } from "@autometa/fake";\nexport default { origin };\n`);
    const read = async (dir: string): Promise<string | undefined> => {
      const loaded = (await loadModule(join(dir, "autometa.config.ts"), { cwd: dir, cacheDir: cache })) as {
        default: { default?: { origin: string }; origin?: string };
      };
      return loaded.default.default?.origin ?? loaded.default.origin;
    };
    const [mine, theirs] = await Promise.all([read(project), read(other)]);
    expect([mine, theirs]).toEqual(["fake-cjs", "other-fake"]);
  });

  for (const format of ["cjs", "esm"] as const) {
    it(`loads a ${format} bundle whose external imports are the project's packages`, async () => {
      const result = await compile(
        `import { origin } from "@autometa/fake";\nimport plain from "plain-dep";\nexport const seen = [origin, (plain as { origin: string }).origin];\n`,
        format,
        ["plain-dep"]
      );
      const bundle = (await import(importUrl(result.bundlePath))) as { loaders?: Loaders; default?: Loaders };
      const loaders = (bundle.loaders ?? bundle.default) as Loaders;
      const exported = await (loaders[keyOf(join(project, "steps", "a.ts"))] as () => Promise<{ seen: string[] }>)();
      expect(exported.seen).toEqual([format === "esm" ? "fake-esm" : "fake-cjs", "plain"]);
    });
  }

  describe("what Node gives when the bundle runs", () => {
    it("gives a require the require entry and an import() the import entry, as it does from the project", async () => {
      pkg("@autometa/dual", { exports: { ".": { import: "./entry.mjs", require: "./entry.cjs" } } }, {
        "entry.cjs": `module.exports = { origin: "require" };\n`,
        "entry.mjs": `export const origin = "import";\n`,
      });
      const result = await compile(
        `declare const require: (id: string) => { origin: string };
export const viaRequire = require("@autometa/dual").origin;
export const viaImport = import("@autometa/dual").then((loaded) => (loaded as { origin: string }).origin);
`,
        "cjs"
      );
      expect(runInNode(result.bundlePath, "cjs")).toEqual({ requireEntry: "require", importEntry: "import" });
    });

    it("ignores the module condition of a package, in a CommonJS bundle's import() and an ES module bundle", async () => {
      pkg("@autometa/bundled", { exports: { ".": { module: "./bundler.mjs", import: "./node.mjs", require: "./node.cjs" } } }, {
        "bundler.mjs": `export const origin = "bundler";\n`,
        "node.mjs": `export const origin = "node-import";\n`,
        "node.cjs": `module.exports = { origin: "node-require" };\n`,
      });
      const cjs = await compile(`export const viaImport = import("@autometa/bundled").then((loaded) => (loaded as { origin: string }).origin);\n`, "cjs");
      expect(runInNode(cjs.bundlePath, "cjs").importEntry).toBe("node-import");
      const esm = await compile(`import { origin } from "@autometa/bundled";\nexport const viaImport = origin;\n`, "esm");
      expect(runInNode(esm.bundlePath, "esm").importEntry).toBe("node-import");
    });

    it("picks the longer pattern of an exports map and the main field, which is what Node does", async () => {
      pkg("@autometa/patterns", { exports: { "./features/*": "./generic/*.mjs", "./features/*.js": "./specific/*.mjs" } }, {
        "generic/a.js.mjs": `export const origin = "generic";\n`,
        "specific/a.mjs": `export const origin = "specific";\n`,
      });
      pkg("@autometa/fielded", { main: "main.js", module: "module.mjs" }, {
        "main.js": `exports.origin = "main";\n`,
        "module.mjs": `export const origin = "module-field";\n`,
      });
      const result = await compile(
        `export const viaImport = Promise.all([import("@autometa/patterns/features/a.js"), import("@autometa/fielded")]).then(([p, f]) => (p as { origin: string }).origin + "," + (f as { default: { origin: string } }).default.origin);\n`,
        "cjs"
      );
      expect(runInNode(result.bundlePath, "cjs").importEntry).toBe("specific,main");
    });

    it("honours a --conditions flag the process is started with, at run time", async () => {
      pkg("@autometa/conditional", { exports: { ".": { development: "./dev.mjs", default: "./prod.mjs" } } }, {
        "dev.mjs": `export const origin = "development";\n`,
        "prod.mjs": `export const origin = "production";\n`,
      });
      const result = await compile(`export const viaImport = import("@autometa/conditional").then((loaded) => (loaded as { origin: string }).origin);\n`, "cjs");
      expect(runInNode(result.bundlePath, "cjs").importEntry).toBe("production");
      expect(runInNode(result.bundlePath, "cjs", ["--conditions=development"]).importEntry).toBe("development");
    });
  });

  describe("the link to the project's packages", () => {
    it("sits in the run's own folder, and removing the run's folder leaves the project's packages alone", async () => {
      const result = await compile(`export const seen = 1;\n`, "cjs");
      const link = join(result.outDir, "node_modules");
      expect(lstatSync(link).isSymbolicLink()).toBe(true);
      expect(realpathSync(link)).toBe(join(project, "node_modules"));
      await result.dispose();
      expect(existsSync(result.outDir)).toBe(false);
      expect(existsSync(join(project, "node_modules", "@autometa", "fake", "package.json"))).toBe(true);
    });

    it("is not made in the default cache folder, which is inside the project's node_modules", async () => {
      const result = await compileModules([step(`export const seen = 1;\n`)], {
        cwd: project,
        cacheDir: join(project, "node_modules", ".cache", "autometa"),
        lazy: true,
      });
      expect(existsSync(join(result.outDir, "node_modules"))).toBe(false);
    });

    it("is not made when a node_modules above the cache folder is the project's", async () => {
      const result = await compileModules([step(`export const seen = 1;\n`)], { cwd: project, cacheDir: join(project, ".autometa-cache"), lazy: true });
      expect(existsSync(join(result.outDir, "node_modules"))).toBe(false);
    });

    it("is the nearest node_modules at or above the project root, as the default cache folder uses", () => {
      const nested = join(project, "sub", "deeper");
      mkdirSync(nested, { recursive: true });
      expect(nodeModulesFrom(nested)[0]).toBe(join(project, "node_modules"));
      expect(nodeModulesFrom(join(root, "elsewhere"))).toEqual([]);
    });

    it("is made once however many runs ask at the same moment, and leaves a link to the same place alone", async () => {
      const folder = join(root, "folder");
      mkdirSync(folder, { recursive: true });
      await Promise.all(Array.from({ length: 8 }, () => ensureProjectModulesReachable(folder, project)));
      expect(realpathSync(join(folder, "node_modules"))).toBe(join(project, "node_modules"));
      await expect(ensureProjectModulesReachable(folder, project)).resolves.toBe(folder);
    });

    it("refuses, with AM1023, to replace a node_modules folder or a link to somewhere else", async () => {
      const real = join(root, "real");
      mkdirSync(join(real, "node_modules"), { recursive: true });
      await expect(ensureProjectModulesReachable(real, project)).rejects.toMatchObject({ code: "AM1023", exitCode: 2 });
      await expect(ensureProjectModulesReachable(real, project)).rejects.toBeInstanceOf(ModuleCacheLinkError);
      const linked = join(root, "linked");
      mkdirSync(join(root, "stranger"), { recursive: true });
      mkdirSync(linked, { recursive: true });
      symlinkSync(join(root, "stranger"), join(linked, "node_modules"), "junction");
      await expect(ensureProjectModulesReachable(linked, project)).rejects.toMatchObject({ code: "AM1023" });
      expect(lstatSync(join(linked, "node_modules")).isSymbolicLink()).toBe(true);
      expect(realpathSync(join(linked, "node_modules"))).toBe(join(root, "stranger"));
    });
  });

  describe("a project that also takes packages from a node_modules above its own", () => {
    let workspace: string;
    let app: string;

    const install = (modules: string, name: string, origin: string): void => {
      const folder = join(modules, ...name.split("/"));
      file(join(folder, "package.json"), JSON.stringify({ name, version: "1.0.0", main: "index.js" }));
      file(join(folder, "index.js"), `exports.origin = ${JSON.stringify(origin)};\n`);
    };
    const CONFIG = `import { origin as above } from "@autometa/above";
import { origin as both } from "@autometa/both";
export default { seen: [above, both] };
`;
    const readConfig = async (): Promise<string[] | undefined> => {
      const loaded = (await loadModule(join(app, "autometa.config.ts"), { cwd: app, cacheDir: cache })) as {
        default: { default?: { seen: string[] }; seen?: string[] };
      };
      return loaded.default.default?.seen ?? loaded.default.seen;
    };

    beforeEach(() => {
      workspace = join(root, "workspace");
      app = join(workspace, "app");
      install(join(workspace, "node_modules"), "@autometa/above", "above");
      install(join(workspace, "node_modules"), "@autometa/both", "farther");
      install(join(app, "node_modules"), "@autometa/both", "nearer");
      file(join(app, "autometa.config.ts"), CONFIG);
    });

    it("loads a config that imports from both, and takes the nearer copy of a package, as Node does from the project", async () => {
      await expect(readConfig()).resolves.toEqual(["above", "nearer"]);
    });

    it("loads it again, and many times at once, with the links the first load made still there", async () => {
      await readConfig();
      await expect(readConfig()).resolves.toEqual(["above", "nearer"]);
      await expect(Promise.all(Array.from({ length: 8 }, readConfig))).resolves.toHaveLength(8);
    });

    it("loads it again once a node_modules appears above the cache folder", async () => {
      await readConfig();
      // The cache folder now sees the workspace's packages by itself, so fewer links are needed than the first time.
      symlinkSync(join(workspace, "node_modules"), join(root, "elsewhere", "node_modules"), "junction");
      await expect(readConfig()).resolves.toEqual(["above", "nearer"]);
    });

    for (const format of ["cjs", "esm"] as const) {
      it(`loads a ${format} bundle that imports from both`, async () => {
        const source = join(app, "steps", "a.ts");
        file(source, `import { origin as above } from "@autometa/above";\nimport { origin as both } from "@autometa/both";\nexport const seen = [above, both];\n`);
        const result = await compileModules([source], { cwd: app, cacheDir: cache, lazy: true, builder: { format } });
        const bundle = (await import(importUrl(result.bundlePath))) as { loaders?: Loaders; default?: Loaders };
        const loaders = (bundle.loaders ?? bundle.default) as Loaders;
        const exported = await (loaders[keyOf(source)] as () => Promise<{ seen: string[] }>)();
        expect(exported.seen).toEqual(["above", "nearer"]);
        await result.dispose();
        expect(existsSync(result.outDir)).toBe(false);
        expect(existsSync(join(app, "node_modules", "@autometa", "both", "index.js"))).toBe(true);
        expect(existsSync(join(workspace, "node_modules", "@autometa", "above", "index.js"))).toBe(true);
      });
    }

    it("compiles the config again, without AM1023, once a node_modules appears above the project", async () => {
      rmSync(join(workspace, "node_modules"), { recursive: true, force: true });
      file(join(app, "autometa.config.ts"), `import { origin } from "@autometa/both";\nexport default { seen: [origin] };\n`);
      await expect(readConfig()).resolves.toEqual(["nearer"]);
      install(join(workspace, "node_modules"), "@autometa/above", "above");
      await expect(readConfig()).resolves.toEqual(["nearer"]);
    });
  });

  describe("the bundle's source map", () => {
    /** The files the bundle says it was made from, read as a stack frame is: from where Node loads the bundle. */
    const sourcesOf = (bundlePath: string): string[] => {
      const loadedFrom = realpathSync(bundlePath);
      const encoded = readFileSync(loadedFrom, "utf8").split("sourceMappingURL=data:application/json;base64,").pop() as string;
      const map = JSON.parse(Buffer.from(encoded.trim(), "base64").toString("utf8")) as { sources: string[] };
      return map.sources.map((source) => resolve(dirname(loadedFrom), source));
    };

    it("names the step file when the cache folder is reached through a link", async () => {
      const behind = join(root, "behind", "a", "link");
      mkdirSync(behind, { recursive: true });
      cache = join(root, "linked-cache");
      symlinkSync(behind, cache, "junction");
      const result = await compile(`export const seen = 1;\n`, "cjs");
      expect(sourcesOf(result.bundlePath)).toContain(join(project, "steps", "a.ts"));
    });

    it("names the step file when the project's node_modules is a link to another folder", async () => {
      const app = join(root, "app");
      const source = join(app, "steps", "a.ts");
      file(source, `export const seen = 1;\n`);
      symlinkSync(join(project, "node_modules"), join(app, "node_modules"), "junction");
      const result = await compileModules([source], { cwd: app, cacheDir: join(app, "node_modules", ".cache", "autometa"), lazy: true });
      expect(sourcesOf(result.bundlePath)).toContain(source);
    });
  });
});
