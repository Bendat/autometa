import { readdirSync, statSync, watch, type Dirent } from "node:fs";
import { join, relative, sep } from "node:path";

/** What the watcher needs of the file system, so a test can change it under the watcher. */
export interface WatchFs {
  /** The entries of a folder. Throws when it cannot be read. */
  readdir(dir: string): readonly { readonly name: string; readonly directory: boolean }[];
  /** Watches one folder (not what is below it). Throws when it cannot be watched. */
  watch(dir: string, onEvent: (name: string | null) => void, onError: (error: Error) => void): { close(): void };
  isDirectory(path: string): boolean;
}

export interface WatchFolderOptions {
  /** Folders (absolute) never to look into or watch: the compile cache, what a run writes, `node_modules`, `.git`. */
  readonly ignore?: ((path: string) => boolean) | undefined;
  readonly fs?: WatchFs | undefined;
}

const nodeFs: WatchFs = {
  readdir: (dir) => readdirSync(dir, { withFileTypes: true }).map((entry: Dirent) => ({ name: entry.name, directory: entry.isDirectory() })),
  watch: (dir, onEvent, onError) => {
    const watcher = watch(dir, { persistent: true }, (_event, name) => onEvent(name === null ? null : name.toString()));
    watcher.on("error", onError);
    return watcher;
  },
  isDirectory: (path) => {
    try {
      return statSync(path).isDirectory();
    } catch {
      return false;
    }
  },
};

/** A folder that went away, or stopped being one, or cannot be read by this user: not a reason to stop watching the rest. */
const GONE: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR", "EACCES", "EPERM"]);
const isGone = (error: unknown): boolean => GONE.has((error as NodeJS.ErrnoException | null)?.code ?? "");

/**
 * Watches a folder and everything below it, one watcher for each folder (the folders the caller ignores get none). The tree is
 * listed by this code and not by `fs.watch`'s own recursive mode, which fails the whole watch when a folder it is about to list
 * has been removed: a folder that is gone by the time it is read is skipped here, and so is one that is not readable. Only the
 * root itself can fail the watch, and then this throws.
 *
 * `onChange` gets the path of each file the system reports, from `root`; a folder that appears later is watched, and the files
 * already in it are reported, since they may have been written before its watcher was in place. A folder that goes away (removed,
 * moved out of the tree or into an ignored folder) is reported with every file this code had seen in it and below it, since the
 * system reports the folder alone, and the folder is no file a run reacts to.
 */
export function watchFolder(
  root: string,
  onChange: (file: string) => void,
  onError: (error: Error) => void,
  options: WatchFolderOptions = {}
): { close(): void } {
  const fs = options.fs ?? nodeFs;
  const ignored = options.ignore ?? ((): boolean => false);
  const handles = new Map<string, { close(): void }>();
  /** The files this code has seen in each watched folder, listed or reported, by absolute path. */
  const known = new Map<string, Set<string>>();
  let closed = false;

  const know = (dir: string, file: string): void => {
    const files = known.get(dir);
    if (files === undefined) {
      known.set(dir, new Set([file]));
    } else {
      files.add(file);
    }
  };

  /**
   * Stops watching `dir` and the folders below it. When they are gone (`gone`), the files seen in them are reported, since the
   * system reports only the folder, which is no file of any kind: a folder of step files moved out of the tree, or into a folder
   * that is ignored, has to rerun what used them.
   */
  const detach = (dir: string, gone: boolean): void => {
    for (const [watched, handle] of Array.from(handles)) {
      if (watched === dir || watched.startsWith(`${dir}${sep}`)) {
        handles.delete(watched);
        handle.close();
        const files = known.get(watched);
        known.delete(watched);
        if (gone && !closed) {
          for (const file of files ?? []) {
            onChange(relative(root, file));
          }
        }
      }
    }
  };

  const changed = (dir: string, name: string | null): void => {
    if (closed || name === null || name.length === 0) {
      return;
    }
    const path = join(dir, name);
    if (ignored(path)) {
      return;
    }
    onChange(relative(root, path));
    if (handles.has(path)) {
      if (!fs.isDirectory(path)) {
        detach(path, true);
      }
    } else if (fs.isDirectory(path)) {
      try {
        attach(path, true);
      } catch (error) {
        onError(error instanceof Error ? error : new Error(String(error)));
      }
    } else {
      know(dir, path);
    }
  };

  const failed = (dir: string, error: Error): void => {
    if (closed) {
      return;
    }
    if (isGone(error)) {
      detach(dir, true);
    } else {
      onError(error);
    }
  };

  /** Watches `dir` and what is below it. Throws what the root fails with; for any other folder, a folder that is gone is skipped. */
  function attach(dir: string, discovered: boolean, isRoot = false): void {
    if (closed || handles.has(dir) || (!isRoot && ignored(dir))) {
      return;
    }
    try {
      handles.set(
        dir,
        fs.watch(
          dir,
          (name) => changed(dir, name),
          (error) => failed(dir, error)
        )
      );
      for (const entry of fs.readdir(dir)) {
        const path = join(dir, entry.name);
        if (ignored(path)) {
          continue;
        }
        if (entry.directory) {
          attach(path, discovered);
        } else {
          know(dir, path);
          if (discovered) {
            onChange(relative(root, path));
          }
        }
      }
    } catch (error) {
      const fatal = isRoot || !isGone(error);
      detach(dir, !fatal);
      if (fatal) {
        throw error;
      }
    }
  }

  try {
    attach(root, false, true);
  } catch (error) {
    closed = true;
    for (const handle of handles.values()) {
      handle.close();
    }
    handles.clear();
    known.clear();
    throw error;
  }

  return {
    close: () => {
      closed = true;
      for (const handle of handles.values()) {
        handle.close();
      }
      handles.clear();
      known.clear();
    },
  };
}
