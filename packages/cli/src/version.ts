import { existsSync, readFileSync } from "node:fs";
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
