import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { importConditions, resolveAsNodeImport, userConditions } from "./node-resolve";

describe("resolveAsNodeImport", () => {
  let root: string;
  let nested: string;

  const pkg = (name: string, manifest: object, files: string[] = []): void => {
    const folder = join(root, "node_modules", ...name.split("/"));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "package.json"), JSON.stringify({ name, version: "1.0.0", ...manifest }));
    for (const file of files) {
      mkdirSync(join(folder, file, ".."), { recursive: true });
      writeFileSync(join(folder, file), "");
    }
  };
  const at = (name: string, file: string): string => join(root, "node_modules", ...name.split("/"), file);

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "autometa-node-resolve-")));
    nested = join(root, "a", "b");
    mkdirSync(nested, { recursive: true });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("walks up to the nearest node_modules that holds the package", () => {
    pkg("walker", { main: "main.js" }, ["main.js"]);
    expect(resolveAsNodeImport("walker", nested)).toBe(at("walker", "main.js"));
  });

  it("picks the first key of the exports map that is a condition, in the package's own order", () => {
    pkg("ordered", { exports: { ".": { module: "./m.mjs", browser: "./b.mjs", import: "./i.mjs", default: "./d.js" } } }, ["m.mjs", "b.mjs", "i.mjs", "d.js"]);
    expect(resolveAsNodeImport("ordered", nested)).toBe(at("ordered", "i.mjs"));
    expect(resolveAsNodeImport("ordered", nested, new Set(["default"]))).toBe(at("ordered", "d.js"));
  });

  it("reads nested conditions, arrays and a plain string for exports", () => {
    pkg("nest", { exports: { ".": { node: { import: "./n.mjs", require: "./n.cjs" }, default: "./d.js" } } }, ["n.mjs", "n.cjs", "d.js"]);
    pkg("array", { exports: ["not-a-target", "./ok.js"] }, ["ok.js"]);
    pkg("plain", { exports: "./p.js" }, ["p.js"]);
    expect(resolveAsNodeImport("nest", nested)).toBe(at("nest", "n.mjs"));
    expect(resolveAsNodeImport("plain", nested)).toBe(at("plain", "p.js"));
    expect(resolveAsNodeImport("array", nested)).toBe(at("array", "ok.js"));
  });

  it("resolves subpaths and subpath patterns, and refuses a subpath the map does not export", () => {
    pkg("subs", { exports: { ".": "./index.js", "./util": "./lib/util.js", "./features/*": "./f/*.js", "./features/special": "./f/special-case.js" } }, ["index.js", "lib/util.js", "f/a.js", "f/special-case.js"]);
    expect(resolveAsNodeImport("subs/util", nested)).toBe(at("subs", "lib/util.js"));
    expect(resolveAsNodeImport("subs/features/a", nested)).toBe(at("subs", "f/a.js"));
    expect(resolveAsNodeImport("subs/features/special", nested)).toBe(at("subs", "f/special-case.js"));
    expect(resolveAsNodeImport("subs/hidden", nested)).toBeUndefined();
  });

  it("resolves a scoped package", () => {
    pkg("@scope/name", { exports: { ".": { import: "./i.mjs" }, "./x": "./x.js" } }, ["i.mjs", "x.js"]);
    expect(resolveAsNodeImport("@scope/name", nested)).toBe(at("@scope/name", "i.mjs"));
    expect(resolveAsNodeImport("@scope/name/x", nested)).toBe(at("@scope/name", "x.js"));
  });

  it("uses main, with the extension and index fallbacks, and never the module field, without an exports map", () => {
    pkg("fielded", { main: "lib", module: "esm.mjs" }, ["lib/index.js", "esm.mjs"]);
    pkg("bare", {}, ["index.js"]);
    expect(resolveAsNodeImport("fielded", nested)).toBe(at("fielded", "lib/index.js"));
    expect(resolveAsNodeImport("bare", nested)).toBe(at("bare", "index.js"));
  });

  it("honours extra conditions, such as a --conditions flag", () => {
    pkg("custom", { exports: { ".": { development: "./dev.js", default: "./prod.js" } } }, ["dev.js", "prod.js"]);
    expect(resolveAsNodeImport("custom", nested, importConditions([]))).toBe(at("custom", "prod.js"));
    expect(resolveAsNodeImport("custom", nested, importConditions(["development"]))).toBe(at("custom", "dev.js"));
  });

  it("returns undefined for a package that is not there, a file that is missing and an unreadable manifest", () => {
    pkg("gone", { exports: "./nothing.js" });
    mkdirSync(join(root, "node_modules", "broken"), { recursive: true });
    writeFileSync(join(root, "node_modules", "broken", "package.json"), "{");
    expect(resolveAsNodeImport("absent", nested)).toBeUndefined();
    expect(resolveAsNodeImport("gone", nested)).toBeUndefined();
    expect(resolveAsNodeImport("broken", nested)).toBeUndefined();
  });

  it("names the real file of a linked package, as Node's loader does", () => {
    mkdirSync(join(root, "real"), { recursive: true });
    writeFileSync(join(root, "real", "package.json"), JSON.stringify({ name: "linked", exports: "./i.js" }));
    writeFileSync(join(root, "real", "i.js"), "");
    mkdirSync(join(root, "node_modules"), { recursive: true });
    symlinkSync(join(root, "real"), join(root, "node_modules", "linked"), "junction");
    expect(resolveAsNodeImport("linked", nested)).toBe(join(root, "real", "i.js"));
  });
});

describe("importConditions", () => {
  it("is Node's conditions and never the bundler's `module`", () => {
    const conditions = importConditions([]);
    for (const wanted of ["node", "import", "default"]) {
      expect(conditions.has(wanted)).toBe(true);
    }
    expect(conditions.has("module")).toBe(false);
    expect(conditions.has("require")).toBe(false);
  });
});

describe("userConditions", () => {
  it("reads --conditions and -C from the arguments and from NODE_OPTIONS, in each spelling", () => {
    expect(userConditions(["--conditions=a", "--conditions", "b", "-C", "c", "-C=d", "--other"], "--conditions=e -C f")).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
      "f",
    ]);
    expect(userConditions([], undefined)).toEqual([]);
  });
});
