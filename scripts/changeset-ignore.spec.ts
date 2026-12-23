import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

interface Manifest {
  readonly name?: string;
  readonly private?: boolean;
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
}

/** The workspace's package folders, from the `dir/*` and `dir` patterns of pnpm-workspace.yaml. */
function workspaceFolders(): string[] {
  const patterns = readFileSync(join(repoRoot, "pnpm-workspace.yaml"), "utf8")
    .split("\n")
    .map((line) => /^\s*-\s*"?([^"]+)"?\s*$/u.exec(line)?.[1])
    .filter((pattern): pattern is string => pattern !== undefined);
  return patterns.flatMap((pattern) => {
    if (!pattern.endsWith("/*")) return [join(repoRoot, pattern)];
    const parent = join(repoRoot, pattern.slice(0, -2));
    if (!existsSync(parent)) return [];
    return readdirSync(parent, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(parent, entry.name));
  });
}

function readManifests(): Manifest[] {
  return workspaceFolders()
    .map((folder) => join(folder, "package.json"))
    .filter((file) => existsSync(file))
    .map((file) => JSON.parse(readFileSync(file, "utf8")) as Manifest);
}

const dependencyNames = (manifest: Manifest): string[] =>
  [manifest.dependencies, manifest.devDependencies, manifest.peerDependencies, manifest.optionalDependencies].flatMap(
    (deps) => Object.keys(deps ?? {})
  );

describe("the changesets ignore list", () => {
  const manifests = readManifests();
  const published = new Set(
    manifests.filter((manifest) => manifest.private !== true && manifest.name).map((manifest) => manifest.name)
  );
  const ignored = new Set<string>(
    (JSON.parse(readFileSync(join(repoRoot, ".changeset", "config.json"), "utf8")) as { ignore?: string[] }).ignore ?? []
  );

  it("holds every private package that depends on a published one, so a release never versions it", () => {
    // Changesets bumps a dependent of a released package, and writes it a CHANGELOG.md, unless it is ignored.
    const missing = manifests
      .filter((manifest) => manifest.private === true && manifest.name !== undefined)
      .filter((manifest) => dependencyNames(manifest).some((name) => published.has(name)))
      .map((manifest) => manifest.name as string)
      .filter((name) => !ignored.has(name))
      .sort();
    expect(missing).toEqual([]);
  });

  it("names only packages that exist", () => {
    const names = new Set(manifests.map((manifest) => manifest.name));
    expect([...ignored].filter((name) => !names.has(name)).sort()).toEqual([]);
  });
});
