/**
 * POSIX path helpers for the pure core. They work on strings only, so the scope rules run in a
 * language server or a browser as well as in Node. Callers hand in paths with forward slashes
 * (the CLI converts Windows separators first), all relative to the same base, normally the
 * project root.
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
 * the current folder is the empty string and a trailing slash is dropped.
 * `normalizePath("./a//b/../c/")` is `"a/c"`; `normalizePath("../x")` is `"../x"`.
 */
export const normalizePath = (input: string): string => {
  const posix = toPosix(input);
  const absolute = isAbsolutePath(posix);
  const segments = posix.split("/");
  const prefix = posix.startsWith("/") ? "/" : "";
  const stack: string[] = [];

  segments.forEach((segment, index) => {
    if (segment === "" || segment === ".") {
      return;
    }
    // A drive letter stays the first segment of an absolute path.
    if (index === 0 && absolute && WINDOWS_DRIVE.test(posix)) {
      stack.push(segment);
      return;
    }
    if (segment === "..") {
      const last = stack[stack.length - 1];
      if (last !== undefined && last !== "..") {
        // Never climb out of an absolute root or a drive.
        if (!(absolute && stack.length === 1 && WINDOWS_DRIVE.test(posix))) {
          stack.pop();
        }
        return;
      }
      if (absolute) {
        return;
      }
    }
    stack.push(segment);
  });

  return `${prefix}${stack.join("/")}`;
};

/**
 * An absolute, normalised path. `path` is resolved against `base`, which must itself be absolute,
 * unless it is absolute already. This is how a leading `..` gets a meaning: `absolutePath("/repo/app", "..")`
 * is `/repo`.
 */
export const absolutePath = (base: string, path: string): string =>
  normalizePath(isAbsolutePath(path) ? path : `${base}/${path}`);

/** The non-empty segments of a path, for example `"a/b/c.ts"` gives `["a", "b", "c.ts"]`. */
export const pathSegments = (input: string): string[] =>
  toPosix(input)
    .split("/")
    .filter((segment) => segment.length > 0);

/**
 * `path.posix.relative` for normalised inputs: how to get from `from` to `to`. Both must be
 * relative to the same base, or both absolute. When only one is absolute, or the drives differ,
 * there is no relative route and `to` comes back unchanged.
 */
export const relativePath = (from: string, to: string): string => {
  const a = normalizePath(from);
  const b = normalizePath(to);
  if (isAbsolutePath(a) !== isAbsolutePath(b)) {
    return b;
  }
  const fromSegments = pathSegments(a);
  const toSegments = pathSegments(b);
  if (
    isAbsolutePath(a) &&
    WINDOWS_DRIVE.test(a) &&
    fromSegments[0]?.toLowerCase() !== toSegments[0]?.toLowerCase()
  ) {
    return b;
  }

  let shared = 0;
  while (
    shared < fromSegments.length &&
    shared < toSegments.length &&
    fromSegments[shared] === toSegments[shared]
  ) {
    shared += 1;
  }
  const up = fromSegments.slice(shared).map(() => "..");
  return [...up, ...toSegments.slice(shared)].join("/");
};

/**
 * True when `file` is `root` or sits below it. An empty `root` is the base folder itself, so any
 * path that stays inside the base is below it.
 */
export const isPathUnder = (file: string, root: string): boolean => {
  const rel = relativePath(root, file);
  if (rel === "") {
    return true;
  }
  return !rel.startsWith("..") && !isAbsolutePath(rel);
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
