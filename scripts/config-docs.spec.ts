import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import { checkConfigDocs, readConfigKeys, readSections, repoConfigDocs, type Problem } from "./config-docs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const ADDRESS = "https://docs.example/config";

const scratch = mkdtempSync(join(tmpdir(), "config-docs-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
let counter = 0;

/** A tiny config type in a file of its own, and the reference page, checked together. */
function run(source: string, page: string): Problem[] {
  const entryFile = join(scratch, `fixture-${(counter += 1)}.ts`);
  writeFileSync(entryFile, source);
  const keys = readConfigKeys({ entryFile, rootType: "ConfigDefinitionInput" });
  return checkConfigDocs({ keys, page, pageAddress: ADDRESS });
}

const described = (see = `${ADDRESS}#cafe`) => `/**
     * How many cups a cafe pours at once. Default: 1.
     *
     * @example
     * cafe: { cups: 2 }
     *
     * @see ${see}
     */`;

const fixture = (member: string) => `
  interface Cafe {
    ${member}
  }
  export interface ConfigDefinitionInput {
    /** The cafe. Required.
     * @example
     * default: {}
     * @see ${ADDRESS}#cafe
     */
    default: Cafe;
    /** Profiles. Unset by default.
     * @example
     * environments: {}
     * @see ${ADDRESS}#cafe
     */
    environments?: Record<string, Partial<Cafe> | undefined>;
  }
`;

const page = "# Cafe\n\n## Cafe\n\n| Key | Meaning |\n| --- | --- |\n| `default` | x |\n| `environments` | x |\n| `cups` | How many. |\n";

describe("checkConfigDocs", () => {
  it("accepts a key with a description, a default, an example and a link to a section that names it", () => {
    expect(run(fixture(`${described()} cups?: number;`), page)).toEqual([]);
  });

  it("reports a gap once, not once for the default and again for the profile that shares its declaration", () => {
    expect(run(fixture("cups?: number;"), page)).toEqual([{ path: "cups", message: "has no TSDoc description" }]);
  });

  it("flags a description that never says its default", () => {
    const problems = run(
      fixture(`/**
        * How many cups.
        * @example
        * cafe: { cups: 2 }
        * @see ${ADDRESS}#cafe
        */ cups?: number;`),
      page
    );
    expect(problems.map((problem) => problem.message)).toEqual([expect.stringContaining("does not say what it defaults to")]);
  });

  it("flags a key with no example, and a key with no @see", () => {
    const noExample = run(fixture(`/** Cups. Default: 1.\n * @see ${ADDRESS}#cafe */ cups?: number;`), page);
    expect(noExample).toEqual([{ path: "cups", message: "has no @example" }]);
    const noSee = run(fixture("/** Cups. Default: 1.\n * @example\n * cups: 1 */ cups?: number;"), page);
    expect(noSee).toEqual([{ path: "cups", message: "has no @see" }]);
  });

  it("flags an @ in the middle of an example, which TypeScript reads as a tag of its own", () => {
    const problems = run(
      fixture(`/** Cups. Default: 1.
     * @example
     * cups: "@a or @b"
     * @see ${ADDRESS}#cafe */
    cups?: number;`),
      page
    );
    expect(problems).toEqual([
      {
        path: "cups",
        message: "has a stray @b in its comment: TypeScript starts a tag at an @ after a space, so put a tag expression in backticks",
      },
    ]);
  });

  it("flags an @see that is not the reference page, or names a heading the page does not have", () => {
    const elsewhere = run(fixture(described("https://elsewhere.example/page") + " cups?: number;"), page);
    expect(elsewhere[0]?.message).toContain("has no @see to the configuration reference");
    const missing = run(fixture(described(`${ADDRESS}#nowhere`) + " cups?: number;"), page);
    expect(missing).toEqual([{ path: "cups", message: 'its @see names "#nowhere", which is not a heading of the reference page' }]);
  });

  it("flags an @see whose section never writes the key", () => {
    const other = `${page}\n## Elsewhere\n\nNothing here.\n`;
    const problems = run(fixture(described(`${ADDRESS}#elsewhere`) + " cups?: number;"), other);
    expect(problems).toEqual([
      { path: "cups", message: 'its @see names "#elsewhere", but that section of the reference page never writes `cups`' },
    ]);
  });

  it("finds keys inside records, arrays and nested objects, and stops at a type that contains itself", () => {
    const entryFile = join(scratch, "nested.ts");
    writeFileSync(
      entryFile,
      `
      interface Node { name: string; children?: Node[] }
      interface Shop { orders?: Record<string, { total: number; lines: { sku: string }[] }>; tree?: Node }
      export interface ConfigDefinitionInput { default: Shop; environments?: Record<string, Partial<Shop> | undefined>; environment?: (selector: unknown) => void }
      `
    );
    const { keys, open } = readConfigKeys({ entryFile, rootType: "ConfigDefinitionInput" });
    expect(keys.map((key) => key.path).sort()).toEqual(
      [
        "default",
        "environment",
        "environments",
        "orders",
        "orders.<name>.lines[].sku",
        "orders.<name>.lines",
        "orders.<name>.total",
        "tree",
        "tree.children",
        "tree.name",
      ].sort()
    );
    expect(open.has("orders.<name>")).toBe(true);
  });

  it("flags a row of the page that names a key the config does not have", () => {
    const stale = `${page}| \`cups.size\` | gone |\n`;
    expect(run(fixture(`${described()} cups?: number;`), stale)).toEqual([
      { path: "cups.size", message: "is a row of the reference page, but the config has no such key" },
    ]);
  });
});

describe("readSections", () => {
  it("gives each heading Docusaurus's anchor and the inline code under it, fenced blocks left out", () => {
    const sections = readSections("# A\n\n## `test.timeout` rules\n\nUse `test.timeout`.\n\n```ts\n`not.this`\n```\n\n## B\n\n`other`\n");
    expect(sections.map((section) => section.anchor)).toEqual(["a", "testtimeout-rules", "b"]);
    expect([...(sections[1]?.mentions ?? [])]).toEqual(["test.timeout rules", "test.timeout"]);
    expect(sections[0]?.mentions.has("other")).toBe(true);
  });
});

describe("defineConfig's documentation (D-184)", () => {
  it("is complete for every key of the config, and the reference page says the same", () => {
    const { keys, page: reference } = repoConfigDocs(repoRoot);
    expect(keys.keys.length).toBeGreaterThan(40);
    const problems = checkConfigDocs({ keys, page: reference });
    expect(problems.map((problem) => `${problem.path}: ${problem.message}`)).toEqual([]);
  }, 120_000);
});
