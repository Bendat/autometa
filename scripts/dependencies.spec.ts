import { existsSync, readdirSync, readFileSync, statSync, type Stats } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * A package earns its place, and so does every dependency it lists. Two rules keep dead weight out:
 *
 * 1. The packages that were removed before 1.0 stay removed, and nothing in a manifest, a TypeScript reference or a
 *    source file still names them. What replaces each is in the migrating guide.
 * 2. A package lists in `dependencies` only what its own (non-test) source imports. A dependency the source never
 *    imports is installed for every user and used by no one. An entry in `EXEMPT` says why a dependency is listed
 *    without an import.
 */

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const packagesDir = join(repoRoot, "packages");

/** The packages dropped before 1.0, with the folder each had under `packages/`. */
const REMOVED_PACKAGES = [
  "@autometa/app",
  "@autometa/overloaded",
  "@autometa/file-proxies",
  "@autometa/fixture-proxies",
  "@autometa/phrases",
  "@autometa/datetime",
  "@autometa/bind-decorator",
  "@autometa/asserters",
] as const;

/** Dependencies listed without an import in the package's own source, and the reason. */
const EXEMPT: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "@autometa/messages": {
    uuid: "the bundled @cucumber/messages requires it from the published build (tsup `external`)",
  },
  "@autometa/gherkin": {
    "@cucumber/tag-expressions":
      "the Vitest executor's test config resolves the parser from this package's install",
  },
};

const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", "coverage", ".turbo", "legacy", ".reference", ".conformance"]);
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/u;
const TEST_FILE = /(?:\.(?:test|spec|test-d)\.[cm]?[jt]sx?$|[\\/]__(?:tests|test|integration)__[\\/])/u;

interface Manifest {
  readonly name: string;
  readonly dir: string;
  readonly dependencies: Readonly<Record<string, string>>;
  readonly peerDependencies: Readonly<Record<string, string>>;
  readonly devDependencies: Readonly<Record<string, string>>;
  readonly optionalDependencies: Readonly<Record<string, string>>;
}

const statIfPresent = (path: string): Stats | undefined => {
  try {
    return statSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
};

/** The text of a file, or an empty string when the file vanished after it was listed. */
const readIfPresent = (path: string): string => {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
};

const manifests = (): Manifest[] =>
  readdirSync(packagesDir)
    .map((entry) => join(packagesDir, entry))
    .filter((dir) => statSync(dir).isDirectory() && existsSync(join(dir, "package.json")))
    .map((dir) => {
      const json = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, Record<string, string> | string>;
      const field = (key: string): Record<string, string> => (json[key] as Record<string, string> | undefined) ?? {};
      return {
        name: json.name as string,
        dir,
        dependencies: field("dependencies"),
        peerDependencies: field("peerDependencies"),
        devDependencies: field("devDependencies"),
        optionalDependencies: field("optionalDependencies"),
      };
    });

const filesUnder = (root: string, accept: (file: string) => boolean): string[] => {
  if (!existsSync(root)) return [];
  const found: string[] = [];
  const visit = (dir: string): void => {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    for (const entry of entries) {
      if (SKIPPED_DIRS.has(entry)) continue;
      const path = join(dir, entry);
      // A test elsewhere in the run may delete its temp project between the listing and here: what is gone is not a source file.
      const stat = statIfPresent(path);
      if (stat === undefined) continue;
      if (stat.isDirectory()) visit(path);
      else if (accept(path)) found.push(path);
    }
  };
  visit(root);
  return found;
};

const posix = (path: string): string => relative(repoRoot, path).split(sep).join("/");

/** Every module specifier a file imports, re-exports, requires or imports dynamically. */
const specifiersIn = (source: string): string[] => {
  const found: string[] = [];
  for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/gu)) {
    found.push(match[1] ?? "");
  }
  return found;
};

const isImportOf = (dependency: string, specifier: string): boolean =>
  specifier === dependency || specifier.startsWith(`${dependency}/`);

describe("packages that were removed before 1.0", () => {
  it("have no folder under packages/", () => {
    const present = manifests()
      .map((manifest) => manifest.name)
      .filter((name) => (REMOVED_PACKAGES as readonly string[]).includes(name));
    expect(present).toEqual([]);
  });

  it("are named by no manifest, no TypeScript reference and no source file", () => {
    const roots = [packagesDir, join(repoRoot, "examples"), join(repoRoot, "documentation", "website", "src")];
    const files = [
      ...roots.flatMap((root) =>
        filesUnder(root, (file) => /(?:^|[\\/])(?:package\.json|tsconfig[^\\/]*\.json)$/u.test(file) || SOURCE_FILE.test(file))
      ),
      join(repoRoot, "tsconfig.json"),
    ];
    const names = REMOVED_PACKAGES.map((name) => name.replace("@autometa/", ""));
    const offenders: string[] = [];
    for (const file of files) {
      const text = readIfPresent(file);
      for (const name of REMOVED_PACKAGES) {
        if (text.includes(name)) offenders.push(`${posix(file)} names ${name}`);
      }
      if (file.endsWith(".json")) {
        for (const name of names) {
          if (new RegExp(`packages/${name}/`, "u").test(text) || new RegExp(`\\.\\./${name}/`, "u").test(text)) {
            offenders.push(`${posix(file)} references packages/${name}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("package dependencies", () => {
  it("lists in `dependencies` only what the package's own source imports", () => {
    const offenders: string[] = [];
    for (const manifest of manifests()) {
      const source = filesUnder(join(manifest.dir, "src"), (file) => SOURCE_FILE.test(file) && !TEST_FILE.test(file));
      const imported = source.flatMap((file) => specifiersIn(readIfPresent(file)));
      for (const dependency of Object.keys(manifest.dependencies)) {
        if (EXEMPT[manifest.name]?.[dependency] !== undefined) continue;
        if (!imported.some((specifier) => isImportOf(dependency, specifier))) {
          offenders.push(`${manifest.name} lists ${dependency}, which its source never imports`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps an exemption only for a dependency the package still lists", () => {
    const byName = new Map(manifests().map((manifest) => [manifest.name, manifest]));
    const stale: string[] = [];
    for (const [name, exempt] of Object.entries(EXEMPT)) {
      for (const dependency of Object.keys(exempt)) {
        if (byName.get(name)?.dependencies[dependency] === undefined) stale.push(`${name}: ${dependency}`);
      }
    }
    expect(stale).toEqual([]);
  });
});
