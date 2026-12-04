import { readdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { AM1001, ProjectError } from "./diagnostics";

/** Environment variable that names the config file; the CLI sets it from `-c/--config`. */
export const CONFIG_ENV_VAR = "AUTOMETA_CONFIG";

/**
 * Extensions a config file may have, in the order they are tried when a folder holds more than
 * one file of the same name.
 */
export const CONFIG_EXTENSIONS = ["ts", "mts", "cts", "js", "mjs", "cjs"] as const;

/** How many folders the upward search visits at most, starting folder included. */
export const MAX_SEARCH_DEPTH = 50;

const NAMED_CONFIG_PATTERN = new RegExp(
  `^autometa\\.[A-Za-z0-9_-]+\\.config\\.(?:${CONFIG_EXTENSIONS.join("|")})$`,
  "u"
);

/** How a config file was chosen. */
export type ConfigSource = "option" | "environment" | "search";

export interface FindConfigOptions {
  /** Folder the search starts from. Defaults to `process.cwd()`. */
  readonly cwd?: string | undefined;
  /**
   * An explicit config file, for example from `-c/--config`. Relative paths resolve against
   * `cwd`. When set, nothing is searched.
   */
  readonly configPath?: string | undefined;
  /** Environment to read `AUTOMETA_CONFIG` from. Defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv | undefined;
}

export interface FoundConfig {
  /** Absolute path of the config file. */
  readonly path: string;
  /** Absolute path of the folder holding it, which is the project root. */
  readonly dir: string;
  /** Whether the path came from the option, from `AUTOMETA_CONFIG` or from the search. */
  readonly source: ConfigSource;
}

interface SearchResult {
  readonly found: string | undefined;
  readonly searched: readonly string[];
}

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/**
 * The config file in one folder, or `undefined`.
 *
 * 1. The plain name, `autometa.config.<ext>`, trying the extensions in `CONFIG_EXTENSIONS` order.
 * 2. Otherwise a named variant, `autometa.<name>.config.<ext>`: the one with the shortest
 *    file name, then the alphabetically first.
 */
export const findConfigInFolder = (dir: string): string | undefined => {
  for (const ext of CONFIG_EXTENSIONS) {
    const candidate = resolve(dir, `autometa.config.${ext}`);
    if (isFile(candidate)) {
      return candidate;
    }
  }

  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return undefined;
  }

  const [best] = entries
    .filter((name) => NAMED_CONFIG_PATTERN.test(name) && isFile(resolve(dir, name)))
    .sort((a, b) => (a.length === b.length ? a.localeCompare(b) : a.length - b.length));
  return best === undefined ? undefined : resolve(dir, best);
};

const search = (startDir: string): SearchResult => {
  const searched: string[] = [];
  let current = startDir;
  for (let depth = 0; depth < MAX_SEARCH_DEPTH; depth += 1) {
    searched.push(current);
    const found = findConfigInFolder(current);
    if (found) {
      return { found, searched };
    }
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return { found: undefined, searched };
};

const explicitPath = (
  options: FindConfigOptions,
  cwd: string
): { readonly path: string; readonly source: ConfigSource; readonly label: string } | undefined => {
  const fromOption = options.configPath?.trim();
  if (fromOption) {
    return { path: resolve(cwd, fromOption), source: "option", label: "the config option" };
  }
  const fromEnv = (options.env ?? process.env)[CONFIG_ENV_VAR]?.trim();
  if (fromEnv) {
    return { path: resolve(cwd, fromEnv), source: "environment", label: CONFIG_ENV_VAR };
  }
  return undefined;
};

const notFound = (cwd: string, searched: readonly string[]): ProjectError =>
  new ProjectError([
    {
      code: AM1001,
      severity: "error",
      message:
        `No Autometa config file found, starting from "${cwd}" and searching up ` +
        `${searched.length} folder${searched.length === 1 ? "" : "s"} (to "${searched[searched.length - 1] ?? cwd}"). ` +
        `Expected autometa.config.{${CONFIG_EXTENSIONS.join(",")}} ` +
        `or autometa.<name>.config.{${CONFIG_EXTENSIONS.join(",")}}. ` +
        `Pass a file with -c/--config or ${CONFIG_ENV_VAR}.`,
    },
  ]);

/**
 * Finds the project's config file, or returns `undefined` when there is none.
 *
 * Search order, first hit wins:
 * 1. `options.configPath` (the CLI's `-c/--config`).
 * 2. The `AUTOMETA_CONFIG` environment variable (the CLI sets it for the runners it starts).
 * 3. Upward from `options.cwd`: in each folder `autometa.config.<ext>`, then the shortest
 *    `autometa.<name>.config.<ext>`, then the parent folder, for at most 50 folders.
 *
 * An explicit path that names a missing file is an error (AM1001), not a reason to search on.
 */
export const findConfig = (options: FindConfigOptions = {}): FoundConfig | undefined => {
  const cwd = resolve(options.cwd ?? process.cwd());
  const explicit = explicitPath(options, cwd);

  if (explicit) {
    if (!isFile(explicit.path)) {
      throw new ProjectError([
        {
          code: AM1001,
          severity: "error",
          message: `Config file not found at "${explicit.path}" (from ${explicit.label}).`,
          configPath: explicit.path,
        },
      ]);
    }
    return { path: explicit.path, dir: dirname(explicit.path), source: explicit.source };
  }

  const { found } = search(cwd);
  return found ? { path: found, dir: dirname(found), source: "search" } : undefined;
};

/** Like `findConfig`, but a missing config is an AM1001 error that lists where it looked. */
export const requireConfig = (options: FindConfigOptions = {}): FoundConfig => {
  const found = findConfig(options);
  if (found) {
    return found;
  }
  const cwd = resolve(options.cwd ?? process.cwd());
  throw notFound(cwd, search(cwd).searched);
};

/**
 * The project root: the folder that holds the config file. Every relative path in the config
 * (roots, group roots, globs) resolves against it, wherever the command runs from.
 */
export const resolveProjectRoot = (configPath: string): string => dirname(resolve(configPath));
