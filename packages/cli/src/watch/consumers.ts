import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { ImportEdges } from "../compiler/import-graph";
import type { Consumers } from "../verify/changed";

import { WATCH_SESSION_PATTERN } from "./protocol";

/**
 * What each step, hook or helper file affected as of the last run of a watch (D-153 item 2). Every run is a fresh process and
 * loads the project anew, and a hook that was removed or narrowed is not in the model it loads; so the run before leaves what
 * every file affected in the cache folder, and the run after covers it as well as what the file affects now.
 *
 * The record is the watch's own: it lives in `<cache>/watch/<session>/consumers.json`, where the session is the id the supervisor
 * made when the watch started. Two watches of one project keep two records, and a run that is not part of a watch has no session
 * and neither reads nor writes one.
 *
 * Beside it, `imports.json` keeps what each module imported at that run (the import graph's forward edges). A file that stops
 * importing a helper is no longer connected to it in the new graph, and what the helper affected is only found by following the
 * edge the run before saw. It has the same folder, the same way of being written and the same lifetime.
 */
const FOLDER = "watch";
const FILE = "consumers.json";
const IMPORTS_FILE = "imports.json";
const VERSION = 1;
/** A watch that was killed leaves its folder behind; the next watch removes the ones this old. */
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

/** The folder of a watch session, or `undefined` for no session or an id that is not one (it must not leave the watch folder). */
const folderOf = (cacheDir: string, session: string | undefined): string | undefined =>
  session !== undefined && WATCH_SESSION_PATTERN.test(session) ? join(cacheDir, FOLDER, session) : undefined;

/** A new session id: random, lower-case base36. */
export function newWatchSession(): string {
  return randomBytes(8).readBigUInt64BE().toString(36);
}

/** The consumers the last run of this watch left, or `undefined` when there are none (a first run, no session) or the file cannot be read. */
export async function readConsumers(cacheDir: string, session: string | undefined): Promise<Consumers | undefined> {
  const folder = folderOf(cacheDir, session);
  if (folder === undefined) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(await readFile(join(folder, FILE), "utf8")) as { version?: unknown; files?: unknown } | null;
    if (parsed?.version !== VERSION || typeof parsed.files !== "object" || parsed.files === null) {
      return undefined;
    }
    const files: Record<string, readonly string[]> = {};
    for (const [file, uris] of Object.entries(parsed.files)) {
      if (Array.isArray(uris) && uris.every((uri) => typeof uri === "string")) {
        files[file] = uris as string[];
      }
    }
    return files;
  } catch {
    return undefined;
  }
}

/**
 * Leaves the consumers of this run for the next one of the same watch. The file is written beside its place and renamed into it,
 * so a reader never sees half of it. A cache folder that cannot be written costs the next run its precision, not the run.
 */
export async function writeConsumers(cacheDir: string, session: string | undefined, files: Consumers): Promise<void> {
  await writeRecord(cacheDir, session, FILE, { version: VERSION, files });
}

/** The imports the last run of this watch left, or `undefined` when there are none (a first run, no session) or the file cannot be read. */
export async function readImports(cacheDir: string, session: string | undefined): Promise<ImportEdges | undefined> {
  const folder = folderOf(cacheDir, session);
  if (folder === undefined) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(await readFile(join(folder, IMPORTS_FILE), "utf8")) as { version?: unknown; edges?: unknown } | null;
    if (parsed?.version !== VERSION || typeof parsed.edges !== "object" || parsed.edges === null) {
      return undefined;
    }
    const edges: Record<string, readonly string[]> = {};
    for (const [file, targets] of Object.entries(parsed.edges)) {
      if (Array.isArray(targets) && targets.every((target) => typeof target === "string")) {
        edges[file] = targets as string[];
      }
    }
    return edges;
  } catch {
    return undefined;
  }
}

/** Leaves what each module imports in this run for the next one of the same watch, written as {@link writeConsumers} writes. */
export async function writeImports(cacheDir: string, session: string | undefined, edges: ImportEdges): Promise<void> {
  await writeRecord(cacheDir, session, IMPORTS_FILE, { version: VERSION, edges });
}

/** Writes `record` beside its place and renames it into it. A failure costs the next run its precision, not this run. */
async function writeRecord(cacheDir: string, session: string | undefined, file: string, record: unknown): Promise<void> {
  const folder = folderOf(cacheDir, session);
  if (folder === undefined) {
    return;
  }
  const temporary = join(folder, `${file}.${process.pid}.tmp`);
  try {
    await mkdir(folder, { recursive: true });
    await writeFile(temporary, JSON.stringify(record), "utf8");
    await rename(temporary, join(folder, file));
  } catch {
    // The next run covers the whole selection for a file that registers nothing, as a first run does.
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}

/** Removes the folder of a watch session: the watch ended. */
export async function removeWatchSession(cacheDir: string, session: string): Promise<void> {
  const folder = folderOf(cacheDir, session);
  if (folder !== undefined) {
    await rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Removes the session folders older than a day: what a watch that was killed left behind. `now` is for tests. */
export async function removeStaleWatchSessions(cacheDir: string, now: number = Date.now()): Promise<void> {
  const parent = join(cacheDir, FOLDER);
  const names = await readdir(parent).catch(() => [] as string[]);
  for (const name of names) {
    const folder = join(parent, name);
    const modified = await stat(folder).then((info) => info.mtimeMs, () => undefined);
    if (modified !== undefined && now - modified > STALE_AFTER_MS) {
      await rm(folder, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
