import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { SourceMap } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * The source maps of the built packages lead back to the right lines. What a user installs is `dist`, and a code
 * frame, a step definition's `file:line`, a hook's call site and the stack of an error are all read through those maps,
 * so a map that is off by a few lines names a neighbouring line (SM1). The base tsup config used to set
 * `treeshake: true`; Rollup's re-render of the bundle that enables writes maps that are off by tens of lines.
 *
 * For every built package this takes the exported functions, classes and constants it declares at the top level of
 * its source, finds each one in its built files, maps the position of the name through the file's own source map, and
 * expects the source file and the line of the declaration. It is skipped for a package that was not built (CI builds
 * before it tests).
 */
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const packagesDir = join(repoRoot, "packages");

const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", "coverage", "legacy", "__tests__", "__test__", "test", "tests", ".turbo"]);
const SOURCE_FILE = /\.[cm]?tsx?$/;
const IGNORED_SOURCE = /\.(?:test|spec|test-d|d)\.[cm]?tsx?$/;
const BUILT_FILE = /\.(?:js|cjs|mjs)$/;

/** How many declarations are checked in each built file (spread over the source files that hold them). */
const SAMPLES_PER_FILE = 12;

interface Declaration {
  readonly name: string;
  /** The source file, absolute. */
  readonly file: string;
  /** One-based line of the declaration. */
  readonly line: number;
}

const DECLARATION =
  /^export\s+(?:declare\s+)?(?:(?:async\s+)?function\s*\*?\s*|(?:abstract\s+)?class\s+|const\s+)([A-Za-z_$][\w$]*)/;

function walk(dir: string, accept: (file: string) => boolean, skip: (name: string) => boolean = () => false): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir).sort()) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (!skip(entry)) found.push(...walk(path, accept, skip));
    } else if (accept(path)) {
      found.push(path);
    }
  }
  return found;
}

/** Any top-level declaration, exported or not: a name declared twice in a package is ambiguous in its bundle. */
const ANY_DECLARATION = /^(?:export\s+)?(?:declare\s+)?(?:(?:async\s+)?function\s*\*?\s*|(?:abstract\s+)?class\s+|(?:const|let|var)\s+)([A-Za-z_$][\w$]*)/;

/**
 * The exported top-level declarations of a package's source whose name is declared once in the package. Lines inside
 * a multi-line template literal are not declarations: some specs keep the source of a fixture project in one, and a
 * built file maps all of a template literal to its first line.
 */
function declarationsOf(packageDir: string): Declaration[] {
  const srcDir = join(packageDir, "src");
  if (!existsSync(srcDir)) return [];
  const exported: Declaration[] = [];
  const counts = new Map<string, number>();
  for (const file of walk(srcDir, (path) => SOURCE_FILE.test(path) && !IGNORED_SOURCE.test(path), (name) => SKIPPED_DIRS.has(name))) {
    let insideTemplate = false;
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((text, index) => {
        const any = insideTemplate ? null : ANY_DECLARATION.exec(text);
        if (any) counts.set(any[1]!, (counts.get(any[1]!) ?? 0) + 1);
        const match = insideTemplate ? null : DECLARATION.exec(text);
        if (match) exported.push({ name: match[1]!, file, line: index + 1 });
        const ticks = text.replace(/\\./g, "").split("`").length - 1;
        if (ticks % 2 === 1) insideTemplate = !insideTemplate;
      });
  }
  return exported.filter((declaration) => counts.get(declaration.name) === 1);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The zero-based line and column of the name where the built file declares it at its top level; `undefined` if absent or not unique. */
function locate(lines: readonly string[], name: string): { line: number; column: number } | undefined {
  const n = escapeRegExp(name);
  const top = new RegExp(
    `^(?:export\\s+)?(?:(?:async\\s+)?function\\s*\\*?\\s*${n}\\s*\\(|(?:var|let|const)\\s+${n}\\s*=|class\\s+${n}\\b)`,
  );
  const hits: number[] = [];
  lines.forEach((text, index) => {
    if (top.test(text)) hits.push(index);
  });
  if (hits.length !== 1) return undefined;
  const text = lines[hits[0]!]!;
  return { line: hits[0]!, column: text.search(new RegExp(`(?<![\\w$])${n}(?![\\w$])`)) };
}

/** Picks up to `limit` entries spread evenly across the list. */
function spread<T>(items: readonly T[], limit: number): T[] {
  if (items.length <= limit) return [...items];
  return Array.from({ length: limit }, (_, index) => items[Math.floor((index * items.length) / limit)]!);
}

const packages = existsSync(packagesDir)
  ? readdirSync(packagesDir)
      .sort()
      .filter((name) => existsSync(join(packagesDir, name, "package.json")) && existsSync(join(packagesDir, name, "dist")))
  : [];

describe("the source maps of the built packages", () => {
  for (const name of packages) {
    const packageDir = join(packagesDir, name);
    const builtFiles = walk(join(packageDir, "dist"), (path) => BUILT_FILE.test(path) && existsSync(`${path}.map`), (dir) => dir === "__tests__");
    const declarations = declarationsOf(packageDir);

    it.skipIf(builtFiles.length === 0 || declarations.length === 0)(`${name}: names the right line of the source`, () => {
      const wrong: string[] = [];
      let checked = 0;
      for (const built of builtFiles) {
        const lines = readFileSync(built, "utf8").split("\n");
        const found = declarations.flatMap((declaration) => {
          const at = locate(lines, declaration.name);
          return at ? [{ declaration, at }] : [];
        });
        if (found.length === 0) continue;
        const map = new SourceMap(JSON.parse(readFileSync(`${built}.map`, "utf8")));
        for (const { declaration, at } of spread(found, SAMPLES_PER_FILE)) {
          const entry = map.findEntry(at.line, at.column) as { originalSource?: string; originalLine?: number };
          const where = `${relative(packageDir, built).split(sep).join("/")}:${at.line + 1}`;
          checked += 1;
          if (typeof entry.originalSource !== "string" || typeof entry.originalLine !== "number") {
            wrong.push(`${declaration.name} (${where}): no mapping`);
            continue;
          }
          const source = resolve(dirname(built), entry.originalSource);
          if (source !== declaration.file || entry.originalLine + 1 !== declaration.line) {
            wrong.push(
              `${declaration.name} (${where}) -> ${relative(packageDir, source).split(sep).join("/")}:${entry.originalLine + 1}, ` +
                `declared at ${relative(packageDir, declaration.file).split(sep).join("/")}:${declaration.line}`,
            );
          }
        }
      }
      expect(wrong).toEqual([]);
      expect(checked).toBeGreaterThan(0);
    });
  }
});
