import { readdirSync, statSync, watch, type Dirent } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

/** What the watcher needs of the file system, so a test can change it under the watcher. */
export interface WatchFs {
  /** The entries of a folder. Throws when it cannot be read. */
  readdir(dir: string): readonly { readonly name: string; readonly directory: boolean }[];
  /** Watches one folder (not what is below it). Throws when it cannot be watched. */
  watch(dir: string, onEvent: (name: string | null) => void, onError: (error: Error) => void): { close(): void };
  /**
   * Watches a folder and everything below it with the system's own recursive watch (macOS and Windows). The names it reports are
   * relative to `dir`. Throws when it cannot be watched.
   */
  watchTree(dir: string, onEvent: (name: string | null) => void, onError: (error: Error) => void): { close(): void };
  isDirectory(path: string): boolean;
  /** Which folder is at `path`: equal for the same folder, different when another folder took its place. `undefined` when there is none. */
  identity(path: string): string | undefined;
}

export interface WatchFolderOptions {
  /** Folders (absolute) never to look into or watch: the compile cache, what a run writes, `node_modules`, `.git`. */
  readonly ignore?: ((path: string) => boolean) | undefined;
  readonly fs?: WatchFs | undefined;
  /** The platform to watch for, `process.platform` by default. A test names it to run either mode anywhere. */
  readonly platform?: NodeJS.Platform | undefined;
}

const nodeFs: WatchFs = {
  readdir: (dir) => readdirSync(dir, { withFileTypes: true }).map((entry: Dirent) => ({ name: entry.name, directory: entry.isDirectory() })),
  watch: (dir, onEvent, onError) => {
    const watcher = watch(dir, { persistent: true }, (_event, name) => onEvent(name === null ? null : name.toString()));
    watcher.on("error", onError);
    return watcher;
  },
  watchTree: (dir, onEvent, onError) => {
    const watcher = watch(dir, { persistent: true, recursive: true }, (_event, name) => onEvent(name === null ? null : name.toString()));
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
  identity: (path) => {
    try {
      const stats = statSync(path, { bigint: true });
      return stats.isDirectory() ? `${stats.dev}:${stats.ino}` : undefined;
    } catch {
      return undefined;
    }
  },
};

/**
 * Whether the system's recursive watch is used for the platform: FSEvents on macOS and ReadDirectoryChangesW on Windows, one
 * handle on the root. Anywhere else (Linux, where Node implements the recursive mode in JavaScript and fails the whole watch
 * when a folder vanishes) each folder has its own watcher.
 */
const usesNativeTree = (platform: NodeJS.Platform): boolean => platform === "darwin" || platform === "win32";

/** A folder that went away, or stopped being one, or cannot be read by this user: not a reason to stop watching the rest. */
const GONE: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR", "EACCES", "EPERM"]);
const isGone = (error: unknown): boolean => GONE.has((error as NodeJS.ErrnoException | null)?.code ?? "");

/** The files seen in each folder, listed or reported, by absolute path: what a folder that goes away has to report. */
const createKnown = () => {
  const files = new Map<string, Set<string>>();
  return {
    add(dir: string, file: string): void {
      const seen = files.get(dir);
      if (seen === undefined) {
        files.set(dir, new Set([file]));
      } else {
        seen.add(file);
      }
    },
    /** Forgets `dir` and the folders below it, and returns the files seen in them. */
    take(dir: string): string[] {
      const taken: string[] = [];
      for (const [watched, seen] of Array.from(files)) {
        if (watched === dir || watched.startsWith(`${dir}${sep}`)) {
          files.delete(watched);
          taken.push(...seen);
        }
      }
      return taken;
    },
    clear(): void {
      files.clear();
    },
  };
};

type Watcher = { close(): void };

/**
 * Watches a folder and everything below it, and reports the path of each file the system says changed, from `root`. The platform
 * decides how:
 *
 * - on Linux, one watcher for each folder (the folders the caller ignores get none). The tree is listed by this code and not by
 *   `fs.watch`'s own recursive mode, which Node implements in JavaScript there and which fails the whole watch when a folder it
 *   is about to list has been removed. A folder that appears later is watched, and one that another folder replaced at the same
 *   path (the watcher stays with the old one) is watched again;
 * - on macOS and Windows, the system's own recursive watch, one handle on the root. A watcher on every folder is not possible on
 *   Windows, which locks a folder that is open for watching, so a running watch would stop the user renaming or moving their own
 *   folders; the system's recursive watch holds the root only.
 *
 * Both modes behave alike on top of that. The folders the caller ignores are never listed, and what the system says about them is
 * dropped. A folder that is gone by the time it is read is skipped, and so is one that is not readable; only the root itself can
 * fail the watch, and then this throws. A folder that appears later is listed, and the files already in it are reported, since
 * they may have been written before anything was watching them. A folder that goes away (removed, moved out of the tree or into an
 * ignored folder) is reported with every file this code had seen in it and below it, since the system reports the folder alone,
 * and the folder is no file a run reacts to.
 */
export function watchFolder(
  root: string,
  onChange: (file: string) => void,
  onError: (error: Error) => void,
  options: WatchFolderOptions = {}
): Watcher {
  const fs = options.fs ?? nodeFs;
  const ignored = options.ignore ?? ((): boolean => false);
  const platform = options.platform ?? process.platform;
  return usesNativeTree(platform) ? watchNativeTree(root, onChange, onError, fs, ignored) : watchEachFolder(root, onChange, onError, fs, ignored);
}

const asError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)));

/** One watcher for each folder: see {@link watchFolder}. */
function watchEachFolder(
  root: string,
  onChange: (file: string) => void,
  onError: (error: Error) => void,
  fs: WatchFs,
  ignored: (path: string) => boolean
): Watcher {
  const handles = new Map<string, Watcher>();
  /** Which folder each watcher was made for, so a folder that another one replaced is noticed. */
  const identities = new Map<string, string | undefined>();
  const known = createKnown();
  let closed = false;

  /**
   * Stops watching `dir` and the folders below it. When they are gone (`gone`), the files seen in them are reported, since the
   * system reports only the folder, which is no file of any kind: a folder of step files moved out of the tree, or into a folder
   * that is ignored, has to rerun what used them.
   */
  const detach = (dir: string, gone: boolean): void => {
    for (const [watched, handle] of Array.from(handles)) {
      if (watched === dir || watched.startsWith(`${dir}${sep}`)) {
        handles.delete(watched);
        identities.delete(watched);
        handle.close();
      }
    }
    const files = known.take(dir);
    if (gone && !closed) {
      for (const file of files) {
        onChange(relative(root, file));
      }
    }
  };

  /** Whether another folder stands at the path of a watched folder now. */
  const replaced = (path: string): boolean => {
    const was = identities.get(path);
    const now = fs.identity(path);
    return was !== undefined && now !== undefined && was !== now;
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
      } else if (replaced(path)) {
        // The watcher is on the folder that was moved away. Report what it held, then watch what stands there now.
        detach(path, true);
        reattach(path);
      }
    } else if (fs.isDirectory(path)) {
      reattach(path);
    } else {
      known.add(dir, path);
    }
  };

  const reattach = (path: string): void => {
    try {
      attach(path, true);
    } catch (error) {
      onError(asError(error));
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
      // The identity is read before the watch is made: a folder replaced in between is then noticed at its next event.
      identities.set(dir, fs.identity(dir));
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
          known.add(dir, path);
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

  const closeAll = (): void => {
    closed = true;
    for (const handle of handles.values()) {
      handle.close();
    }
    handles.clear();
    identities.clear();
    known.clear();
  };

  try {
    attach(root, false, true);
  } catch (error) {
    closeAll();
    throw error;
  }

  return { close: closeAll };
}

/** The system's recursive watch on the root: see {@link watchFolder}. */
function watchNativeTree(
  root: string,
  onChange: (file: string) => void,
  onError: (error: Error) => void,
  fs: WatchFs,
  ignored: (path: string) => boolean
): Watcher {
  /** The folders seen, with the folder each was when it was seen. The system watches them all, so there is no handle for each. */
  const folders = new Map<string, string | undefined>();
  const known = createKnown();
  let closed = false;

  /** Whether the path is in a folder the caller ignores, or is one. */
  const underIgnored = (path: string): boolean => {
    for (let at = path; at.length > root.length && at !== dirname(at); at = dirname(at)) {
      if (ignored(at)) {
        return true;
      }
    }
    return false;
  };

  /** Forgets `dir` and the folders below it, and reports the files seen in them. */
  const forget = (dir: string): void => {
    for (const folder of Array.from(folders.keys())) {
      if (folder === dir || folder.startsWith(`${dir}${sep}`)) {
        folders.delete(folder);
      }
    }
    for (const file of known.take(dir)) {
      onChange(relative(root, file));
    }
  };

  /** Lists `dir` and what is below it. Throws what the root fails with; for any other folder, a folder that is gone is skipped. */
  const scan = (dir: string, discovered: boolean, isRoot = false): void => {
    if (closed || (!isRoot && ignored(dir))) {
      return;
    }
    let entries: ReturnType<WatchFs["readdir"]>;
    try {
      folders.set(dir, fs.identity(dir));
      entries = fs.readdir(dir);
    } catch (error) {
      folders.delete(dir);
      if (isRoot || !isGone(error)) {
        throw error;
      }
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (ignored(path)) {
        continue;
      }
      if (entry.directory) {
        scan(path, discovered);
      } else {
        known.add(dir, path);
        if (discovered) {
          onChange(relative(root, path));
        }
      }
    }
  };

  const changed = (name: string | null): void => {
    if (closed || name === null || name.length === 0) {
      return;
    }
    const path = join(root, name);
    if (underIgnored(path)) {
      return;
    }
    onChange(relative(root, path));
    if (fs.isDirectory(path)) {
      const seen = folders.has(path);
      if (seen && folders.get(path) === fs.identity(path)) {
        return;
      }
      if (seen) {
        // Another folder stands where the one seen did: report what the old one held, then list the new one.
        forget(path);
      }
      try {
        scan(path, true);
      } catch (error) {
        onError(asError(error));
      }
    } else if (folders.has(path)) {
      forget(path);
    } else {
      known.add(dirname(path), path);
    }
  };

  const handle = fs.watchTree(
    root,
    changed,
    (error) => {
      if (closed) {
        return;
      }
      if (isGone(error)) {
        forget(root);
      } else {
        onError(error);
      }
    }
  );
  const close = (): void => {
    closed = true;
    handle.close();
    folders.clear();
    known.clear();
  };
  try {
    scan(root, false, true);
  } catch (error) {
    close();
    throw error;
  }
  return { close };
}
