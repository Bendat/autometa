import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

const pureDir = join(__dirname, "..", "pure");

describe("the pure core", () => {
  const sources = readdirSync(pureDir)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => [name, readFileSync(join(pureDir, name), "utf8")] as const);

  // `@autometa/errors` imports nothing and uses no Node module: the diagnostic shape and the error base the pure core shares.
  it.each(sources)("%s imports no Node module and no other part of the package", (_name, source) => {
    const specifiers = Array.from(source.matchAll(/(?:from|import)\s+["']([^"']+)["']/gu)).map((match) => match[1]);
    for (const specifier of specifiers) {
      expect(specifier, `unexpected import "${specifier}"`).toMatch(/^(?:\.\/|@autometa\/errors$|@cucumber\/(?:tag|cucumber)-expressions$)/u);
    }
  });
});

describe("the runtime and loading code", () => {
  // The planner imports @cucumber/cucumber-expressions. A bundle that reaches it through the "pure"
  // barrel keeps a bare import of that package even when it never plans, and loading it in a Playwright
  // worker on Node 20 broke step matching there. So code that is not about planning uses "pure/core".
  const srcDir = join(__dirname, "..");
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        return ["__tests__", "pure", "testing"].includes(entry.name) ? [] : walk(path);
      }
      return entry.name.endsWith(".ts") ? [path] : [];
    });
  const files = walk(srcDir)
    .map((path) => relative(srcDir, path))
    .filter((name) => name !== "index.ts");

  it.each(files)("%s does not import the planner through the pure barrel", (name) => {
    const source = readFileSync(join(srcDir, name), "utf8");
    const specifiers = Array.from(source.matchAll(/(?:from|import)\s+["']([^"']+)["']/gu)).map((match) => match[1]);
    for (const specifier of specifiers) {
      expect(specifier, `"${specifier}" pulls in the planner; import "pure/core" instead`).not.toMatch(/(?:^|\/)pure(?:\/index)?$/u);
    }
  });
});
