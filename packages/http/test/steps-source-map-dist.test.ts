import { existsSync, readFileSync } from "node:fs";
import { SourceMap } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * Where a technical step is, read from the built files (HX1). A failing step names its definition (`Step definition
 * file:line`) from the location the pack recorded, which is a position in the built file mapped through its source map.
 * A map that is off by even a few lines names a neighbouring `Then`, so for every step the pack registers in its built
 * entry the map must lead back to the source line that holds the same step text. Skipped where the package was not built
 * (CI builds before it tests).
 */
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(packageRoot, "dist");
const entries = ["index.js", "index.cjs"].map((name) => join(dist, "steps", name));
const built = entries.every((file) => existsSync(file) && existsSync(`${file}.map`));

const STEP_CALL = /\b(Given|When|Then)\((["`])((?:\\.|(?!\2).)*)\2/;

describe.skipIf(!built)("the source map of the built steps", () => {
  for (const entry of entries) {
    it(`maps each step of ${entry.split(/[\\/]/).slice(-2).join("/")} to the line that defines it`, () => {
      const lines = readFileSync(entry, "utf8").split("\n");
      const map = new SourceMap(JSON.parse(readFileSync(`${entry}.map`, "utf8")));
      const sources = new Map<string, string[]>();
      const wrong: string[] = [];
      let checked = 0;
      lines.forEach((text, index) => {
        const call = STEP_CALL.exec(text);
        if (!call) return;
        const found = map.findEntry(index, text.indexOf(call[0]));
        const source = (found as { originalSource?: string; originalLine?: number }).originalSource;
        const at = (found as { originalLine?: number }).originalLine;
        if (typeof source !== "string" || typeof at !== "number") {
          wrong.push(`${call[0]}: no mapping`);
          return;
        }
        const file = resolve(dirname(entry), source);
        if (!sources.has(file)) sources.set(file, readFileSync(file, "utf8").split("\n"));
        const original = sources.get(file)?.[at] ?? "";
        const same = STEP_CALL.exec(original);
        checked += 1;
        if (!same || same[3] !== call[3]) {
          wrong.push(`${call[0]} -> ${file.split(/[\\/]/).slice(-3).join("/")}:${at + 1}: ${original.trim().slice(0, 70)}`);
        }
      });
      expect(wrong).toEqual([]);
      expect(checked).toBeGreaterThanOrEqual(20);
    });
  }
});
