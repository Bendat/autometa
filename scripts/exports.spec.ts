import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * Subpaths are API (decision D-114 (6)): every subpath listed in a package's `exports` is public except one
 * named `internal`, which carries no semver promise. This spec pins the list of subpaths per package, so a new
 * one is added here on purpose, and checks the two rules that keep `internal` contained:
 *
 * 1. A package that imports another package's `internal` declares that package as a `workspace:*` dependency
 *    or peer dependency.
 * 2. Nothing under `documentation/` or `examples/` imports an `internal` subpath.
 */

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Every workspace package's `exports` keys. A package with only condition keys has just `"."`. */
const PINNED_SUBPATHS: Readonly<Record<string, readonly string[]>> = {
  "@autometa/assertions": [".", "./internal"],
  "@autometa/autometa": [
    ".",
    "./assert",
    "./http",
    "./config",
    "./cucumber",
    "./gherkin",
    "./executor",
    "./scopes",
    "./injection",
    "./types",
    "./errors",
    "./status-codes",
    "./dto",
    "./runner",
    "./http/steps",
    "./http/envelopes",
    "./http/undici",
    "./env",
    "./openapi",
    "./events",
    "./openapi/generate",
    "./openapi/runner",
  ],
  "@autometa/cli": ["."],
  "@autometa/config": ["."],
  "@autometa/coordinator": ["."],
  "@autometa/cucumber-expressions": ["."],
  "@autometa/dto-builder": ["."],
  "@autometa/env": ["."],
  "@autometa/errors": [".", "./node"],
  "@autometa/events": ["."],
  "@autometa/executor": [".", "./internal"],
  "@autometa/gherkin": ["."],
  // `./internal`: the default transport (D-213) and the request guard (PF35); shared by cli and http, not for projects.
  "@autometa/http": [".", "./runner", "./steps", "./envelopes", "./internal", "./undici"],
  "@autometa/injection": ["."],
  "@autometa/jest-executor": ["."],
  "@autometa/jest-transformer": ["."],
  // `./internal`: the words of a load's groups and periods, shared by cli and report; not for projects.
  "@autometa/messages": [".", "./testing", "./internal", "./terminal", "./view"],
  "@autometa/openapi": [".", "./generate", "./runner"],
  "@autometa/playwright": [".", "./ui"],
  "@autometa/playwright-executor": ["."],
  "@autometa/playwright-loader": [".", "./register", "./reporter", "./world"],
  "@autometa/project": [".", "./pure", "./runtime", "./tree", "./testing"],
  "@autometa/report": ["."],
  "@autometa/runner": ["."],
  "@autometa/scopes": ["."],
  "@autometa/status-codes": ["."],
  "@autometa/suite-tree": [".", "./internal"],
  "@autometa/test-builder": ["."],
  "@autometa/testrail-cucumber": ["."],
  "@autometa/types": ["."],
  "@autometa/vitest-executor": ["."],
  "@autometa/vitest-plugins": ["."],
};

/** The only subpath that carries no semver promise. */
const INTERNAL_SUBPATH = "./internal";

/** Where an `internal` import may not appear. */
const NO_INTERNAL_IMPORTS_IN = ["documentation", "examples"];

const SKIPPED_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".docusaurus",
  ".turbo",
  "legacy",
]);
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|mdx?)$/;

/**
 * A quoted module specifier that ends in `/internal` (`"@autometa/executor/internal"`, `vi.mock(...)` included).
 * Backticks are not quotes here: a backticked name in prose is a mention, not an import.
 */
const INTERNAL_SPECIFIER = /["'](@autometa\/[a-z0-9-]+)\/internal["']/g;

interface PackageManifest {
  readonly name: string;
  readonly dir: string;
  readonly exports: Record<string, unknown>;
  readonly dependencies: Record<string, string>;
  readonly peerDependencies: Record<string, string>;
}

function readManifest(dir: string): PackageManifest {
  const json = JSON.parse(
    readFileSync(join(dir, "package.json"), "utf8")
  ) as Record<string, unknown>;
  return {
    name: json.name as string,
    dir,
    exports: (json.exports as Record<string, unknown> | undefined) ?? {},
    dependencies:
      (json.dependencies as Record<string, string> | undefined) ?? {},
    peerDependencies:
      (json.peerDependencies as Record<string, string> | undefined) ?? {},
  };
}

function subpathsOf(manifest: PackageManifest): string[] {
  const keys = Object.keys(manifest.exports);
  return keys.some((key) => key.startsWith(".")) ? keys : ["."];
}

function workspacePackages(): PackageManifest[] {
  const packagesDir = join(repoRoot, "packages");
  return readdirSync(packagesDir)
    .map((entry) => join(packagesDir, entry))
    .filter(
      (dir) =>
        statSync(dir).isDirectory() && existsSync(join(dir, "package.json"))
    )
    .map(readManifest)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Every source file under `root`, skipping build output and dependencies. */
function filesUnder(root: string): string[] {
  if (!existsSync(root)) return [];
  const found: string[] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      if (SKIPPED_DIRS.has(entry)) continue;
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) visit(path);
      else if (SOURCE_FILE.test(entry)) found.push(path);
    }
  };
  visit(root);
  return found;
}

/** The `@autometa/<name>` specifiers ending in `/internal` in one file, with the line each is on. */
function internalImportsIn(
  file: string
): Array<{ readonly target: string; readonly line: number }> {
  const text = readFileSync(file, "utf8");
  const hits: Array<{ target: string; line: number }> = [];
  text.split("\n").forEach((lineText, index) => {
    for (const match of lineText.matchAll(INTERNAL_SPECIFIER)) {
      hits.push({ target: match[1], line: index + 1 });
    }
  });
  return hits;
}

const posix = (path: string): string =>
  relative(repoRoot, path).split(sep).join("/");

describe("package subpaths", () => {
  it("pins the exports subpaths of every workspace package", () => {
    const actual: Record<string, string[]> = {};
    for (const manifest of workspacePackages()) {
      actual[manifest.name] = subpathsOf(manifest);
    }
    expect(actual).toEqual(
      Object.fromEntries(
        Object.entries(PINNED_SUBPATHS).map(([name, subpaths]) => [
          name,
          [...subpaths],
        ])
      )
    );
  });

  it("gives the internal subpath its banner in the source", () => {
    const offenders: string[] = [];
    for (const manifest of workspacePackages()) {
      if (!(INTERNAL_SUBPATH in manifest.exports)) continue;
      const source = join(manifest.dir, "src", "internal.ts");
      const head = existsSync(source)
        ? readFileSync(source, "utf8").slice(0, 600)
        : "";
      if (!head.includes("NOT PUBLIC API")) offenders.push(posix(source));
    }
    expect(offenders).toEqual([]);
  });

  it("declares a workspace dependency for every package whose internal another package imports", () => {
    const manifests = workspacePackages();
    const byName = new Map(
      manifests.map((manifest) => [manifest.name, manifest])
    );
    const violations: string[] = [];

    for (const manifest of manifests) {
      for (const file of filesUnder(join(manifest.dir, "src"))) {
        for (const { target, line } of internalImportsIn(file)) {
          if (target === manifest.name) continue;
          const declared =
            manifest.dependencies[target] ?? manifest.peerDependencies[target];
          if (declared !== "workspace:*") {
            const where = `${posix(file)}:${line}`;
            const targetKnown = byName.has(target)
              ? ""
              : " (not a workspace package)";
            violations.push(
              `${where} imports ${target}/internal; ${manifest.name} must list ${target} as "workspace:*"${targetKnown}`
            );
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("imports no internal subpath from documentation or examples", () => {
    const violations: string[] = [];
    for (const folder of NO_INTERNAL_IMPORTS_IN) {
      for (const file of filesUnder(join(repoRoot, folder))) {
        for (const { target, line } of internalImportsIn(file)) {
          violations.push(`${posix(file)}:${line} imports ${target}/internal`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
