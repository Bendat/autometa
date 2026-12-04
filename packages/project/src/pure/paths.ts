/**
 * Path helpers for the pure core. They work on strings only, so the scope rules run in a language
 * server or a browser as well as in Node. Paths may use either slash and may carry a Windows drive
 * (`C:\repo`, `c:/repo`); every helper turns them into forward slashes first. Callers hand in
 * paths measured from the same base, normally the project root. Output paths always use forward
 * slashes.
 */

const WINDOWS_DRIVE = /^[A-Za-z]:\//u;

/** Replaces backslashes with forward slashes. */
export const toPosix = (input: string): string => input.replace(/\\/gu, "/");

/** True for `/x` and `C:/x`. */
export const isAbsolutePath = (input: string): boolean => {
  const posix = toPosix(input);
  return posix.startsWith("/") || WINDOWS_DRIVE.test(posix);
};

/**
 * Collapses `.` and `..` segments and repeated slashes, like `path.posix.normalize`, except that
 * the current folder is the empty string and a trailing slash is dropped (a root keeps its slash:
 * `/` and `C:/`). `normalizePath("./a//b/../c/")` is `"a/c"`; `normalizePath("../x")` is `"../x"`;
 * `normalizePath("C:\\repo\\..\\..")` is `"C:/"`. A path never climbs out of its root.
 */
export const normalizePath = (input: string): string => {
  const posix = toPosix(input);
  const drive = WINDOWS_DRIVE.test(posix) ? posix.slice(0, 2) : undefined;
  const rooted = posix.startsWith("/");
  const absolute = drive !== undefined || rooted;
  const stack: string[] = [];

  for (const segment of (drive !== undefined ? posix.slice(3) : posix).split("/")) {
    if (segment === "" || segment === ".") {
      continue;
    }
    if (segment === "..") {
      const last = stack[stack.length - 1];
      if (last !== undefined && last !== "..") {
        stack.pop();
        continue;
      }
      if (absolute) {
        continue;
      }
    }
    stack.push(segment);
  }

  const prefix = drive !== undefined ? `${drive}/` : rooted ? "/" : "";
  return `${prefix}${stack.join("/")}`;
};

/** How paths are compared. */
export interface PathOptions {
  /**
   * Compare folder and drive names ignoring case, as Windows does. Defaults to true when the code
   * runs on Windows (`process.platform` is `win32`) and false elsewhere; pass it to test either
   * behaviour on any machine.
   */
  readonly caseInsensitive?: boolean | undefined;
}

/** True on Windows, where paths are compared ignoring case. False when there is no `process`. */
export const platformIsCaseInsensitive = (): boolean =>
  typeof process !== "undefined" && process.platform === "win32";

const fold = (segment: string, options: PathOptions | undefined): string =>
  (options?.caseInsensitive ?? platformIsCaseInsensitive()) ? segment.toLowerCase() : segment;

/**
 * An absolute, normalised path. `path` is resolved against `base`, which must itself be absolute,
 * unless it is absolute already. This is how a leading `..` gets a meaning: `absolutePath("/repo/app", "..")`
 * is `/repo`.
 *
 * A root-relative path (`/repo/src`, or `\repo\src`) that has no drive takes the drive of a Windows
 * `base`: `absolutePath("C:/repo", "/repo/src")` is `C:/repo/src`. Without that, it would never match
 * a path under `C:/repo`.
 */
export const absolutePath = (base: string, path: string): string => {
  const posix = toPosix(path);
  const baseDrive = WINDOWS_DRIVE.test(toPosix(base)) ? toPosix(base).slice(0, 2) : undefined;
  if (baseDrive !== undefined && posix.startsWith("/") && !posix.startsWith("//")) {
    return normalizePath(`${baseDrive}${posix}`);
  }
  return normalizePath(isAbsolutePath(path) ? path : `${base}/${path}`);
};

/** The non-empty segments of a path, for example `"a/b/c.ts"` gives `["a", "b", "c.ts"]`. */
export const pathSegments = (input: string): string[] =>
  toPosix(input)
    .split("/")
    .filter((segment) => segment.length > 0);

/**
 * `path.relative` for either platform's paths written with forward or back slashes: how to get from
 * `from` to `to`, with the segments of `to` in their own case. Both must be relative to the same
 * base, or both absolute. When only one is absolute, or the drives differ, there is no relative
 * route and `to` comes back unchanged. Names are compared ignoring case when `options.caseInsensitive`
 * is set (Windows).
 */
export const relativePath = (from: string, to: string, options?: PathOptions): string =>
  relativeRoute(from, to, options) ?? normalizePath(to);

/** The route from `from` to `to`, or `undefined` when there is none (see `relativePath`). */
const relativeRoute = (from: string, to: string, options?: PathOptions): string | undefined => {
  const a = normalizePath(from);
  const b = normalizePath(to);
  if (isAbsolutePath(a) !== isAbsolutePath(b)) {
    return undefined;
  }
  const fromSegments = pathSegments(a);
  const toSegments = pathSegments(b);
  if (
    WINDOWS_DRIVE.test(a) &&
    fold(fromSegments[0] ?? "", options) !== fold(toSegments[0] ?? "", options)
  ) {
    return undefined;
  }

  let shared = 0;
  while (
    shared < fromSegments.length &&
    shared < toSegments.length &&
    fold(fromSegments[shared] ?? "", options) === fold(toSegments[shared] ?? "", options)
  ) {
    shared += 1;
  }

  // A leading `..` in `from` climbs above a base whose name is unknown. Unless `to` shares that
  // `..`, the route depends on what the base is called, so there is no relative answer.
  let fromClimbs = 0;
  while (fromSegments[fromClimbs] === "..") {
    fromClimbs += 1;
  }
  if (shared < fromClimbs) {
    return undefined;
  }

  const up = fromSegments.slice(shared).map(() => "..");
  return [...up, ...toSegments.slice(shared)].join("/");
};

/**
 * True when `file` is `root` or sits below it. An empty `root` is the base folder itself, so any
 * path that stays inside the base is below it. When there is no relative route between the two
 * (one absolute and one relative, different drives, or a `root` that climbs above the base with
 * `..`), `file` is not under `root`.
 */
export const isPathUnder = (file: string, root: string, options?: PathOptions): boolean => {
  const rel = relativeRoute(root, file, options);
  if (rel === undefined) {
    return false;
  }
  if (rel === "") {
    return true;
  }
  return rel !== ".." && !rel.startsWith("../") && !isAbsolutePath(rel);
};

/** The last segment's extension including the dot, or an empty string. */
const extensionOf = (input: string): string => {
  const trimmed = normalizePath(input);
  const name = trimmed.slice(trimmed.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot);
};

const GLOB_MAGIC_CHARACTERS = new Set(["*", "?", "[", "]", "{", "}", "(", ")", "!"]);

/** True when a feature or step root contains a glob character. */
export const hasGlobMagic = (input: string): boolean => /[*?{}()[\]!,@+]/.test(input);

const stripDotSlash = (input: string): string => toPosix(input).replace(/^\.\//u, "");

/**
 * The folder a glob starts in: everything before the first path segment that holds a glob
 * character. `features/**\/*.feature` gives `features`; a plain file path gives its folder.
 */
export const globBaseDirectory = (pattern: string): string => {
  const normalized = stripDotSlash(pattern).replace(/^!/u, "");
  for (let i = 0; i < normalized.length; i += 1) {
    if (!GLOB_MAGIC_CHARACTERS.has(normalized[i] ?? "")) {
      continue;
    }
    const prefix = normalized.slice(0, i);
    const lastSlash = prefix.lastIndexOf("/");
    if (lastSlash <= 0) {
      return ".";
    }
    return prefix.slice(0, lastSlash) || ".";
  }

  if (extensionOf(normalized)) {
    const slash = normalized.lastIndexOf("/");
    return slash === -1 ? "." : normalized.slice(0, slash) || ".";
  }

  return normalized || ".";
};

/**
 * The folders that feature roots point at, longest first, relative to the base the roots are
 * relative to. These are what the `directory` hoisted-feature mode measures a feature against.
 */
export const featureRootDirectories = (patterns: readonly string[] | undefined): string[] => {
  if (!patterns || patterns.length === 0) {
    return [];
  }
  const roots = new Set<string>();
  for (const entry of patterns) {
    const trimmed = entry.trim();
    if (!trimmed) {
      continue;
    }
    const base = hasGlobMagic(trimmed) ? globBaseDirectory(trimmed) : trimmed;
    roots.add(normalizePath(base));
  }
  return Array.from(roots).sort((a, b) => b.length - a.length);
};
