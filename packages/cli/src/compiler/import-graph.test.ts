import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { Metafile } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildImportGraph, importGraphFromEdges, importGraphFromMetafile } from "./import-graph";

/** A metafile with the shape esbuild writes: input paths from the working folder, what each imports. */
const metafile = (inputs: Record<string, readonly string[]>): Metafile => ({
  inputs: Object.fromEntries(
    Object.entries(inputs).map(([file, imports]) => [
      file,
      {
        bytes: 1,
        imports: imports.map((path) => ({ path, kind: "import-statement" as const })),
      },
    ])
  ),
  outputs: {},
});

describe("importGraphFromMetafile", () => {
  it("names every file that imports a file, directly or through others", () => {
    const graph = importGraphFromMetafile(
      metafile({
        "src/steps/orders.steps.ts": ["src/helpers/prices.ts"],
        "src/steps/bills.steps.ts": ["src/helpers/totals.ts"],
        "src/helpers/prices.ts": ["src/helpers/money.ts"],
        "src/helpers/totals.ts": ["src/helpers/money.ts"],
        "src/helpers/money.ts": [],
      }),
      "/project"
    );

    expect(graph.importersOf("src/helpers/prices.ts")).toEqual(["src/steps/orders.steps.ts"]);
    expect(graph.importersOf("src/helpers/money.ts")).toEqual([
      "src/helpers/prices.ts",
      "src/helpers/totals.ts",
      "src/steps/bills.steps.ts",
      "src/steps/orders.steps.ts",
    ]);
    expect(graph.importersOf("src/steps/orders.steps.ts")).toEqual([]);
  });

  it("knows nothing about a file the bundle does not hold", () => {
    const graph = importGraphFromMetafile(metafile({ "src/a.ts": [] }), "/project");
    expect(graph.has("src/a.ts")).toBe(true);
    expect(graph.has("src/unused.ts")).toBe(false);
    expect(graph.importersOf("src/unused.ts")).toEqual([]);
  });

  it("survives a cycle, and does not name a file as its own importer", () => {
    const graph = importGraphFromMetafile(metafile({ "a.ts": ["b.ts"], "b.ts": ["a.ts"] }), "/project");
    expect(graph.importersOf("a.ts")).toEqual(["b.ts"]);
    expect(graph.importersOf("b.ts")).toEqual(["a.ts"]);
  });

  it("reads input paths from outside the project as relative paths with forward slashes", () => {
    const graph = importGraphFromMetafile(metafile({ "../shared/util.ts": [], "src/a.ts": ["../shared/util.ts"] }), "/project");
    expect(graph.importersOf("../shared/util.ts")).toEqual(["src/a.ts"]);
  });
});

describe("what a file imports, directly or through others", () => {
  const graph = importGraphFromMetafile(
    metafile({
      "src/steps/orders.steps.ts": ["src/helpers/prices.ts", "src/helpers/hooks.ts"],
      "src/helpers/prices.ts": ["src/helpers/money.ts"],
      "src/helpers/hooks.ts": [],
      "src/helpers/money.ts": [],
    }),
    "/project"
  );

  it("names every file a file reaches through its imports, sorted, and never the file itself", () => {
    expect(graph.importsOf("src/steps/orders.steps.ts")).toEqual(["src/helpers/hooks.ts", "src/helpers/money.ts", "src/helpers/prices.ts"]);
    expect(graph.importsOf("src/helpers/money.ts")).toEqual([]);
    expect(graph.importsOf("src/unused.ts")).toEqual([]);
  });

  it("survives a cycle", () => {
    const cycle = importGraphFromMetafile(metafile({ "a.ts": ["b.ts"], "b.ts": ["a.ts"] }), "/project");
    expect(cycle.importsOf("a.ts")).toEqual(["b.ts"]);
  });

  it("lists the direct imports of every file that has any, to keep between runs", () => {
    expect(graph.edges()).toEqual({
      "src/helpers/prices.ts": ["src/helpers/money.ts"],
      "src/steps/orders.steps.ts": ["src/helpers/hooks.ts", "src/helpers/prices.ts"],
    });
  });

  it("answers the same from the listed edges as from the bundle, importers included", () => {
    const again = importGraphFromEdges(graph.edges());

    expect(again.importsOf("src/steps/orders.steps.ts")).toEqual(graph.importsOf("src/steps/orders.steps.ts"));
    expect(again.importersOf("src/helpers/money.ts")).toEqual(graph.importersOf("src/helpers/money.ts"));
    expect(again.edges()).toEqual(graph.edges());
  });
});

describe("buildImportGraph", () => {
  let dir = "";

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "autometa-import-graph-"));
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const write = (file: string, text: string): string => {
    const target = join(dir, ...file.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text, "utf8");
    return target;
  };

  it("bundles the files and reads who imports whom, without writing anything", async () => {
    const orders = write("src/steps/orders.steps.ts", `import { price } from "../helpers/prices";\nexport const total = price;\n`);
    const bills = write("src/steps/bills.steps.ts", `export const bill = 1;\n`);
    write("src/helpers/prices.ts", `import { money } from "./money";\nexport const price = money;\n`);
    write("src/helpers/money.ts", `export const money = 1;\n`);
    write("src/helpers/orphan.ts", `export const orphan = 1;\n`);

    const graph = await buildImportGraph([orders, bills], { projectRoot: dir });

    expect(graph?.importersOf("src/helpers/money.ts")).toEqual(["src/helpers/prices.ts", "src/steps/orders.steps.ts"]);
    expect(graph?.importersOf("src/helpers/prices.ts")).toEqual(["src/steps/orders.steps.ts"]);
    expect(graph?.has("src/helpers/orphan.ts")).toBe(false);
  });

  it("leaves packages to node: an import it leaves external is not in the graph", async () => {
    const entry = write("src/steps/external.steps.ts", `import { Given } from "@autometa/suite-tree";\nexport { Given };\n`);
    const graph = await buildImportGraph([entry], { projectRoot: dir });
    expect(graph?.has("@autometa/suite-tree")).toBe(false);
    expect(graph?.has("src/steps/external.steps.ts")).toBe(true);
  });

  it("builds when two entry files would write the same output name (steps/foo.ts and steps/foo.js)", async () => {
    const ts = write("steps/foo.ts", `import { shared } from "../helpers/shared";\nexport const a = shared;\n`);
    const js = write("steps/foo.js", `exports.b = 1;\n`);
    write("helpers/shared.ts", `export const shared = 1;\n`);
    const graph = await buildImportGraph([ts, js], { projectRoot: dir });
    expect(graph?.importersOf("helpers/shared.ts")).toEqual(["steps/foo.ts"]);
  });

  it("answers nothing when the files do not compile, so the caller can fall back", async () => {
    const entry = write("src/steps/broken.steps.ts", `export const = ;\n`);
    expect(await buildImportGraph([entry], { projectRoot: dir })).toBeUndefined();
  });
});
