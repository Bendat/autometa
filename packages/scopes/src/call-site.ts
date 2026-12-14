import { readFileSync } from "node:fs";
import { SourceMap } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { sharedState } from "@autometa/errors";

import type { SourceRef } from "./types";

/**
 * Records where a step, hook or scope was registered: the first stack frame that is the user's
 * code, not Autometa's.
 *
 * A frame is skipped when it is:
 * - a Node internal;
 * - inside an Autometa package, found by the owning package's name and not by folder name (a
 *   `@autometa/*` install, any file of `@autometa/scopes`, `@autometa/runner` or `@autometa/suite-tree`, or the `dist` folder
 *   of any published `@autometa/*` package).
 *
 * The CLI bundles step files into a cache folder before it imports them, so the user's frame
 * is a position in that bundle. Any frame whose file carries an inline source map is mapped back
 * through it to the user's own file and line, whatever folder it is in (a custom `--cache-dir`
 * included). The file is read at most once. When the map cannot be read the bundle frame is kept, then (only if
 * the stack holds nothing else) an Autometa frame, so a definition always has some location.
 *
 * Under Vitest and Jest the step file is transformed in memory, and the runner keeps the map: it installs its own
 * `Error.prepareStackTrace`, which formats a stack through that map. The raw frame is a position in the transformed code,
 * so the selected frame is handed to the runner's function and the position is read back from the line it formats. Node's
 * own formatting (no function installed) is left alone: the standalone runtime has no in-memory map.
 */
export function captureCallSite(options: CaptureOptions = {}): SourceRef | undefined {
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
    // Put the host's function back before it is called below.
    Error.prepareStackTrace = prepare;
    if (!frames) {
      return undefined;
    }

    const chosen = selectRelevantFrame(frames, options.registeredBy === "library", options.through ?? []);
    if (!chosen) {
      return undefined;
    }
    const selected = chosen.mapped || typeof prepare !== "function" ? chosen.info : mapThroughHost(prepare, error, chosen);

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

/**
 * `registeredBy: "library"` is for a registration that may be written inside an `@autometa/*` package, such as a step pack
 * that ships in one. Only the packages that register on the user's behalf (and `@autometa/autometa`, which re-exports them) are
 * skipped, so the first frame of the pack's own code is the location, and not a frame inside the registering package.
 */
export interface CaptureOptions {
  readonly registeredBy?: "user" | "library";
  /**
   * Packages (by name) the call went through on its way from the user's code, such as `@autometa/http` for a mapping that
   * `defineHttpSteps` turns into steps. Every file of such a package, source or built, wherever it is installed, is
   * skipped as Autometa's own, so the location is the first frame of the code that called the package. Found by the owning
   * package's name, as the rest of the skipping is: not by a path.
   */
  readonly through?: readonly string[];
}

interface StackFrameInfo {
  readonly file: string;
  readonly line?: number;
  readonly column?: number;
}

interface ChosenFrame {
  readonly info: StackFrameInfo;
  /** The frame as the engine gave it, which the host's own `prepareStackTrace` can map. */
  readonly raw: NodeJS.CallSite;
  /** True when an inline source map already mapped it. */
  readonly mapped: boolean;
}

type HostPrepare = (error: Error, stack: NodeJS.CallSite[]) => unknown;

/**
 * Asks the runner's `Error.prepareStackTrace` (Vitest and Jest install one that applies their transform's source map)
 * to format the one selected frame, and reads the position back. A runner that returns something else than a string, throws
 * or formats a line this cannot read leaves the frame as the engine gave it.
 */
function mapThroughHost(prepare: HostPrepare, error: Error, chosen: ChosenFrame): StackFrameInfo {
  try {
    const formatted = prepare(error, [chosen.raw]);
    if (typeof formatted === "string") {
      return parseFormattedFrame(formatted) ?? chosen.info;
    }
  } catch {
    // The runner could not map it: keep the position the engine gave.
  }
  return chosen.info;
}

/**
 * Reads the position from a stack as a runner formats it: the first `    at ...` line, either `at name (location)` or
 * `at location`, where location is `file:line:column`, with or without the column. The file may be a path (POSIX or
 * Windows, with its drive letter) or a `file://` URL. Returns `undefined` for anything else.
 */
export function parseFormattedFrame(stack: string): StackFrameInfo | undefined {
  for (const raw of stack.split("\n")) {
    const line = raw.trim();
    if (!line.startsWith("at ")) {
      continue;
    }
    let location = line.slice(3);
    if (location.endsWith(")")) {
      const open = location.indexOf(" (");
      if (open !== -1) {
        location = location.slice(open + 2, -1);
      }
    }
    const match = /^(.+?):(\d+)(?::(\d+))?$/.exec(location);
    if (!match) {
      return undefined;
    }
    const file = normalizeStackPath(match[1] as string);
    const lineNumber = Number(match[2]);
    return {
      file,
      line: lineNumber,
      ...(match[3] !== undefined ? { column: Number(match[3]) } : {}),
    };
  }
  return undefined;
}

function selectRelevantFrame(frames: readonly NodeJS.CallSite[], forLibrary: boolean, through: readonly string[]): ChosenFrame | undefined {
  const library: ChosenFrame[] = [];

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

    if (isInPackageNamed(comparable, through) || (forLibrary ? isRegisteringPackageFrame(comparable) : isAutometaPackageFrame(comparable))) {
      library.push({ info, raw: frame, mapped: false });
      continue;
    }

    // The first frame outside Autometa is the user's. When it is a bundle (a file with an inline
    // source map, wherever the CLI put it) it is mapped back to the source file; when the map
    // cannot be read the bundle frame stays, as anything further up the stack is the loader's.
    const bundle = mapBundleFrame(info);
    return { info: bundle ?? info, raw: frame, mapped: bundle !== undefined };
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

const FRAME_SKIP_PATTERNS = ["/node_modules/@autometa/"];

/**
 * Packages whose every file is Autometa's own, source included: these register steps on the user's
 * behalf, so a frame in them (running from a workspace checkout, as the tests do) is never the
 * user's. Matched by the owning package's name, not by folder name, so a project folder that
 * happens to be called `packages/runner` is the user's code.
 */
const REGISTERING_PACKAGES = new Set(["@autometa/scopes", "@autometa/runner", "@autometa/suite-tree"]);

/** A frame in the packages that register steps for a library: their own files, whichever folder they sit in. */
function isRegisteringPackageFrame(file: string): boolean {
  const owner = owningPackageOf(path.dirname(file));
  return owner !== undefined && (REGISTERING_PACKAGES.has(owner.name) || owner.name === "@autometa/autometa");
}

/** A frame in a file of one of the packages `through` names, whichever folder the package sits in. */
function isInPackageNamed(file: string, names: readonly string[]): boolean {
  if (names.length === 0) {
    return false;
  }
  const owner = owningPackageOf(path.dirname(file));
  return owner !== undefined && names.includes(owner.name);
}

function isAutometaPackageFrame(candidate: string): boolean {
  for (const pattern of FRAME_SKIP_PATTERNS) {
    if (candidate.includes(pattern)) {
      return true;
    }
  }
  return isInsideAutometaPackage(candidate);
}

interface OwningPackage {
  /** The package's name, or `""` for a private one (the user's project). */
  readonly name: string;
  readonly folder: string;
}

const owningPackageByFolder = new Map<string, OwningPackage | undefined>();

/**
 * True when `file` belongs to Autometa: any file of the `scopes`, `runner` or `suite-tree` package (by the nearest
 * named `package.json`), or built output (`dist/`) of any other published `@autometa/*` package: the
 * file sits under that package's `dist` folder. It covers layouts the path patterns do not, such as `packages/autometa/dist`
 * or a pnpm store folder. Source files are not matched: a project's own step files can live in a
 * folder that belongs to such a package (Autometa's own tests do), and a private package is the
 * user's project.
 */
function isInsideAutometaPackage(file: string): boolean {
  const owner = owningPackageOf(path.dirname(file));
  if (owner === undefined || !owner.name.startsWith("@autometa/")) {
    return false;
  }
  if (REGISTERING_PACKAGES.has(owner.name)) {
    return true;
  }
  const relative = path.relative(owner.folder, file).split(path.sep);
  return relative[0] === "dist";
}

function owningPackageOf(folder: string): OwningPackage | undefined {
  if (owningPackageByFolder.has(folder)) {
    return owningPackageByFolder.get(folder);
  }
  let manifest: { name?: unknown; private?: unknown } | undefined;
  try {
    manifest = JSON.parse(readFileSync(path.join(folder, "package.json"), "utf8")) as {
      name?: unknown;
      private?: unknown;
    };
  } catch {
    manifest = undefined;
  }
  let owner: OwningPackage | undefined;
  if (typeof manifest?.name === "string") {
    owner = { name: manifest.private === true ? "" : manifest.name, folder };
  } else {
    // No package.json, or a bare marker such as `{ "type": "commonjs" }`: look one folder up.
    const parent = path.dirname(folder);
    owner = parent === folder ? undefined : owningPackageOf(parent);
  }
  owningPackageByFolder.set(folder, owner);
  return owner;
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
  const registered = mapRegisteredFrame(frame);
  if (registered) {
    return registered;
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

/**
 * The source maps of files that the project loader rewrote before running them in memory (decorated step files, for the
 * preflight and `autometa steps`), by file path. Such a file runs under its own path, so a stack frame names the file as the
 * author wrote it with a position in the rewritten code, and the file on disk has no map to read. `@autometa/project` keeps
 * each file's map in this state; the loader and the user's step files hold different copies of this package, so it is shared.
 */
const rewrittenMaps = sharedState<Map<string, unknown>>("@autometa/project/rewritten-maps", 1, "@autometa/scopes");
const mapOfPayload = new WeakMap<object, SourceMap | undefined>();

function mapRegisteredFrame(frame: StackFrameInfo): StackFrameInfo | undefined {
  let payload: unknown;
  try {
    payload = rewrittenMaps.read()?.get(frame.file);
  } catch {
    // Another version keeps the state: a frame is better off as the engine gave it than lost.
    return undefined;
  }
  if (typeof payload !== "object" || payload === null) {
    return undefined;
  }
  if (!mapOfPayload.has(payload)) {
    try {
      mapOfPayload.set(payload, new SourceMap(payload as ConstructorParameters<typeof SourceMap>[0]));
    } catch {
      mapOfPayload.set(payload, undefined);
    }
  }
  const entry = mapOfPayload.get(payload)?.findEntry((frame.line ?? 1) - 1, (frame.column ?? 1) - 1);
  const originalLine = (entry as { originalLine?: unknown } | undefined)?.originalLine;
  if (typeof originalLine !== "number") {
    return undefined;
  }
  const originalColumn = (entry as { originalColumn?: unknown }).originalColumn;
  return {
    file: frame.file,
    line: originalLine + 1,
    ...(typeof originalColumn === "number" ? { column: originalColumn + 1 } : {}),
  };
}
