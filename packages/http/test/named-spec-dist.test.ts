import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

/**
 * A client given its spec by name loads `@autometa/openapi` when the first call needs it (D-175). That has to work in each
 * module system a host uses: ES modules (the standalone runtime, Vitest, Playwright's ESM mode), CommonJS (Jest and
 * Playwright's CommonJS mode), and CommonJS inside a vm sandbox that refuses `import()`, which is how Jest runs a project's
 * files and the packages they load. The built files are run in a Node process of their own, as a project loads them.
 * Skipped where the packages were not built (CI builds before it tests).
 */
const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const openapiDist = join(dist, "..", "..", "openapi", "dist", "index.js");
const built = existsSync(join(dist, "index.js")) && existsSync(join(dist, "index.cjs")) && existsSync(openapiDist);

const folder = mkdtempSync(join(tmpdir(), "http-named-spec-dist-"));
writeFileSync(
  join(folder, "cafe.yaml"),
  "openapi: 3.0.3\ninfo: { title: Cafe, version: 1.0.0 }\npaths:\n  /menu:\n    get:\n      operationId: listMenu\n      responses: { '200': { description: The menu } }\n"
);
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** What every child does once it holds the package as `main`: record a project with one spec, and resolve a client's spec by its name. */
const probe = `
  sharedState("@autometa/project/root", 2, "probe").set({ root: ${JSON.stringify(folder)}, openapiSpecs: { cafe: { source: "cafe.yaml" } } });
  (async () => {
    const http = main.HTTP.create({ spec: "cafe" });
    const spec = await http.resolveSpec();
    console.log(JSON.stringify({ name: spec.name, operations: spec.operations.map((operation) => operation.id), sandboxRefusesImport: await refusesImport() }));
  })().catch((error) => { console.log(JSON.stringify({ failed: error.message })); process.exitCode = 1; });
`;

/** CommonJS as Jest runs it: every file compiled as a vm script with no callback for `import()`, so `import()` is refused. */
const sandboxed = `
  const vm = require("node:vm");
  const fs = require("node:fs");
  const path = require("node:path");
  const { createRequire } = require("node:module");
  const loaded = new Map();
  const load = (file) => {
    if (loaded.has(file)) return loaded.get(file).exports;
    const module = { exports: {} };
    loaded.set(file, module);
    const outside = createRequire(file);
    const inside = (id) => (id.startsWith(".") ? load(outside.resolve(id)) : outside(id));
    const wrapper = "(function (exports, require, module, __filename, __dirname) {" + fs.readFileSync(file, "utf8") + "\\n})";
    new vm.Script(wrapper, { filename: file }).runInThisContext()(module.exports, inside, module, file, path.dirname(file));
    return module.exports;
  };
  const refusesImport = () => new vm.Script("import('node:path')", { filename: "probe.js" }).runInThisContext().then(() => false, () => true);
  const main = load(${JSON.stringify(join(dist, "index.cjs"))});
  const { sharedState } = require("@autometa/errors");
`;

const scripts: Record<string, () => string[]> = {
  ESM: () => [
    "--input-type=module",
    "-e",
    `import { sharedState } from "@autometa/errors";
     import * as main from ${JSON.stringify(pathToFileURL(join(dist, "index.js")).href)};
     const refusesImport = async () => false;
     ${probe}`,
  ],
  CJS: () => [
    "-e",
    `const { sharedState } = require("@autometa/errors");
     const main = require(${JSON.stringify(join(dist, "index.cjs"))});
     const refusesImport = async () => false;
     ${probe}`,
  ],
  "CJS in a sandbox that refuses import()": () => ["-e", `${sandboxed}\n${probe}`],
};

describe.skipIf(!built).each(Object.keys(scripts))("the built %s entry point", (format) => {
  it("resolves a spec given by name, from the config's source, relative to the project root", () => {
    const output = execFileSync(process.execPath, (scripts[format] as () => string[])(), { encoding: "utf8", cwd: join(dist, "..") });
    const result = JSON.parse(output.trim().split("\n").pop() as string) as Record<string, unknown>;
    expect(result).toMatchObject({ name: "cafe", operations: ["listMenu"] });
    // The sandbox run is only a test of the fallback if it really refused `import()`.
    expect(result.sandboxRefusesImport).toBe(format.startsWith("CJS in a sandbox"));
  });
});
