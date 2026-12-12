import fg from "fast-glob";
import { sep } from "node:path";

/** A pattern as fast-glob reads it: on Windows a backslash is a separator, not an escape. */
const asGlobInput = (pattern: string): string => (sep === "\\" ? pattern.split("\\").join("/") : pattern);

/**
 * True when fast-glob, which expands every feature argument (`expandFilePatterns`), reads the pattern as a glob. `@`,
 * `+`, `,` and `(` on their own are file name characters to it, so `features/@smoke/a.feature` is a path; `@(a|b)`,
 * `{a,b}`, `*`, `?` and `[ab]` are glob syntax.
 */
export const isGlobPattern = (pattern: string): boolean => fg.isDynamicPattern(asGlobInput(pattern));
