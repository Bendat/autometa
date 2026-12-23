/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variable it hands to the run */
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

/**
 * A standalone run whose compiled step files are written through a link: the project's `node_modules` is one
 * (to another project's), or the cache folder is (macOS's `$TMPDIR`). A step's file is read back from the
 * bundle's source map. The preflight's manifest names the step files as the project has them, so the run must
 * name them the same way or stop with AM1010; without a preflight, a failure must still point at the file.
 *
 * The scratch folders sit under `packages/cli/.conformance`, below this package's `node_modules`, which holds
 * the `@autometa` packages the files in them import.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-linked-folders");

const file = (path: string, content: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};

describe("a standalone run that compiles through a link", () => {
  let project: string;
  let cacheBefore: string | undefined;
  let printed: string[];

  beforeEach(() => {
    cacheBefore = process.env.AUTOMETA_CACHE_DIR;
    delete process.env.AUTOMETA_CACHE_DIR;
    rmSync(workRoot, { recursive: true, force: true });
    project = join(workRoot, "project");
    file(
      join(project, "autometa.config.ts"),
      `import { defineConfig } from "@autometa/config";\nexport default defineConfig({ default: { roots: { features: ["features"], steps: ["steps"] } } });\n`
    );
    file(join(project, "features", "light.feature"), "Feature: Light\n  Scenario: stays off\n    Given a broken light\n");
    file(
      join(project, "steps", "suite.ts"),
      `import { defineSuite } from "@autometa/suite-tree";\nexport const root = defineSuite({});\nroot.Given("a broken light", () => {\n  throw new Error("boom");\n});\n`
    );
    printed = [];
    for (const method of ["log", "warn", "error"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        printed.push(args.map(String).join(" "));
      });
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (cacheBefore === undefined) {
      delete process.env.AUTOMETA_CACHE_DIR;
    } else {
      process.env.AUTOMETA_CACHE_DIR = cacheBefore;
    }
    rmSync(workRoot, { recursive: true, force: true });
  });

  const run = async (preflight: boolean): Promise<void> => {
    printed.length = 0;
    const result = await runFeatures({ cwd: project, mode: "standalone", preflight });
    expect(result).toMatchObject({ total: 1, failed: 1 });
    // The failed step is in this project's file, not in a file of that name beside what the link points to.
    expect(stripVTControlCharacters(printed.join("\n"))).toMatch(/^\s+steps[\\/]suite\.ts:4:/mu);
  };

  const WAYS = [
    ["with a preflight", true],
    ["with --no-preflight", false],
  ] as const;

  it.each(WAYS)("finds the step files through a node_modules that is a link to another folder, %s", async (_way, preflight) => {
    mkdirSync(join(workRoot, "donor", "node_modules"), { recursive: true });
    symlinkSync(join(workRoot, "donor", "node_modules"), join(project, "node_modules"), "junction");
    await run(preflight);
  });

  it.each(WAYS)("finds the step files with AUTOMETA_CACHE_DIR reached through a link, %s", async (_way, preflight) => {
    mkdirSync(join(workRoot, "behind", "a", "link"), { recursive: true });
    symlinkSync(join(workRoot, "behind", "a", "link"), join(workRoot, "cache"), "junction");
    process.env.AUTOMETA_CACHE_DIR = join(workRoot, "cache");
    await run(preflight);
  });
});
