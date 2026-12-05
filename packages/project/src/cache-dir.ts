import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

/** Environment variable that overrides the cache folder; the CLI honours it too. */
export const CACHE_DIR_ENV_VAR = "AUTOMETA_CACHE_DIR";

const projectHash = (projectRoot: string): string =>
  createHash("sha1").update(resolve(projectRoot)).digest("hex");

/**
 * A short name for a project root, the same on every call: what keeps two projects that share a cache
 * folder (an absolute `AUTOMETA_CACHE_DIR`, `AUTOMETA_HOME`) apart inside it.
 */
export const projectCacheKey = (projectRoot: string): string => projectHash(projectRoot).slice(0, 16);

const nearestNodeModules = (start: string): string | undefined => {
  let current = resolve(start);
  for (;;) {
    const candidate = join(current, "node_modules");
    if (existsSync(candidate)) {
      return candidate;
    }
    const parent = dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
};

const osCacheBase = (env: NodeJS.ProcessEnv): string => {
  const xdg = env.XDG_CACHE_HOME?.trim();
  if (xdg) {
    return join(xdg, "autometa");
  }
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Caches", "autometa");
  }
  if (process.platform === "win32") {
    const local = env.LOCALAPPDATA?.trim();
    return local ? join(local, "autometa", "Cache") : join(homedir(), "AppData", "Local", "autometa", "Cache");
  }
  return join(homedir(), ".cache", "autometa");
};

/**
 * The folder Autometa writes cache files and manifests to, for a project whose root is
 * `projectRoot` (the config's folder). It is the same folder the CLI uses for its compiled
 * modules, in the same order of preference:
 *
 * 1. `AUTOMETA_CACHE_DIR` (relative paths resolve against the project root), then `AUTOMETA_HOME/cache`.
 * 2. `node_modules/.cache/autometa` in the nearest `node_modules` at or above the project root. A
 *    `node_modules` above the project (a monorepo's shared one) is shared by every package in it, so
 *    each project gets its own sub-folder, named by a hash of its root.
 * 3. An OS cache folder, with a sub-folder per project.
 */
export const resolveProjectCacheDir = (projectRoot: string, env: NodeJS.ProcessEnv = process.env): string => {
  const fromEnv = env[CACHE_DIR_ENV_VAR]?.trim();
  if (fromEnv) {
    return isAbsolute(fromEnv) ? fromEnv : resolve(projectRoot, fromEnv);
  }
  const home = env.AUTOMETA_HOME?.trim();
  if (home) {
    return join(isAbsolute(home) ? home : resolve(projectRoot, home), "cache");
  }
  const nodeModules = nearestNodeModules(projectRoot);
  if (nodeModules) {
    const cacheDir = join(nodeModules, ".cache", "autometa");
    return dirname(nodeModules) === resolve(projectRoot) ? cacheDir : join(cacheDir, projectHash(projectRoot).slice(0, 16));
  }
  return join(osCacheBase(env), projectHash(projectRoot), "cache");
};
