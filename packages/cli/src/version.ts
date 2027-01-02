import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { version } = require("../package.json") as { version?: string };

/** The installed `@autometa/cli` version. Lives beside `index.ts` so `../package.json` resolves in `src` and in `dist`. */
export const cliVersion: string = version ?? "0.0.0";

/**
 * The `package.json` of the `@autometa/autometa` installed for the project at `root`, found by walking up as Node does.
 * The folders are read, not resolved with `require.resolve`: that would also find a package a package manager hoisted
 * somewhere the project cannot import from.
 */
export const releaseManifest = (root: string): string | undefined => {
  for (let dir = resolve(root); ; dir = dirname(dir)) {
    const manifest = join(dir, "node_modules", "@autometa", "autometa", "package.json");
    if (existsSync(manifest)) return manifest;
    if (dirname(dir) === dir) return undefined;
  }
};

/** The installed `@autometa/autometa` version: the release a project is on. `undefined` when it does not install it. */
export const installedRelease = (root: string): string | undefined => {
  const manifest = releaseManifest(root);
  if (manifest === undefined) return undefined;
  try {
    const found = (JSON.parse(readFileSync(manifest, "utf8")) as { version?: unknown }).version;
    return typeof found === "string" ? found : undefined;
  } catch {
    return undefined;
  }
};

/** What `--version` and `list --json` print: the installed release, and the CLI's own version where there is none. */
export const releaseVersion = (root: string): string => installedRelease(root) ?? cliVersion;

/** The `package.json` of `name` as the package in `from` would load it. */
const manifestFrom = (from: string, name: string): string | undefined => {
  for (let dir = from; ; dir = dirname(dir)) {
    const manifest = join(dir, "node_modules", ...name.split("/"), "package.json");
    if (existsSync(manifest)) return manifest;
    if (dirname(dir) === dir) return undefined;
  }
};

const readManifest = (manifest: string): { version?: string; dependencies?: Record<string, string> } | undefined => {
  try {
    return JSON.parse(readFileSync(manifest, "utf8")) as { version?: string; dependencies?: Record<string, string> };
  } catch {
    return undefined;
  }
};

/**
 * The release and each Autometa package it brings, as `name version` lines: what `--version --verbose` lists. A project
 * that does not install `@autometa/autometa` has the CLI and what the CLI brings.
 */
export const releaseParts = (root: string): string[] => {
  const release = releaseManifest(root);
  const name = release === undefined ? "@autometa/cli" : "@autometa/autometa";
  const manifest = release ?? require.resolve("../package.json");
  const own = readManifest(manifest);
  // A package manager's link is followed: a part is installed beside the real folder, not beside the link.
  const folder = dirname(realpathSync(manifest));
  const parts = Object.keys(own?.dependencies ?? {})
    .filter((dependency) => dependency.startsWith("@autometa/"))
    .sort();
  return [
    `${name} ${own?.version ?? "unknown"}`,
    ...parts.map((part) => {
      const found = manifestFrom(folder, part);
      return `${part} ${(found === undefined ? undefined : readManifest(found)?.version) ?? "not found"}`;
    }),
  ];
};
