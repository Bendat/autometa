import { readdirSync, statSync, type Dirent } from "node:fs";
import { isAbsolute, join, posix } from "node:path";

import { DiagnosticError } from "@autometa/errors";

/** The code of a `modules.discover` folder that cannot be read: it does not exist, is not a folder, or the config's folder is not known. */
export const DISCOVER_CODE = "AM1025";

/** A module as `modules.groups` writes it: a name, or a name with the submodules under it. */
export type DiscoveredModule =
  | string
  | { readonly name: string; readonly title?: string | undefined; readonly submodules?: DiscoveredModule[] | undefined };

export interface DiscoveredGroup {
  readonly root: string;
  readonly modules: DiscoveredModule[];
}

/** A folder that holds a feature or a step file beneath it, and the folders under it that do. */
interface Folder {
  readonly name: string;
  readonly folders: readonly Folder[];
}

/** A code file that is not a declaration file. */
const CODE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/u;
const DECLARATION_FILE = /\.d\.[cm]?ts$/u;
/** `node.ts` (a suite tree node), `orders.steps.ts` and `orders.step.ts`. */

const isFeatureFile = (name: string): boolean => name.endsWith(".feature");

const isStepFile = (name: string): boolean => {
  if (!CODE_FILE.test(name) || DECLARATION_FILE.test(name)) {
    return false;
  }
  const stem = name.slice(0, name.lastIndexOf("."));
  return stem === "node" || (stem.endsWith(".steps") && stem.length > 6) || (stem.endsWith(".step") && stem.length > 5);
};

/** A folder a run never looks in: hidden (`.features`), private (`_shared`) or a package folder. */
const isIgnoredFolder = (name: string): boolean =>
  name.startsWith(".") || name.startsWith("_") || name === "node_modules";

/** Names in code-point order, so the same folders give the same groups on every machine. */
const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const entriesOf = (folder: string): Dirent[] => readdirSync(folder, { withFileTypes: true }).sort((a, b) => byName(a.name, b.name));

/** The folders under `folder` that hold a feature or a step file, at any depth. */
const foldersUnder = (folder: string): { readonly holds: boolean; readonly folders: Folder[] } => {
  let holds = false;
  const folders: Folder[] = [];
  for (const entry of entriesOf(folder)) {
    if (entry.isDirectory()) {
      if (isIgnoredFolder(entry.name)) {
        continue;
      }
      const inner = foldersUnder(join(folder, entry.name));
      if (inner.holds) {
        folders.push({ name: entry.name, folders: inner.folders });
      }
    } else if (isFeatureFile(entry.name) || isStepFile(entry.name)) {
      holds = true;
    }
  }
  return { holds: holds || folders.length > 0, folders };
};

const moduleOf = (folder: Folder): DiscoveredModule =>
  folder.folders.length === 0
    ? folder.name
    : { name: folder.name, submodules: folder.folders.map(moduleOf) };

/** The text without the `/` at either end. A loop, not a pattern: a long run of slashes must cost time in proportion to its length. */
export const trimSlashes = (text: string, ends: "both" | "end" = "both"): string => {
  let start = 0;
  let end = text.length;
  while (ends === "both" && start < end && text[start] === "/") start += 1;
  while (end > start && text[end - 1] === "/") end -= 1;
  return text.slice(start, end);
};

/** `./src/groups/` as `src/groups`: the form a group's `root` is written in. */
export const normalizeDiscoverFolder = (discover: string): string => {
  const normalized = trimSlashes(posix.normalize(discover.trim().replace(/\\/gu, "/")), "end");
  return normalized === "" ? "." : normalized;
};

const discoverFailure = (message: string): DiagnosticError => new DiagnosticError(DISCOVER_CODE, message, { exitCode: 2 });

/**
 * The groups under a folder: each subfolder that holds a feature or a step file is a group named by
 * its folder and rooted there, each folder under a group that does is a module, and the ones under
 * those are submodules. `.`- and `_`-folders, `node_modules`, and folders with no feature and no step
 * file (`node.*`, `*.steps.*`, `*.step.*`) anywhere beneath them are left out. Sorted by name.
 *
 * @param discover - `modules.discover`, relative to `baseDir`.
 * @param baseDir - The config's folder, absolute. Without it `discover` has nothing to be relative to.
 */
export const discoverGroups = (discover: string, baseDir: string | undefined): Record<string, DiscoveredGroup> => {
  const folder = normalizeDiscoverFolder(discover);
  const absolutePath = isAbsolute(folder);
  if (baseDir === undefined && !absolutePath) {
    throw discoverFailure(
      `modules.discover is "${folder}", which is read relative to the config's folder, but this resolve was not given one. ` +
        "Pass `baseDir` (the folder that holds the config) to Config.resolve(), or write the groups out under modules.groups."
    );
  }
  const absolute = absolutePath || baseDir === undefined ? folder : join(baseDir, ...folder.split("/"));
  let isFolder: boolean;
  try {
    isFolder = statSync(absolute).isDirectory();
  } catch {
    throw discoverFailure(
      `modules.discover names "${folder}", which does not exist (looked for ${absolute.replace(/\\/gu, "/")}). ` +
        "It is relative to the config's folder. Create it, correct the name, or write the groups out under modules.groups."
    );
  }
  if (!isFolder) {
    throw discoverFailure(`modules.discover names "${folder}", which is not a folder. Name the folder that holds one folder per group.`);
  }

  const groups: Record<string, DiscoveredGroup> = {};
  for (const group of foldersUnder(absolute).folders) {
    groups[group.name] = { root: posix.join(folder, group.name), modules: group.folders.map(moduleOf) };
  }
  return groups;
};

type Written = { readonly root: string; readonly title?: string | undefined; readonly modules: readonly DiscoveredModule[] };

const nameOfModule = (declaration: DiscoveredModule): string =>
  trimSlashes((typeof declaration === "string" ? declaration : declaration.name).trim().replace(/\\/gu, "/"));

const normalizeRoot = (root: string): string => normalizeDiscoverFolder(root);

/**
 * Written `modules.groups` entries merged with the discovered ones:
 *
 * - A written group wins over a discovered group of the same name, and over the discovered group at
 *   the same root (which is how a group is renamed). The two never both appear. A written `title` is kept.
 * - Where the written group and the discovered group share a root, their modules merge: a written
 *   module is kept as written, a discovered module of the same name is dropped (its submodules with
 *   it), and the other discovered modules are added after the written ones. `modules: []` is no
 *   modules written, so it merges with nothing: the group is opted out of module discovery.
 * - Any other written group is kept as written.
 * - Written groups come first, in the order they were written; the discovered groups follow, sorted.
 */
/** A written group's title, when it has one: spread into the merged group, so a group without one stays as it was. */
const titled = (group: Written): { title?: string } => (group.title !== undefined ? { title: group.title } : {});

export const mergeDiscoveredGroups = (
  written: Readonly<Record<string, Written>> | undefined,
  discovered: Readonly<Record<string, DiscoveredGroup>>
): Record<string, { root: string; title?: string; modules: DiscoveredModule[] }> => {
  const merged: Record<string, { root: string; title?: string; modules: DiscoveredModule[] }> = {};
  const replaced = new Set<string>();

  for (const [name, group] of Object.entries(written ?? {})) {
    const root = normalizeRoot(group.root);
    const sameName = discovered[name];
    const sameRoot = Object.entries(discovered).find(([, candidate]) => normalizeRoot(candidate.root) === root);
    for (const key of [sameName !== undefined ? name : undefined, sameRoot?.[0]]) {
      if (key !== undefined) {
        replaced.add(key);
      }
    }

    const found = sameRoot?.[1];
    if (found === undefined || group.modules.length === 0) {
      merged[name] = { root: group.root, ...titled(group), modules: [...group.modules] };
      continue;
    }
    const writtenNames = new Set(group.modules.map(nameOfModule));
    merged[name] = {
      root: group.root,
      ...titled(group),
      modules: [...group.modules, ...found.modules.filter((module) => !writtenNames.has(nameOfModule(module)))],
    };
  }

  for (const [name, group] of Object.entries(discovered)) {
    if (!replaced.has(name)) {
      merged[name] = { root: group.root, modules: [...group.modules] };
    }
  }
  return merged;
};
