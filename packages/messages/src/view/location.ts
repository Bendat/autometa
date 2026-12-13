import type { ViewLocation } from "./types.js";

/** A path written with forward slashes. */
export function toPosix(path: string): string {
  return path.replace(/\\/g, "/");
}

/** Cuts the slashes off the end with a loop: a pattern for it is quadratic on a long run of slashes. */
function trimTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 0 && path.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return path.slice(0, end);
}

/**
 * How a file is written in a view: relative to `root` (forward slashes) when it is inside it, else as given (also with
 * forward slashes). No `node:path`, so the view stays usable where Node is not.
 */
export function createRelativiser(root: string | undefined): (file: string) => string {
  const base = root === undefined ? undefined : trimTrailingSlashes(toPosix(root));
  const drive = base !== undefined && /^[a-z]:\//i.test(base);
  return (file) => {
    const posix = toPosix(file);
    if (base === undefined || base.length === 0) {
      return posix;
    }
    const inside = drive
      ? posix.toLowerCase().startsWith(`${base.toLowerCase()}/`)
      : posix.startsWith(`${base}/`);
    return inside ? posix.slice(base.length + 1) : posix;
  };
}

/** `/C:/repo/a.ts` (what a `file://` URL leaves of a Windows path) is `C:/repo/a.ts`. */
export function fileUrlToPath(url: string): string {
  if (!url.startsWith("file://")) {
    return url;
  }
  let path = url.slice("file://".length);
  try {
    path = decodeURIComponent(path);
  } catch {
    // Leave the text as it is.
  }
  return /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path;
}

/**
 * Reads `file:line:column`, `file:line` or `file` (the form hooks and definitions carry their source in). Done without a
 * regular expression over the whole text, so a long path cannot cause backtracking.
 */
export function parseSourceRef(source: string | undefined): { file: string; line?: number; column?: number } | undefined {
  if (source === undefined || source.length === 0) {
    return undefined;
  }
  const numbers: number[] = [];
  let rest = source;
  while (numbers.length < 2) {
    const colon = rest.lastIndexOf(":");
    const tail = colon > 0 ? rest.slice(colon + 1) : "";
    if (tail.length === 0 || !/^\d+$/.test(tail)) {
      break;
    }
    numbers.unshift(Number(tail));
    rest = rest.slice(0, colon);
  }
  const [line, column] = numbers;
  return {
    file: rest,
    ...(line !== undefined ? { line } : {}),
    ...(column !== undefined ? { column } : {}),
  };
}

/** A `ViewLocation` from a source reference, or `undefined` when it names no line. */
export function locationOfSourceRef(
  source: string | undefined,
  relative: (file: string) => string
): ViewLocation | undefined {
  const parsed = parseSourceRef(source);
  if (parsed?.line === undefined) {
    return undefined;
  }
  return {
    file: relative(fileUrlToPath(parsed.file)),
    line: parsed.line,
    ...(parsed.column !== undefined ? { column: parsed.column } : {}),
  };
}
