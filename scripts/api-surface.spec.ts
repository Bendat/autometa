import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { API_PACKAGES, checkApi, compileApiExamples, readApi, type ApiPackage } from "./api-surface";

const repoRoot = resolve(__dirname, "..");
const scratch = mkdtempSync(join(tmpdir(), "api-surface-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("the surface of a package", () => {
  const read = (source: string) => {
    const file = join(scratch, "index.ts");
    writeFileSync(file, source);
    const pack: ApiPackage = { entries: [{ file, prelude: "" }], calledTypes: new Set(["Cup"]) };
    return { pack, entries: readApi("cafe", pack, repoRoot) };
  };

  it("asks for a comment on exports and members, an example of functions and called methods, and a default of settings", () => {
    const { entries } = read(`
      export class Cup { private secret = 1; fill(): void {} }
      export function pour(): void {}
      /** Settings. */
      export interface PourOptions {
        /** How much. */
        size?: number;
        /** Milk. Default: none. */
        milk?: string;
      }
    `);
    expect(checkApi(entries).map((problem) => `${problem.path.split(" ")[0]}: ${problem.message}`).sort()).toEqual([
      "Cup.fill: has no @example",
      "Cup.fill: has no TSDoc description",
      "Cup: has no TSDoc description",
      "PourOptions.size: does not say what it defaults to",
      "pour: has no @example",
      "pour: has no TSDoc description",
    ]);
  });

  it("compiles the examples, fenced or not", () => {
    const { pack, entries } = read(`
      /**
       * Pours.
       * @example
       * \`\`\`ts
       * const cups: number = "two";
       * \`\`\`
       */
      export function pour(): void {}
    `);
    expect(compileApiExamples(entries, { cafe: pack }, repoRoot)).toHaveLength(1);
  });
});

describe.each(Object.entries(API_PACKAGES))("the documentation of @autometa/%s", (name, pack) => {
  const entries = readApi(name, pack, repoRoot);

  it("is complete for everything its entry points export", () => {
    expect(entries.length).toBeGreaterThan(50);
    expect(checkApi(entries)).toEqual([]);
  });

  it("has examples that all compile", { timeout: 60_000 }, () => {
    expect(compileApiExamples(entries, API_PACKAGES, repoRoot)).toEqual([]);
  });
});
