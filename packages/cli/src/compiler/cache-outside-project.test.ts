import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import * as esbuild from "esbuild";

import { importUrl } from "../loaders/import-url";
import { loadModule } from "../loaders/module-loader";

import { compileModules } from "./module-compiler";
import { projectExternals } from "./project-externals";

type Loaders = Record<string, () => Promise<Record<string, unknown>>>;

/**
 * A project whose dependencies live in its own node_modules, and a cache folder that does not: what
 * `AUTOMETA_CACHE_DIR=$(mktemp -d)` gives. Bare imports the bundle leaves external must still resolve
 * from the project, not from where the cache folder happens to be.
 */
describe("a cache folder outside the project", () => {
  let root: string;
  let project: string;
  let cacheDir: string;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "autometa-outside-")));
    project = join(root, "project");
    cacheDir = join(root, "elsewhere", "cache");
    mkdirSync(join(project, "node_modules", "@autometa", "fake"), { recursive: true });
    mkdirSync(join(project, "node_modules", "plain-dep"), { recursive: true });
    writeFileSync(
      join(project, "node_modules", "@autometa", "fake", "package.json"),
      JSON.stringify({ name: "@autometa/fake", version: "1.0.0", main: "index.js", exports: { ".": { import: "./index.mjs", require: "./index.js" } } })
    );
    writeFileSync(join(project, "node_modules", "@autometa", "fake", "index.js"), `module.exports = { origin: "fake-cjs" };\n`);
    writeFileSync(join(project, "node_modules", "@autometa", "fake", "index.mjs"), `export const origin = "fake-esm";\n`);
    writeFileSync(join(project, "node_modules", "plain-dep", "package.json"), JSON.stringify({ name: "plain-dep", version: "1.0.0", main: "index.js" }));
    writeFileSync(join(project, "node_modules", "plain-dep", "index.js"), `module.exports = { origin: "plain" };\n`);
    mkdirSync(join(project, "steps"), { recursive: true });
    writeFileSync(
      join(project, "steps", "a.ts"),
      `import { origin } from "@autometa/fake";\nimport plain from "plain-dep";\nexport const seen = [origin, (plain as { origin: string }).origin];\n`
    );
    writeFileSync(join(project, "autometa.config.ts"), `import { origin } from "@autometa/fake";\nexport default { origin };\n`);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("loads a config that imports a package of the project", async () => {
    const loaded = (await loadModule(join(project, "autometa.config.ts"), { cwd: project, cacheDir })) as {
      default: { default?: { origin: string }; origin?: string };
    };
    expect(loaded.default.default?.origin ?? loaded.default.origin).toBe("fake-cjs");
  });

  for (const format of ["cjs", "esm"] as const) {
    it(`loads a ${format} bundle whose external imports are the project's packages`, async () => {
      const result = await compileModules([join(project, "steps", "a.ts")], {
        cwd: project,
        cacheDir,
        lazy: true,
        builder: { format, external: ["plain-dep"] },
      });
      const bundle = (await import(importUrl(result.bundlePath))) as { loaders?: Loaders; default?: Loaders };
      const loaders = (bundle.loaders ?? bundle.default) as Loaders;
      const exported = await (loaders[join(project, "steps", "a.ts").replace(/\\/gu, "/")] as () => Promise<{ seen: string[] }>)();
      expect(exported.seen).toEqual([format === "esm" ? "fake-esm" : "fake-cjs", "plain"]);
    });
  }
});

/**
 * A package that is a different file for `import` and for `require`. An external import keeps the kind it
 * was written with, so each must resolve the way Node would resolve that kind, whatever the bundle's format.
 */
describe("an external package with a different entry for import and for require", () => {
  let root: string;
  let project: string;
  let dual: string;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "autometa-dual-")));
    project = join(root, "project");
    dual = join(project, "node_modules", "@autometa", "dual");
    mkdirSync(dual, { recursive: true });
    writeFileSync(
      join(dual, "package.json"),
      JSON.stringify({ name: "@autometa/dual", version: "1.0.0", exports: { ".": { import: "./entry.mjs", require: "./entry.cjs" } } })
    );
    writeFileSync(join(dual, "entry.cjs"), `module.exports = { origin: "require" };\n`);
    writeFileSync(join(dual, "entry.mjs"), `export const origin = "import";\n`);
    mkdirSync(join(project, "steps"), { recursive: true });
    writeFileSync(
      join(project, "steps", "a.ts"),
      `declare const require: (id: string) => { origin: string };
export const viaRequire = require("@autometa/dual").origin;
export const viaImport = import("@autometa/dual").then((loaded) => (loaded as { origin: string }).origin);
`
    );
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const bundleText = async (format: "cjs" | "esm"): Promise<string> => {
    const result = await esbuild.build({
      absWorkingDir: project,
      entryPoints: [join(project, "steps", "a.ts")],
      bundle: true,
      write: false,
      format,
      platform: "node",
      logLevel: "silent",
      ...projectExternals(["@autometa/*"], format),
    });
    return (result.outputFiles?.[0] as { text: string }).text;
  };

  it("names a dynamic import by a file URL, whatever the platform, and a require by a path", async () => {
    const text = await bundleText("cjs");
    expect(text).toContain(`import(${JSON.stringify(pathToFileURL(join(dual, "entry.mjs")).href)})`);
    expect(text).toContain(`require(${JSON.stringify(join(dual, "entry.cjs"))})`);
  });

  it("gives a CommonJS bundle the import entry for a dynamic import and the require entry for a require", async () => {
    const result = await compileModules([join(project, "steps", "a.ts")], {
      cwd: project,
      cacheDir: join(root, "elsewhere", "cache"),
      lazy: true,
      builder: { format: "cjs" },
    });
    const bundle = (await import(importUrl(result.bundlePath))) as { loaders?: Loaders; default?: Loaders };
    const loaders = (bundle.loaders ?? bundle.default) as Loaders;
    const exported = (await (loaders[join(project, "steps", "a.ts").replace(/\\/gu, "/")] as () => Promise<{
      viaRequire: string;
      viaImport: Promise<string>;
    }>)()) as { viaRequire: string; viaImport: Promise<string> };
    expect(exported.viaRequire).toBe("require");
    expect(await exported.viaImport).toBe("import");
  });
});

/**
 * Node ignores the `module` condition and the `module` field, which esbuild reads for a bundler. An
 * external import must load what Node would have loaded, or a package could run twice, as two copies.
 */
describe("an external package that also has entries for bundlers", () => {
  let root: string;
  let project: string;

  const packageFile = (name: string, files: Record<string, string>): void => {
    const folder = join(project, "node_modules", ...name.split("/"));
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(join(folder, ...file.split("/")).replace(/[\\/][^\\/]*$/u, ""), { recursive: true });
      writeFileSync(join(folder, ...file.split("/")), content);
    }
  };

  const urlOf = (name: string, file: string): string => pathToFileURL(join(project, "node_modules", ...name.split("/"), file)).href;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "autometa-bundler-")));
    project = join(root, "project");
    packageFile("@autometa/bundled", {
      "package.json": JSON.stringify({
        name: "@autometa/bundled",
        version: "1.0.0",
        exports: { ".": { module: "./bundler.mjs", import: "./node.mjs", require: "./node.cjs" }, "./features/*": { import: "./features/*.mjs" } },
      }),
      "bundler.mjs": `export const origin = "bundler";\n`,
      "node.mjs": `export const origin = "node-import";\n`,
      "node.cjs": `module.exports = { origin: "node-require" };\n`,
      "features/a.mjs": `export const origin = "feature-a";\n`,
    });
    packageFile("@autometa/fielded", {
      "package.json": JSON.stringify({ name: "@autometa/fielded", version: "1.0.0", main: "main.js", module: "module.mjs" }),
      "main.js": `exports.origin = "main";\n`,
      "module.mjs": `export const origin = "module-field";\n`,
    });
    mkdirSync(join(project, "steps"), { recursive: true });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const bundleText = async (source: string, format: "cjs" | "esm"): Promise<string> => {
    writeFileSync(join(project, "steps", "a.ts"), source);
    const result = await esbuild.build({
      absWorkingDir: project,
      entryPoints: [join(project, "steps", "a.ts")],
      bundle: true,
      write: false,
      format,
      platform: "node",
      logLevel: "silent",
      ...projectExternals(["@autometa/*"], format),
    });
    return (result.outputFiles?.[0] as { text: string }).text;
  };

  it("names the import entry, not the module entry, for a static import in an ES module bundle", async () => {
    const text = await bundleText(`import { origin } from "@autometa/bundled";\nexport const seen = origin;\n`, "esm");
    expect(text).toContain(JSON.stringify(urlOf("@autometa/bundled", "node.mjs")));
    expect(text).not.toContain("bundler.mjs");
  });

  it("names the import entry for a dynamic import in a CommonJS bundle", async () => {
    const text = await bundleText(`export const seen = import("@autometa/bundled");\n`, "cjs");
    expect(text).toContain(JSON.stringify(urlOf("@autometa/bundled", "node.mjs")));
    expect(text).not.toContain("bundler.mjs");
  });

  it("follows a subpath pattern of the exports map", async () => {
    const text = await bundleText(`export const seen = import("@autometa/bundled/features/a");\n`, "cjs");
    expect(text).toContain(JSON.stringify(urlOf("@autometa/bundled", "features/a.mjs")));
  });

  it("uses the main field and ignores the module field of a package with no exports map", async () => {
    const text = await bundleText(`export const seen = import("@autometa/fielded");\n`, "cjs");
    expect(text).toContain(JSON.stringify(urlOf("@autometa/fielded", "main.js")));
  });

  it("loads the import entry from a CommonJS bundle's dynamic import", async () => {
    writeFileSync(join(project, "steps", "a.ts"), `export const seen = import("@autometa/bundled").then((loaded) => (loaded as { origin: string }).origin);\n`);
    const result = await compileModules([join(project, "steps", "a.ts")], {
      cwd: project,
      cacheDir: join(root, "cache"),
      lazy: true,
      builder: { format: "cjs" },
    });
    const bundle = (await import(importUrl(result.bundlePath))) as { loaders?: Loaders; default?: Loaders };
    const loaders = (bundle.loaders ?? bundle.default) as Loaders;
    const exported = (await (loaders[join(project, "steps", "a.ts").replace(/\\/gu, "/")] as () => Promise<{ seen: Promise<string> }>)()) as {
      seen: Promise<string>;
    };
    expect(await exported.seen).toBe("node-import");
  });
});

