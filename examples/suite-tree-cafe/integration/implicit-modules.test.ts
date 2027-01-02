/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the process it starts */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, describe, expect, it } from "vitest";

/**
 * A module that only `modules.discover` declares, whose folder has no node file, runs on its group's node and needs no
 * empty file: `autometa verify --strict` accepts it. A module whose node file registers nothing for it still warns
 * (AM2532). The fixture in ./implicit-modules is a project of its own, driven with the built `autometa` binary.
 */

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "implicit-modules");
const cli = join(here, "..", "node_modules", "@autometa", "autometa", "dist", "bin.cjs");
const cacheDir = mkdtempSync(join(tmpdir(), "autometa-cafe-implicit-"));
// Beside the fixture, not in the temporary folder: the copy imports the example's own packages.
const copy = join(here, ".implicit-modules-unregistered");

const autometa = (cwd: string, ...args: string[]): { readonly exitCode: number; readonly output: string; readonly stdout: string } => {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(VITEST|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS)/u.test(key)) env[key] = value;
  }
  env.AUTOMETA_CACHE_DIR = cacheDir;
  env.FORCE_COLOR = "0";
  const result = spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: "utf8" });
  return { exitCode: result.status ?? -1, output: stripVTControlCharacters(`${result.stdout}${result.stderr}`), stdout: result.stdout };
};

interface VerifyDocument {
  readonly diagnostics: readonly { readonly code: string; readonly severity: string; readonly message: string }[];
}

const findings = (stdout: string): VerifyDocument["diagnostics"] =>
  (JSON.parse(stdout) as VerifyDocument).diagnostics.filter((entry) => entry.severity !== "info");

afterAll(() => {
  rmSync(cacheDir, { recursive: true, force: true });
  rmSync(copy, { recursive: true, force: true });
});

describe("a discovered module with no node file", () => {
  it("runs its feature with its group's steps", () => {
    const { exitCode, output } = autometa(fixture, "run", "--standalone");

    expect(exitCode, output).toBe(0);
    expect(output).toMatch(/Total: 1 \| Passed: 1/u);
  });

  it("is accepted by verify --strict, with no finding", () => {
    const { exitCode, output, stdout } = autometa(fixture, "verify", "--strict", "--json");

    expect(exitCode, output).toBe(0);
    expect(findings(stdout)).toEqual([]);
  });

  it("is not what a module with a node file that registers nothing is: that one still warns (AM2532)", () => {
    rmSync(copy, { recursive: true, force: true });
    cpSync(fixture, copy, { recursive: true });
    const table = join(copy, "groups", "bar", "table");
    mkdirSync(table);
    writeFileSync(join(table, "node.ts"), "export {};\n");
    writeFileSync(join(table, "table.feature"), "Feature: Table\n\n  Scenario: At a table\n    When I order a mocha at the bar\n");

    const { exitCode, output, stdout } = autometa(copy, "verify", "--strict", "--json");

    expect(exitCode, output).toBe(4);
    const found = findings(stdout);
    expect(found.map((entry) => entry.code)).toEqual(["AM2532"]);
    expect(found[0]?.message).toContain("bar/table");
    expect(found[0]?.message).not.toContain("walk-in");
  });
});
