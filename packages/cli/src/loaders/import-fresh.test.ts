import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Runs in a real Node process. Vitest evaluates a file it imports itself, afresh on every import, which
 * hides the module cache this helper exists to get past: the cache the CLI's `dist/bin.cjs` meets under
 * plain Node. So the helper is bundled, and a child process imports a bundle twice with it.
 */
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", ".conformance", "import-fresh");

// Each run of a bundle adds one to a count that outlives the module cache.
const COUNT = `globalThis.__importFreshRuns = (globalThis.__importFreshRuns ?? 0) + 1;`;

const SCRIPT = `
import { importFresh } from "./import-fresh.mjs";
const [, , mode, file] = process.argv;
const load = mode === "fresh" ? importFresh : (path) => import(new URL("file://" + path + "?plain=" + Math.random()).href);
const first = await load(file);
const second = await load(file);
console.log(JSON.stringify([first.runs, second.runs]));
`;

const runsOf = (mode: "fresh" | "plain", file: string): [number, number] =>
  JSON.parse(execFileSync(process.execPath, [join(root, "script.mjs"), mode, join(root, file)], { encoding: "utf8" })) as [number, number];

describe("importFresh", () => {
  beforeAll(async () => {
    rmSync(root, { recursive: true, force: true });
    mkdirSync(root, { recursive: true });
    await build({
      entryPoints: [join(here, "import-fresh.ts")],
      outfile: join(root, "import-fresh.mjs"),
      bundle: true,
      format: "esm",
      platform: "node",
      logLevel: "silent",
    });
    writeFileSync(join(root, "script.mjs"), SCRIPT);
    writeFileSync(join(root, "bundle.cjs"), `${COUNT}\nmodule.exports = { runs: globalThis.__importFreshRuns };\n`);
    writeFileSync(join(root, "bundle.mjs"), `${COUNT}\nexport const runs = globalThis.__importFreshRuns;\n`);
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it.each(["bundle.cjs", "bundle.mjs"])("evaluates %s again on every import", (file) => {
    expect(runsOf("fresh", file)).toEqual([1, 2]);
  });

  it("is needed: Node reuses a CommonJS file it loaded, whatever the query says", () => {
    expect(runsOf("plain", "bundle.cjs")).toEqual([1, 1]);
    expect(runsOf("plain", "bundle.mjs")).toEqual([1, 2]);
  });
});
