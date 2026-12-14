import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Real `autometa run --standalone` processes, started together in one project, and a run whose cache folder
 * is outside the project. The CLI under test is the built one (`dist/bin.cjs`); run
 * `pnpm --filter @autometa/cli build` after changing it. The scratch project is in the OS temp folder with
 * its own `node_modules`, linking this workspace's `@autometa/autometa` and `@autometa/config`, as an installed
 * project would have them: a bundle then finds its packages only by looking from the project.
 */

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const cliBin = join(packageDir, "dist", "bin.cjs");
let workRoot = "";
let projectDir = "";

/**
 * What a user's shell has: no Vitest identity, no Autometa selection and no `NODE_PATH`, which `pnpm exec`
 * sets to this package's `node_modules` and which would let a bundle find `@autometa/autometa` from anywhere.
 */
const cleanEnv = (extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(VITEST|PLAYWRIGHT_|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS)/u.test(key) && key !== "NODE_ENV" && key !== "NODE_PATH") {
      env[key] = value;
    }
  }
  return { ...env, NO_COLOR: "1", ...extra };
};

const run = (args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number; output: string }> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliBin, "run", "--standalone", ...args], {
      cwd: projectDir,
      env: cleanEnv(env),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, output: stripVTControlCharacters(output) }));
  });

const scaffold = (files: Record<string, string>): void => {
  for (const [rel, content] of Object.entries(files)) {
    const target = join(projectDir, ...rel.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
};

describe("autometa run --standalone, with a shared or a distant cache folder", () => {
  beforeAll(() => {
    workRoot = realpathSync(mkdtempSync(join(tmpdir(), "autometa-run-concurrent-")));
    projectDir = join(workRoot, "project");
    for (const name of ["autometa", "config"]) {
      const link = join(projectDir, "node_modules", "@autometa", name);
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(resolve(packageDir, "..", name), link, "junction");
    }
    scaffold({
      "package.json": `{ "name": "concurrent-project", "private": true, "type": "module" }\n`,
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
});
`,
      "src/suite.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
root.Given("a step that passes", () => undefined);
`,
      "src/features/one.feature": `Feature: One
  Scenario: first
    Given a step that passes
`,
      "src/features/two.feature": `Feature: Two
  Scenario: second
    Given a step that passes
`,
    });
  });

  afterAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
  });

  it("lets runs started at the same moment share the project's cache folder", async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, index) => run([index % 2 === 0 ? "src/features/one.feature" : "src/features/two.feature"], {}))
    );
    for (const result of results) {
      expect(result.output).not.toMatch(/AM1109|Cannot find module/u);
      expect(result.code, result.output).toBe(0);
    }
  }, 120_000);

  it("runs with a cache folder outside the project, such as one in the OS temp folder", async () => {
    const cacheDir = realpathSync(mkdtempSync(join(tmpdir(), "autometa-cache-")));
    try {
      const result = await run([], { AUTOMETA_CACHE_DIR: cacheDir });
      expect(result.output).not.toMatch(/AM1002|Cannot find module/u);
      expect(result.code, result.output).toBe(0);
      // The run's own folder is gone with the run; the cache folder keeps what is shared (the compiled config and manifests).
      expect(existsSync(join(cacheDir, "modules", "cjs")) ? readdirSync(join(cacheDir, "modules", "cjs")) : []).toEqual([]);
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  }, 120_000);
});
