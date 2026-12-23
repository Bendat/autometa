import { realpathSync } from "node:fs";
import { lstat, mkdir, readlink, symlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

import { DiagnosticError } from "@autometa/errors";

/** The diagnostic code for a compiled-code folder that cannot be given a way to the project's packages. See the error-code registry. */
export const AM1023 = "AM1023";

/** The folder inside a compile folder that holds the next link, when more than one `node_modules` has to be linked. */
const INNER_FOLDER = "in";

/** Exit code for it: a usage problem with the cache folder, which the user fixes. */
const EXIT_CODE = 2;

/**
 * Thrown when a folder Autometa compiles into, outside the project, already has a `node_modules` of its own
 * that is not the project's, or when a link to one of the project's `node_modules` cannot be made. It carries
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
 * The `node_modules` folders Node looks in for a package imported by name from a file in `folder`: that of the
 * folder, then that of each folder above it, nearest first, each as a real path. A folder that is itself named
 * `node_modules` has none. For a project's root, the first is the one `resolveProjectCacheDir` puts the default
 * cache in.
 */
export const nodeModulesFrom = (folder: string): string[] => {
  const found: string[] = [];
  for (let dir = resolve(folder); ; dir = dirname(dir)) {
    const modules = basename(dir) === "node_modules" ? undefined : real(join(dir, "node_modules"));
    if (modules !== undefined) {
      found.push(modules);
    }
    if (dirname(dir) === dir) {
      return found;
    }
  }
};

/** Makes `folder/node_modules` a link to `target`, or finds that it already is one. */
const linkNodeModules = async (folder: string, target: string): Promise<void> => {
  const link = join(folder, "node_modules");
  try {
    await symlink(target, link, process.platform === "win32" ? "junction" : "dir");
    return;
  } catch (error) {
    // Another run made it first: fine if it is the same link.
    if ((error as NodeJS.ErrnoException).code === "EEXIST" && real(link) === target) {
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

/**
 * Makes sure code compiled into `folder`, or into a folder inside it, finds the packages of the project whose root
 * is `projectRoot`, by name, as Node would from the project. Autometa leaves `@autometa/*`, `@cucumber/*` and what
 * `builder.external` lists out of what it bundles, so the bundle (and the compiled config) imports them by name at
 * run time and Node looks them up from where the file sits. In the default cache folder, `node_modules/.cache/autometa`,
 * that reaches the project's `node_modules` and nothing is done. In a folder that does not (`AUTOMETA_CACHE_DIR` in
 * the OS temp folder, a CI cache), links are made.
 *
 * A project can have more than one `node_modules` to look in: its own and a workspace's above it. Node takes one
 * from each folder on the way up, so each gets a folder: `folder/node_modules` links the farthest that is needed,
 * `folder/in/node_modules` the next, and the code goes in the innermost, where the nearest is met first.
 *
 * `folder` is one the run owns (its own run folder, or the folder of one compiled config), so a link is never
 * shared by two projects. It is safe for runs at the same time: a link is made in one step, a run that finds it
 * there already checks it points to the same place, and nothing is ever replaced.
 *
 * @returns the folder to write the compiled code into: `folder`, or one inside it.
 * @throws ModuleCacheLinkError (AM1023) when a `node_modules` to be linked is already something else, or cannot be made.
 */
export const ensureProjectModulesReachable = async (folder: string, projectRoot: string): Promise<string> => {
  const wanted = nodeModulesFrom(projectRoot);
  // What the folders above see. Not the folder's own `node_modules`: that is a link an earlier load made here.
  const seen = new Set(nodeModulesFrom(dirname(real(folder) ?? resolve(folder))));
  // Up to the farthest one the folder does not see: a nearer one must stay in front of it.
  const needed = wanted.reduce((count, target, index) => (seen.has(target) ? count : index + 1), 0);
  let inner = folder;
  for (const [level, target] of wanted.slice(0, needed).reverse().entries()) {
    if (level > 0) {
      inner = join(inner, INNER_FOLDER);
      await mkdir(inner, { recursive: true });
    }
    await linkNodeModules(inner, target);
  }
  return inner;
};
