import { createHash } from "node:crypto";
import { access } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve as resolvePath, isAbsolute } from "node:path";

/**
 * Resolve the directory used by the CLI to write compiled/cached artifacts.
 *
 * Why this exists:
 * - The CLI may need to transpile TS config/step modules at runtime.
 * - Writing them to a stable cache avoids recompiling on every run.
 *
 * `projectRoot` is the config file's folder. It is not necessarily the folder that holds
 * node_modules: in a monorepo the package's config sits below the workspace root, so the nearest
 * node_modules at or above `projectRoot` is used.
 *
 * Design goals:
 * - Prefer locations that are already ignored (node_modules/.cache) when available.
 * - Otherwise use an OS-level cache directory to avoid polluting the project root.
 * - Allow explicit overrides via env vars.
 */
export async function resolveCliCacheDir(projectRoot: string): Promise<string> {
  const envCacheDir = process.env.AUTOMETA_CACHE_DIR?.trim();
  if (envCacheDir) {
    return isAbsolute(envCacheDir) ? envCacheDir : resolvePath(projectRoot, envCacheDir);
  }

  const envHome = process.env.AUTOMETA_HOME?.trim();
  if (envHome) {
    const base = isAbsolute(envHome) ? envHome : resolvePath(projectRoot, envHome);
    return join(base, "cache");
  }

  // If a node_modules exists at or above the project root, prefer its .cache/autometa (already
  // ignored). This keeps the cache project-local without requiring any extra gitignore rules, and
  // lets the bundled modules resolve the project's dependencies from the cache folder.
  const nodeModules = await findNearestNodeModules(projectRoot);
  if (nodeModules) {
    const cacheDir = join(nodeModules, ".cache", "autometa");
    // A node_modules above the project (a monorepo's shared one) is used by every package in it,
    // so each project gets its own folder: the compiler writes fixed file names and clears its
    // output folder, and two runs in one shared cache would clobber each other.
    if (dirname(nodeModules) === resolvePath(projectRoot)) {
      return cacheDir;
    }
    return join(cacheDir, projectHash(projectRoot).slice(0, 16));
  }

  // Otherwise, fall back to an OS-level cache dir (or tmp as a last resort).
  const osBase = resolveOsCacheBase();
  return join(osBase, projectHash(projectRoot), "cache");
}

function projectHash(projectRoot: string): string {
  return createHash("sha1").update(resolvePath(projectRoot)).digest("hex");
}

/** The nearest `node_modules` folder in `start` or any folder above it. */
async function findNearestNodeModules(start: string): Promise<string | undefined> {
  let current = resolvePath(start);
  for (;;) {
    const candidate = join(current, "node_modules");
    if (await pathExists(candidate)) {
      return candidate;
    }
    const parent = dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

function resolveOsCacheBase(): string {
  const xdg = process.env.XDG_CACHE_HOME?.trim();
  if (xdg) {
    return join(xdg, "autometa");
  }

  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Caches", "autometa");
  }

  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA?.trim();
    if (local) {
      return join(local, "autometa", "Cache");
    }
    return join(homedir(), "AppData", "Local", "autometa", "Cache");
  }

  // linux / other unix
  return join(homedir(), ".cache", "autometa");
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}
