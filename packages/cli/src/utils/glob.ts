import fg from "fast-glob";
import { isAbsolute, resolve, sep } from "node:path";

/**
 * A path as a glob that matches only that file. `autometa run` expands every feature argument with
 * fast-glob, so `case[1].feature` would match `case1.feature`. Each special character goes in a character
 * class (`[[]`), which fast-glob reads the same on every platform; a backslash escape would not survive
 * Windows path handling.
 */
export const escapeGlob = (path: string): string => path.replace(/[*?[\]{}()+]/gu, "[$&]");

export async function expandFilePatterns(
  patterns: readonly string[] | undefined,
  cwd: string
): Promise<string[]> {
  if (!patterns || patterns.length === 0) {
    return [];
  }

  // fast-glob reads a backslash as an escape, so on Windows the absolute pattern must use forward
  // slashes. Elsewhere a backslash may be a deliberate escape and is left alone.
  const normalized: string[] = patterns.map((pattern) => {
    const absolute = isAbsolute(pattern) ? pattern : resolve(cwd, pattern);
    return sep === "\\" ? absolute.split("\\").join("/") : absolute;
  });

  const entries = (await fg(normalized, {
    cwd,
    absolute: true,
    onlyFiles: true,
    unique: true,
    followSymbolicLinks: true,
  })) as string[];

  return entries.sort((a, b) => a.localeCompare(b));
}
