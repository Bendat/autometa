import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { importUrl } from "../loaders/import-url";
import { loadModule } from "../loaders/module-loader";

import { compileModules } from "./module-compiler";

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
