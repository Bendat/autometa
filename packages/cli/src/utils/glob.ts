import fg from "fast-glob";
import { isAbsolute, resolve, sep } from "node:path";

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
