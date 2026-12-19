import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Test helpers never ship (decision PK-1). Each package emits its declarations with
 * `tsc --build tsconfig.types.json` into `dist`, and `files` publishes `dist`. A test helper, fixture or
 * recipe under `src` that the types build does not exclude is published with the package.
 *
 * This spec resolves each package's `tsconfig.types.json` with the TypeScript API (`extends`, `include`,
 * `exclude`) and checks the files it would emit. None may sit under a test folder or be a spec or test file.
 * `tsconfig.dev.json` still includes everything, so editors and tests are unaffected.
 */

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const packagesDir = join(repoRoot, "packages");

/** A test folder anywhere in the emitted path. */
const TEST_FOLDER = /(^|\/)(__tests__|__test__|test)\//;
/** A spec, test or type-test file. */
const TEST_FILE = /\.(spec|test|test-d)\.(ts|tsx|mts|cts)$/;

function typesConfigs(): string[] {
  return readdirSync(packagesDir)
    .map((name) => join(packagesDir, name, "tsconfig.types.json"))
    .filter((path) => existsSync(path) && statSync(path).isFile());
}

/** The source files a package's declaration build would emit, relative to the package directory. */
function emittedSources(configPath: string): string[] {
  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  if (read.error) {
    throw new Error(
      ts.flattenDiagnosticMessageText(read.error.messageText, "\n")
    );
  }
  const parsed = ts.parseJsonConfigFileContent(
    read.config,
    ts.sys,
    dirname(configPath),
    undefined,
    configPath
  );
  const errors = parsed.errors.filter((d) => d.code !== 18003); // "No inputs were found" is not a failure here
  if (errors.length > 0) {
    throw new Error(
      errors
        .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"))
        .join("\n")
    );
  }
  const packageDir = dirname(configPath);
  return parsed.fileNames
    .filter((file) => !file.endsWith(".d.ts"))
    .map((file) => relative(packageDir, file).split(sep).join("/"));
}

describe("published declarations", () => {
  const configs = typesConfigs();

  it("finds the types configs to check", () => {
    expect(configs.length).toBeGreaterThan(0);
  });

  for (const configPath of configs) {
    const packageName = relative(repoRoot, dirname(configPath));

    it(`${packageName} emits no test helpers, fixtures or spec files`, () => {
      const offending = emittedSources(configPath).filter(
        (file) => TEST_FOLDER.test(file) || TEST_FILE.test(file)
      );
      expect(
        offending,
        `test files emitted by ${packageName}/tsconfig.types.json`
      ).toEqual([]);
    });
  }
});
