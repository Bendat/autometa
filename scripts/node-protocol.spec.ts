import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * The `node:` prefix of the built-in imports in a built package is what tsup 7 left it: the `.js` (ES module) files
 * keep the prefix their source wrote, and the `.cjs` files drop it. tsup 8 strips the prefix from every format by
 * default (`removeNodeProtocol`), which would change what a user installs without a word in a changelog. The base tsup
 * config turns that off for the ES module output, and this reads the built files of every package that was built (CI
 * builds before it tests) to say so if it ever changes.
 */
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const packagesDir = join(repoRoot, "packages");

const BUILTINS = new Set(builtinModules.filter((name) => !name.startsWith("_") && !name.includes("/")));
const SKIPPED_DIRS = new Set(["node_modules", "dist", "coverage", ".turbo"]);
const SOURCE_FILE = /\.[cm]?tsx?$/;
const TEST_SOURCE = /\.(?:test|spec|test-d)\.[cm]?tsx?$/;
const ESM_FILE = /\.m?js$/;
const CJS_FILE = /\.cjs$/;
const IMPORT_OF_BUILTIN = /(?:\bfrom\s*|\brequire\(\s*|\bimport\(\s*)(["'])(node:)?([a-z_]+)\1/g;
/** A call of `require`: the `.cjs` files also hold the source of generated files, which are free to say `from "node:url"`. */
const REQUIRE_OF_BUILTIN = /\brequire\(\s*(["'])(node:)?([a-z_]+)\1/g;

function walk(dir: string, accept: (file: string) => boolean): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir).sort()) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (!SKIPPED_DIRS.has(entry)) found.push(...walk(path, accept));
    } else if (accept(path)) {
      found.push(path);
    }
  }
  return found;
}

function importsOf(
  text: string,
  pattern: RegExp = IMPORT_OF_BUILTIN
): { readonly prefixed: Set<string>; readonly bare: Set<string> } {
  const prefixed = new Set<string>();
  const bare = new Set<string>();
  for (const match of text.matchAll(pattern)) {
    const name = match[3] as string;
    if (!BUILTINS.has(name)) continue;
    (match[2] ? prefixed : bare).add(name);
  }
  return { prefixed, bare };
}

describe("the built packages write the node: prefix of their built-in imports as tsup 7 did", () => {
  const built = readdirSync(packagesDir)
    .filter((name) => existsSync(join(packagesDir, name, "src")) && existsSync(join(packagesDir, name, "dist")))
    .sort();

  it.skipIf(built.length === 0)("finds built packages (CI builds before it tests)", () => {
    expect(built.length).toBeGreaterThan(0);
  });

  it.each(built)("%s", (name) => {
    const source = walk(join(packagesDir, name, "src"), (file) => SOURCE_FILE.test(file) && !TEST_SOURCE.test(file));
    const bareInSource = new Set<string>();
    for (const file of source) {
      for (const used of importsOf(readFileSync(file, "utf8")).bare) bareInSource.add(used);
    }

    const stripped: string[] = [];
    for (const file of walk(join(packagesDir, name, "dist"), (path) => ESM_FILE.test(path))) {
      for (const used of importsOf(readFileSync(file, "utf8")).bare) {
        if (!bareInSource.has(used)) stripped.push(`${file.slice(packagesDir.length + 1)}: ${used}`);
      }
    }
    expect(stripped, "ES module files keep node: where the source wrote it").toEqual([]);

    const prefixed: string[] = [];
    for (const file of walk(join(packagesDir, name, "dist"), (path) => CJS_FILE.test(path))) {
      for (const used of importsOf(readFileSync(file, "utf8"), REQUIRE_OF_BUILTIN).prefixed) prefixed.push(`${file.slice(packagesDir.length + 1)}: ${used}`);
    }
    expect(prefixed, "CommonJS files drop the node: prefix").toEqual([]);
  });
});
