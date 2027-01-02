import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import { ExecutorConfigSchema, PartialExecutorConfigSchema } from "../packages/config/src/schema";

import {
  checkConfigDocs,
  checkSchemaKeys,
  readConfigKeys,
  readSchemaKeyPaths,
  readSections,
  repoConfigDocs,
  type Problem,
} from "./config-docs";
import { checkSurface, collectExamples, compileExamples, exampleFiles, readSurface, repoConfigSurface } from "./config-surface";
import { PERF_STAGED } from "./perf-staged";

// The root has no zod of its own: the fixtures use the one the config package does.
const { z } = createRequire(join(dirname(fileURLToPath(import.meta.url)), "../packages/config/package.json"))(
  "zod"
) as typeof import("zod");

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
        message: "has a stray @b in its comment: TypeScript starts a tag at an @ after a space, so write each tag name as its own code span (`@slow` and not `@wip`), never a whole expression",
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

describe("a key with a union of names", () => {
  const described = (text: string) =>
    fixture(`/** ${text} Default: "tea".
     * @example
     * cups: "tea"
     * @see ${ADDRESS}#cafe */ cups?: "tea" | "coffee" | undefined;`);

  it("has to name every member", () => {
    expect(run(described("What is poured."), page)).toEqual([
      { path: "cups", message: 'its description never names the member "coffee"' },
    ]);
    expect(run(described("`coffee` is stronger."), page)).toEqual([]);
  });
});

describe("the surface of a function", () => {
  const surface = (source: string) => {
    const entryFile = join(scratch, `surface-${(counter += 1)}.ts`);
    writeFileSync(entryFile, source);
    return readSurface({ entryFile, root: "make", optionTypes: new Set(["Options"]) });
  };

  it("asks for a comment on everything the signature reaches, and more of functions and options", () => {
    const entries = surface(`
      type Unit = "a" | "b";
      interface Options { unit?: Unit }
      class Made { private hidden = 1; readonly shown = 2; use(options: Options): void {} }
      export const make = (input: (made: Made) => void): Made => new Made();
    `);
    expect(checkSurface(entries).map((problem) => `${problem.path}: ${problem.message}`).sort()).toEqual(
      [
        "make: has no TSDoc description",
        "Made: has no TSDoc description",
        "Made.shown: has no TSDoc description",
        "Made.use: has no TSDoc description",
        "Options: has no TSDoc description",
        "Options.unit: has no TSDoc description",
        "Unit: has no TSDoc description",
      ].sort()
    );
  });

  it("wants a default, an example and a link of an option", () => {
    const entries = surface(`
      /** Options. */
      interface Options {
        /** A size. */
        size?: number;
      }
      /** Makes.
       * @example make({})
       * @see https://docs.example */
      export const make = (options: Options): void => {};
    `);
    expect(checkSurface(entries).map((problem) => `${problem.path}: ${problem.message}`)).toEqual([
      "Options.size: its description does not say what it defaults to",
      "Options.size: has no @example",
      "Options.size: has no @see",
    ]);
  });
});

describe("examples", () => {
  const { paths } = repoConfigSurface(repoRoot);
  const compile = (code: string) => compileExamples([{ name: "x", code }], repoRoot, paths);

  it("are wrapped by the key they start with", () => {
    expect(exampleFiles(`test: { retries: 1 }`)[0]).toContain("default: { roots:");
    expect(exampleFiles(`environments: { ci: {} }`)[0]).toContain("default: { roots:");
    expect(exampleFiles(`modules: ["menu"]`)[0]).toContain("groups:");
    expect(exampleFiles(`config.resolve();`)[0]).toContain("declare const config");
    expect(exampleFiles(`// autometa.config.ts\nevents: []\n\n// a/b.ts\nimport x from "y";`)).toHaveLength(2);
  });

  it("fail when a key is misspelt, a value is the wrong type, or the statement names nothing", () => {
    expect(compile(`test: { retries: 1 }`)).toEqual([]);
    expect(compile(`test: { retrys: 1 }`)[0]?.message).toContain("retrys");
    expect(compile(`environments: { ci: { test: { retries: "1" } } }`)).toHaveLength(1);
    expect(compile(`config.resolv();`)[0]?.message).toContain("resolv");
  }, 120_000);
});

describe("readSchemaKeyPaths", () => {
  it("names a key the way the type walk does: through optional, default, effects, arrays, records, unions and lazies", () => {
    const Node: import("zod").ZodType = z.lazy(() =>
      z.union([z.string(), z.object({ name: z.string(), children: z.array(Node).optional() })])
    );
    const schema = z
      .object({
        cups: z.number().optional(),
        shelf: z.record(z.object({ sku: z.string(), tags: z.array(z.object({ label: z.string() })).default([]) })).optional(),
        tree: Node.optional(),
        size: z.union([z.number(), z.tuple([z.number(), z.string()]), z.object({ value: z.number() })]).optional(),
        open: z.object({ a: z.string() }).catchall(z.string()).optional(),
      })
      .superRefine(() => undefined)
      .transform((value) => value);
    expect([...readSchemaKeyPaths(schema)].sort()).toEqual(
      [
        "cups",
        "open",
        "open.a",
        "shelf",
        "shelf.<name>.sku",
        "shelf.<name>.tags",
        "shelf.<name>.tags[].label",
        "size",
        "size.value",
        "tree",
        "tree.children",
        "tree.name",
      ].sort()
    );
  });
});

describe("checkSchemaKeys", () => {
  const types = (member: string, profile = "Partial<Cafe>") => {
    const entryFile = join(scratch, `schema-${(counter += 1)}.ts`);
    writeFileSync(
      entryFile,
      `interface Cafe {\n  ${member}\n}\nexport interface ConfigDefinitionInput { default: Cafe; environments?: Record<string, ${profile} | undefined>; environment?: () => void }`
    );
    return readConfigKeys({ entryFile, rootType: "ConfigDefinitionInput" });
  };
  const cups = "/** Cups. Default: 1. */ cups?: number;";
  const both = z.object({ cups: z.number().optional() });

  it("accepts schemas whose keys are the types' keys, on the default and on the profile", () => {
    expect(checkSchemaKeys({ keys: types(cups), executor: both, partial: both })).toEqual([]);
  });

  it("flags a key the schema has and the documented types do not, which the type match cannot see when it is optional", () => {
    const schema = z.object({ cups: z.number().optional(), milk: z.string().optional() });
    expect(checkSchemaKeys({ keys: types(cups), executor: schema, partial: both })).toEqual([
      { path: "milk", message: "is a key of the schema, but the documented input types have no such key" },
    ]);
    expect(checkSchemaKeys({ keys: types(cups), executor: both, partial: schema })).toEqual([
      { path: "milk", message: "is a key of the schema, but the documented input types have no such key (where a profile writes it)" },
    ]);
  });

  it("flags a key the documented types have and the schema does not, so a comment cannot describe a key that does nothing", () => {
    const withMilk = types(`${cups}\n  /** Milk. Default: none. */ milk?: string;`);
    expect(checkSchemaKeys({ keys: withMilk, executor: both, partial: both })).toEqual([
      { path: "milk", message: "is a key of the documented input types, but the schema has no such key" },
      { path: "milk", message: "is a key of the documented input types, but the schema has no such key (where a profile writes it)" },
    ]);
  });

  it("flags a nested key on either side", () => {
    const nested = types("shelf?: { sku: string; extra?: string };");
    const schema = z.object({ shelf: z.object({ sku: z.string(), other: z.string().optional() }).optional() });
    expect(checkSchemaKeys({ keys: nested, executor: schema, partial: schema }).map((p) => `${p.path}: ${p.message}`)).toEqual([
      "shelf.other: is a key of the schema, but the documented input types have no such key",
      "shelf.extra: is a key of the documented input types, but the schema has no such key",
      "shelf.other: is a key of the schema, but the documented input types have no such key (where a profile writes it)",
      "shelf.extra: is a key of the documented input types, but the schema has no such key (where a profile writes it)",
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

  it("reads a free name the page spells out (`<metric>`) as the `<name>` a key's path has", () => {
    const [section] = readSections("## Perf\n\n`perf.thresholds.scenarios.<scenario>.<metric>.below`\n");
    expect(section?.mentions.has("perf.thresholds.scenarios.<name>.<name>.below")).toBe(true);
  });
});

describe("defineConfig's documentation (D-184)", () => {
  it("is complete for every key of the config, and the reference page says the same", () => {
    const { keys, page: reference } = repoConfigDocs(repoRoot);
    expect(keys.keys.length).toBeGreaterThan(40);
    // A perf key with no row yet is staged, not missing (D-227): the command PR documents it.
    const problems = checkConfigDocs({ keys, page: reference }).filter((problem) => !PERF_STAGED.has(problem.path));
    expect(problems.map((problem) => `${problem.path}: ${problem.message}`)).toEqual([]);
  }, 120_000);

  it("documents defineConfig itself, and every type, member and method it reaches", () => {
    const { surface } = repoConfigSurface(repoRoot);
    expect(surface.map((entry) => entry.name)).toEqual(
      expect.arrayContaining([
        "defineConfig",
        "Config.resolve",
        "EnvironmentSelector.defaultTo",
        "ResolveOptions.environment",
        "ResolvedConfig.config",
        "BuildHookContext.outDir",
        "TimeUnit",
      ])
    );
    const problems = checkSurface(surface);
    expect(problems.map((problem) => `${problem.path}: ${problem.message}`)).toEqual([]);
  }, 120_000);

  it("has examples that all compile", () => {
    const { surface, paths } = repoConfigSurface(repoRoot);
    const examples = collectExamples(surface, repoConfigDocs(repoRoot).keys);
    expect(examples.length).toBeGreaterThan(40);
    const problems = compileExamples(examples, repoRoot, paths);
    expect(problems.map((problem) => `${problem.path}: ${problem.message}`)).toEqual([]);
  }, 120_000);

  it("has the same keys in the schemas as in the written-out input types, at every depth", () => {
    const { keys } = repoConfigDocs(repoRoot);
    const problems = checkSchemaKeys({ keys, executor: ExecutorConfigSchema, partial: PartialExecutorConfigSchema });
    expect(problems.map((problem) => `${problem.path}: ${problem.message}`)).toEqual([]);
  }, 120_000);
});
