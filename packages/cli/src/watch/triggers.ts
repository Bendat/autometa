import { basename, isAbsolute, relative, resolve, sep } from "node:path";

import { QUARANTINE_FILE } from "@autometa/project/pure";

/** Why a file makes a rerun (D-153 item 1). */
export type TriggerKind = "feature" | "code" | "config" | "quarantine" | "env";

export interface TriggerRules {
  /** The project root: the config's folder. */
  readonly root: string;
  /** The config file, absolute. */
  readonly configFile?: string | undefined;
  /** Folders (or files) the run writes: the cache folder, the Messages file's folder, `builder.outDir`. Absolute. */
  readonly ignore?: readonly string[] | undefined;
}

/** A folder with these names is never looked into, wherever it is. */
const IGNORED_NAMES: ReadonlySet<string> = new Set(["node_modules", ".git", ".autometa"]);

const CODE_FILE = /\.[cm]?[jt]sx?$/u;
const ENV_FILE = /^\.env(?:\..+)?$/u;

/**
 * The files that make a rerun: `.feature` files, code files (`.ts`, `.js` and their `c`, `m` and `x` forms), the config file,
 * `autometa.quarantine.json` and `.env` files. Nothing under `node_modules`, `.git`, `.autometa` or a folder the run writes does.
 * A path is from the project root, or absolute. The filter answers `undefined` for any other file.
 */
export function createTriggerFilter(rules: TriggerRules): (file: string) => TriggerKind | undefined {
  const root = resolve(rules.root);
  const configFile = rules.configFile === undefined ? undefined : resolve(rules.configFile);
  const isIgnored = createIgnoredFilter(rules);

  return (file) => {
    const absolute = isAbsolute(file) ? resolve(file) : resolve(root, file);
    const fromRoot = relative(root, absolute);
    if (fromRoot.length === 0 || fromRoot.startsWith("..") || isAbsolute(fromRoot) || isIgnored(absolute)) {
      return undefined;
    }
    const name = basename(absolute);
    if (configFile !== undefined && absolute === configFile) {
      return "config";
    }
    if (name === QUARANTINE_FILE) {
      return "quarantine";
    }
    if (ENV_FILE.test(name)) {
      return "env";
    }
    if (name.endsWith(".feature")) {
      return "feature";
    }
    return CODE_FILE.test(name) ? "code" : undefined;
  };
}

/**
 * Whether a path is somewhere a watch never looks: under `node_modules`, `.git` or `.autometa` at any depth, or at or under a folder
 * (or file) the run writes. The watcher uses it to leave those folders unwatched, so a run's own writes there (the compile cache,
 * the consumers record, a report) are never scanned and never make a rerun. A path is absolute, or from the project root; the root
 * itself is not ignored.
 */
export function createIgnoredFilter(rules: Pick<TriggerRules, "root" | "ignore">): (path: string) => boolean {
  const root = resolve(rules.root);
  const written = (rules.ignore ?? []).map((path) => resolve(path));

  return (path) => {
    const absolute = isAbsolute(path) ? resolve(path) : resolve(root, path);
    const fromRoot = relative(root, absolute);
    if (fromRoot.length === 0 || fromRoot.startsWith("..") || isAbsolute(fromRoot)) {
      return false;
    }
    if (fromRoot.split(sep).some((segment) => IGNORED_NAMES.has(segment))) {
      return true;
    }
    return written.some((target) => {
      const inside = relative(target, absolute);
      return inside.length === 0 || (!inside.startsWith("..") && !isAbsolute(inside));
    });
  };
}
