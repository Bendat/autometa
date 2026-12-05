import { readFileSync } from "node:fs";
import { SourceMap } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { SourceRef } from "./types";

/**
 * Records where a step, hook or scope was registered: the first stack frame that is the user's
 * code, not Autometa's.
 *
 * A frame is skipped when it is:
 * - a Node internal;
 * - inside an Autometa package (a `@autometa/*` install, a workspace `packages/*` folder, or any
 *   folder whose nearest published `package.json` is named `@autometa/*`).
 *
 * The CLI bundles step files into a cache folder before it imports them, so the user's frame
 * is a position in that bundle. It is mapped back through the bundle's inline source map to the
 * user's own file and line. When the map cannot be read the bundle frame is kept, then (only if
 * the stack holds nothing else) an Autometa frame, so a definition always has some location.
 */
export function captureCallSite(): SourceRef | undefined {
  const prepare = Error.prepareStackTrace;
  try {
    Error.prepareStackTrace = (_error, stack) => stack;
    const capture = Error.captureStackTrace;
    if (typeof capture !== "function") {
      return undefined;
    }
    const error = new Error();
    capture(error, captureCallSite);
    const frames = error.stack as unknown as readonly NodeJS.CallSite[] | undefined;
    if (!frames) {
      return undefined;
    }

    const selected = selectRelevantFrame(frames);
    if (!selected) {
      return undefined;
    }

    return {
      file: selected.file,
      ...(selected.line !== undefined ? { line: selected.line } : {}),
      ...(selected.column !== undefined ? { column: selected.column } : {}),
    } satisfies SourceRef;
  } catch {
    return undefined;
  } finally {
    Error.prepareStackTrace = prepare;
  }
}

interface StackFrameInfo {
  readonly file: string;
  readonly line?: number;
  readonly column?: number;
}

function selectRelevantFrame(frames: readonly NodeJS.CallSite[]): StackFrameInfo | undefined {
  const library: StackFrameInfo[] = [];

  for (const frame of frames) {
    const fileName = frame.getFileName?.();
    if (!fileName) {
      continue;
    }

    const normalized = normalizeStackPath(fileName);
    if (!normalized) {
      continue;
    }

    const comparable = normalized.replace(/\\/g, "/");
    if (isInternalFrame(comparable)) {
      continue;
    }

    const line = frame.getLineNumber?.() ?? undefined;
    const column = frame.getColumnNumber?.() ?? undefined;
    const info: StackFrameInfo = {
      file: normalized,
      ...(line !== undefined ? { line } : {}),
      ...(column !== undefined ? { column } : {}),
    };

    if (isBundleFrame(comparable)) {
      // The user's code, compiled into the CLI's cache: map it back to the source file.
      // It is still the user's frame when the map is missing: it is the first one outside
      // Autometa, and anything further up the stack is the loader's.
      return mapBundleFrame(info) ?? info;
    }

    if (isAutometaPackageFrame(comparable)) {
      library.push(info);
      continue;
    }

    return info;
  }

  return library[0];
}

function normalizeStackPath(candidate: string): string {
  if (candidate.startsWith("node:")) {
    return candidate;
  }
  if (candidate.startsWith("file://")) {
    try {
      return fileURLToPath(candidate);
    } catch {
      return candidate;
    }
  }
  if (!path.isAbsolute(candidate)) {
    return path.resolve(candidate);
  }
  return candidate;
}

function isInternalFrame(candidate: string): boolean {
  if (candidate.startsWith("node:")) {
    return true;
  }
  if (candidate.includes("node:internal")) {
    return true;
  }
  if (candidate.includes("internal/modules")) {
    return true;
  }
  return false;
}

/** Where the CLI writes the step files it has bundled (each carries an inline source map). */
const BUNDLE_FOLDERS = ["/.autometa-cli/cache/", "/.autometa/cache/", "/node_modules/.cache/autometa/"];

function isBundleFrame(candidate: string): boolean {
  return BUNDLE_FOLDERS.some((folder) => candidate.includes(folder));
}

const FRAME_SKIP_PATTERNS = ["/node_modules/@autometa/", "/packages/scopes/", "/packages/runner/"];

function isAutometaPackageFrame(candidate: string): boolean {
  for (const pattern of FRAME_SKIP_PATTERNS) {
    if (candidate.includes(pattern)) {
      return true;
    }
  }
  return isInsidePublishedAutometaPackage(path.dirname(candidate));
}

const packageNameByFolder = new Map<string, string | undefined>();

/**
 * True when the nearest `package.json` above `folder` names a published `@autometa/*` package
 * (a private one, such as an example project, is user code). It covers workspace layouts the
 * path patterns do not, for example `packages/core` or a pnpm store folder.
 */
function isInsidePublishedAutometaPackage(folder: string): boolean {
  const name = packageNameOf(folder);
  return name !== undefined && name.startsWith("@autometa/");
}

function packageNameOf(folder: string): string | undefined {
  if (packageNameByFolder.has(folder)) {
    return packageNameByFolder.get(folder);
  }
  let name: string | undefined;
  let manifest: { name?: unknown; private?: unknown } | undefined;
  try {
    manifest = JSON.parse(readFileSync(path.join(folder, "package.json"), "utf8")) as {
      name?: unknown;
      private?: unknown;
    };
  } catch {
    manifest = undefined;
  }
  if (typeof manifest?.name === "string") {
    // A private package is the user's project: nothing above it is Autometa's.
    name = manifest.private === true ? "" : manifest.name;
  } else {
    // No package.json, or a bare marker such as `{ "type": "commonjs" }`: look one folder up.
    const parent = path.dirname(folder);
    name = parent === folder ? undefined : packageNameOf(parent);
  }
  packageNameByFolder.set(folder, name);
  return name;
}

interface LoadedMap {
  readonly map: SourceMap;
}

const sourceMapByFile = new Map<string, LoadedMap | undefined>();
const INLINE_MAP_PREFIX = "sourceMappingURL=data:application/json;base64,";

/** Maps a position in a bundled file to the original file, line and column, if it has an inline map. */
function mapBundleFrame(frame: StackFrameInfo): StackFrameInfo | undefined {
  if (frame.line === undefined) {
    return undefined;
  }
  const loaded = loadInlineSourceMap(frame.file);
  if (!loaded) {
    return undefined;
  }
  const entry = loaded.map.findEntry(frame.line - 1, (frame.column ?? 1) - 1);
  const source = (entry as { originalSource?: unknown }).originalSource;
  if (typeof source !== "string" || source.length === 0) {
    return undefined;
  }
  const original = source.startsWith("file://")
    ? fileURLToPath(source)
    : path.resolve(path.dirname(frame.file), source);
  const originalLine = (entry as { originalLine?: unknown }).originalLine;
  const originalColumn = (entry as { originalColumn?: unknown }).originalColumn;
  return {
    file: original,
    ...(typeof originalLine === "number" ? { line: originalLine + 1 } : {}),
    ...(typeof originalColumn === "number" ? { column: originalColumn + 1 } : {}),
  };
}

function loadInlineSourceMap(file: string): LoadedMap | undefined {
  if (sourceMapByFile.has(file)) {
    return sourceMapByFile.get(file);
  }
  let loaded: LoadedMap | undefined;
  try {
    const text = readFileSync(file, "utf8");
    const at = text.lastIndexOf(INLINE_MAP_PREFIX);
    if (at !== -1) {
      const encoded = text.slice(at + INLINE_MAP_PREFIX.length).trim();
      const payload = JSON.parse(Buffer.from(encoded, "base64").toString("utf8")) as ConstructorParameters<
        typeof SourceMap
      >[0];
      loaded = { map: new SourceMap(payload) };
    }
  } catch {
    loaded = undefined;
  }
  sourceMapByFile.set(file, loaded);
  return loaded;
}
