import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * A host package owns what its generated module imports (D-119). The module a plugin writes for a feature file is
 * resolved by the host from the feature file, so as the project: it may import the host and the package's own
 * `runtime` module (by absolute path) and nothing else. The runtime module is resolved from the package's own file, so
 * what it imports is the package's own dependency, not the project's.
 *
 * The packages below are the three host packages. Each `@autometa/*` package its `src/runtime.ts` imports must be a
 * `dependencies` entry, and none of them may be a peer: a peer is the project's to install, which is what a project that
 * lists only `@autometa/autometa`, the host package and the host does not do.
 */
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const HOST_PACKAGES = ["vitest-plugins", "jest-transformer", "playwright-loader"] as const;

interface Manifest {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
}

const readManifest = (folder: string): Manifest =>
  JSON.parse(readFileSync(join(repoRoot, "packages", folder, "package.json"), "utf8")) as Manifest;

const readRuntime = (folder: string): string => readFileSync(join(repoRoot, "packages", folder, "src", "runtime.ts"), "utf8");

/** The `@autometa/*` package names a module imports or re-exports from, with any subpath dropped. */
const autometaPackages = (source: string): string[] => {
  const names = new Set<string>();
  for (const match of source.matchAll(/\bfrom\s+["'](@autometa\/[^/"']+)(?:\/[^"']*)?["']/gu)) {
    names.add(match[1] ?? "");
  }
  return [...names].sort();
};

describe.each(HOST_PACKAGES)("@autometa/%s", (folder) => {
  const manifest = readManifest(folder);
  const imported = autometaPackages(readRuntime(folder));

  it("lists every @autometa package its runtime module imports as a dependency", () => {
    const missing = imported.filter((name) => manifest.dependencies?.[name] === undefined);
    expect(missing).toEqual([]);
  });

  it("holds no @autometa package as a peer dependency", () => {
    const peers = Object.keys(manifest.peerDependencies ?? {}).filter((name) => name.startsWith("@autometa/"));
    expect(peers).toEqual([]);
  });

  it("has a runtime module that brings in the executor and the runner the generated module calls", () => {
    expect(imported).toContain("@autometa/runner");
    expect(imported.filter((name) => name.endsWith("-executor"))).toHaveLength(1);
  });
});
