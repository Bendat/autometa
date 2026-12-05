import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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
