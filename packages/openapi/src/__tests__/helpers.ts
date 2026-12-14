import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

export const fixturesDir = resolve(dirname(fileURLToPath(import.meta.url)), "fixtures");

export const fixture = (name: string): string => resolve(fixturesDir, name);

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname as dirnameOf, join } from "node:path";

import { afterEach } from "vitest";

/**
 * Writes files into a fresh temporary folder, removed after the test, and returns the folder.
 * Keys are relative paths, so `{ "a/b.yaml": "..." }` makes the folder `a` too.
 */
export const useTempFiles = (): ((files: Record<string, string>) => string) => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  return (files) => {
    const dir = mkdtempSync(join(tmpdir(), "openapi-test-"));
    dirs.push(dir);
    for (const [name, text] of Object.entries(files)) {
      const path = join(dir, name);
      mkdirSync(dirnameOf(path), { recursive: true });
      writeFileSync(path, text);
    }
    return dir;
  };
};

export const MINIMAL = "openapi: 3.0.3\ninfo: {title: t, version: '1'}\n";

/** A text file with `\n` line endings, whatever the checkout turned them into (Windows can add `\r`). */
export const readText = (path: string): string => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * Compiles TypeScript files in strict mode, with this package's source standing in for
 * `@autometa/openapi` (and for its `@autometa/autometa/openapi` subpaths), and returns the problems found in those files, one line each.
 */
export const compileProblems = (
  roots: readonly string[],
  extra: { readonly baseUrl: string; readonly paths: Record<string, string[]> } = { baseUrl: packageDir, paths: {} }
): string[] => {
  const program = ts.createProgram([...roots], {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2020,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.NodeJs,
    resolveJsonModule: true,
    esModuleInterop: true,
    skipLibCheck: true,
    types: ["node"],
    typeRoots: [join(packageDir, "node_modules", "@types")],
    baseUrl: extra.baseUrl,
    paths: {
      "@autometa/openapi": [join(packageDir, "src/index.ts")],
      "@autometa/openapi/generate": [join(packageDir, "src/generate/index.ts")],
      "@autometa/openapi/runner": [join(packageDir, "src/runner/index.ts")],
      "@autometa/autometa/openapi": [join(packageDir, "src/index.ts")],
      "@autometa/autometa/openapi/generate": [join(packageDir, "src/generate/index.ts")],
      "@autometa/autometa/openapi/runner": [join(packageDir, "src/runner/index.ts")],
      ...extra.paths,
    },
  });
  // TypeScript reports paths with `/` even on Windows, so compare in that form.
  const wanted = new Set(roots.map((root) => root.split("\\").join("/")));
  return ts
    .getPreEmitDiagnostics(program)
    .filter((diagnostic) => diagnostic.file === undefined || wanted.has(diagnostic.file.fileName))
    .map((diagnostic) => {
      const line = diagnostic.file && diagnostic.start !== undefined ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1 : 0;
      return `${diagnostic.file?.fileName ?? ""}:${line}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`;
    });
};
