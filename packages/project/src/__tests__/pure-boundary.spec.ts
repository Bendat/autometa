import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const pureDir = join(__dirname, "..", "pure");

describe("the pure core", () => {
  const sources = readdirSync(pureDir)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => [name, readFileSync(join(pureDir, name), "utf8")] as const);

  it.each(sources)("%s imports no Node module and no other part of the package", (_name, source) => {
    const specifiers = Array.from(source.matchAll(/(?:from|import)\s+["']([^"']+)["']/gu)).map((match) => match[1]);
    for (const specifier of specifiers) {
      expect(specifier, `unexpected import "${specifier}"`).toMatch(/^(?:\.\/|@cucumber\/(?:tag|cucumber)-expressions$)/u);
    }
  });
});
