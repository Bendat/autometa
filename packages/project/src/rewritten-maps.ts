import { SourceMap } from "node:module";

/** What an inline source map comment starts with, whatever its parameters (`;charset=utf-8`) and encoding. */
export const INLINE_MAP = "sourceMappingURL=data:application/json;";

const BASE64 = ";base64,";

/** The key `@autometa/scopes` reads the same registry by: see `captureCallSite`. */
const REGISTRY = Symbol.for("@autometa/call-site/source-maps");

/**
 * The source maps of the files the loader rewrote before running them in memory (decorated step files), by file path.
 *
 * Such a file runs from memory under its own path, so a stack frame names the file as the author wrote it with a position in
 * the rewritten code, and the file on disk has no map to read. The registry is on `globalThis` under a shared key because the
 * user's step files import their own copy of `@autometa/scopes`, which is not the copy that loads them.
 */
const registry = (): Map<string, unknown> => {
  const holder = globalThis as { [key: symbol]: Map<string, unknown> | undefined };
  return (holder[REGISTRY] ??= new Map<string, unknown>());
};

const parsed = new WeakMap<object, SourceMap | undefined>();

/** A file read plainly again must not keep the map of an earlier, rewritten load. */
export const forgetRewrittenMap = (file: string): void => {
  registry().delete(file);
};

/** Keeps the map at the end of `code`, when it has an inline one, as the map of `file`. */
export const keepRewrittenMap = (file: string, code: string): void => {
  const at = code.lastIndexOf(INLINE_MAP);
  const start = at === -1 ? -1 : code.indexOf(BASE64, at);
  if (start === -1) {
    return;
  }
  try {
    const encoded = code.slice(start + BASE64.length).trim();
    registry().set(file, JSON.parse(Buffer.from(encoded, "base64").toString("utf8")));
  } catch {
    // An unreadable map leaves the lines as they are.
  }
};

/** The position in `file` as the author wrote it, for a position in what ran. A file that was not rewritten keeps its own. */
export const originalPosition = (
  file: string,
  line: number,
  column = 1
): { readonly line: number; readonly column: number } | undefined => {
  const payload = registry().get(file);
  if (typeof payload !== "object" || payload === null) {
    return undefined;
  }
  if (!parsed.has(payload)) {
    try {
      parsed.set(payload, new SourceMap(payload as ConstructorParameters<typeof SourceMap>[0]));
    } catch {
      parsed.set(payload, undefined);
    }
  }
  const entry = parsed.get(payload)?.findEntry(line - 1, column - 1) as
    | { originalLine?: unknown; originalColumn?: unknown }
    | undefined;
  if (typeof entry?.originalLine !== "number") {
    return undefined;
  }
  return { line: entry.originalLine + 1, column: typeof entry.originalColumn === "number" ? entry.originalColumn + 1 : 1 };
};
