import { existsSync, realpathSync } from "node:fs";
import { lstat, readlink, symlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

import { DiagnosticError } from "@autometa/errors";

/** The diagnostic code for a compiled-code folder that cannot be given a way to the project's packages. See the error-code registry. */
export const AM1023 = "AM1023";

/** Exit code for it: a usage problem with the cache folder, which the user fixes. */
const EXIT_CODE = 2;

/**
 * Thrown when a folder Autometa compiles into, outside the project, already has a `node_modules` of its own
 * that is not the project's, or when the link to the project's `node_modules` cannot be made. It carries
 * `AM1023` and exit code 2.
 */
export class ModuleCacheLinkError extends DiagnosticError {
  constructor(detail: string, cause?: unknown) {
    super(AM1023, detail, { exitCode: EXIT_CODE, ...(cause === undefined ? {} : { cause }) });
    this.name = "ModuleCacheLinkError";
  }
}

/** A path, or text that may hold one, as a diagnostic shows it: forward slashes on every platform. */
const shown = (text: string): string => text.replace(/\\/gu, "/");

const real = (path: string): string | undefined => {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
};

/**
 * The `node_modules` folder a project's packages are found in: the nearest one at or above its root. It is
 * the one `resolveProjectCacheDir` puts the default cache in, so a bundle in the default cache reaches it.
 */
export const projectNodeModules = (projectRoot: string): string | undefined => {
  for (let dir = resolve(projectRoot); ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules");
    if (existsSync(candidate)) {
      return real(candidate) ?? candidate;
    }
    if (dirname(dir) === dir) {
      return undefined;
    }
  }
};

/**
 * Whether a file in `folder` would find `target` when it imports a package by name. Node looks in
 * `<folder>/node_modules`, then in that of each folder above, skipping a folder that is itself named
 * `node_modules`; so a folder inside `target` (the default cache, in `node_modules/.cache`) reaches it.
 */
const reaches = (folder: string, target: string): boolean => {
  for (let dir = real(folder) ?? resolve(folder); ; dir = dirname(dir)) {
    if (basename(dir) !== "node_modules" && real(join(dir, "node_modules")) === target) {
      return true;
    }
    if (dirname(dir) === dir) {
      return false;
    }
  }
};

/**
 * Makes sure code compiled into `folder` finds the packages of the project whose root is `projectRoot`, by
 * name, as Node would from the project. Autometa leaves `@autometa/*`, `@cucumber/*` and what `builder.external`
 * lists out of what it bundles, so the bundle (and the compiled config) imports them by name at run time and
 * Node looks them up from where the file sits. In the default cache folder, `node_modules/.cache/autometa`, that
 * reaches the project's `node_modules` and nothing is done. In a folder that does not (`AUTOMETA_CACHE_DIR` in the
 * OS temp folder, a CI cache), `folder/node_modules` is made a link to it.
 *
 * `folder` is one the run owns (its own run folder, or the folder of one compiled config), so the link is never
 * shared by two projects. It is safe for runs at the same time: the link is made in one step, a run that finds it
 * there already checks it points to the same place, and nothing is ever replaced.
 *
 * @throws ModuleCacheLinkError (AM1023) when `folder/node_modules` is something else, or cannot be made.
 */
export const ensureProjectModulesReachable = async (folder: string, projectRoot: string): Promise<void> => {
  const target = projectNodeModules(projectRoot);
  if (target === undefined || reaches(folder, target)) {
    return;
  }
  const link = join(folder, "node_modules");
  try {
    await symlink(target, link, process.platform === "win32" ? "junction" : "dir");
    return;
  } catch (error) {
    // Another run made it first: fine if it is the same link.
    if ((error as NodeJS.ErrnoException).code === "EEXIST" && reaches(folder, target)) {
      return;
    }
    const existing = await lstat(link).then(
      async (stats) =>
        stats.isSymbolicLink()
          ? `a link to ${shown(await readlink(link).catch(() => "somewhere else"))}`
          : "a folder",
      () => undefined
    );
    throw new ModuleCacheLinkError(
      existing === undefined
        ? `Could not link ${shown(link)} to the project's packages in ${shown(target)} ` +
            `(${shown((error as Error).message)}). ` +
            "Use a cache folder inside the project, or one Autometa can write a link in."
        : `${shown(link)} is ${existing}, not the project's packages in ${shown(target)}, ` +
            "so code Autometa compiles there cannot find them. " +
            "Remove it, or use another cache folder (--cache-dir, AUTOMETA_CACHE_DIR).",
      error
    );
  }
};
