import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, rm, stat, utimes } from "node:fs/promises";
import { dirname } from "node:path";

import { AM3407, ReportError } from "./errors.js";

/** How long a build waits for another build to finish with the history file. */
export const HISTORY_LOCK_WAIT_MS = 30_000;
/** A lock not touched for this long is taken over. A live owner touches it more often than that. */
export const HISTORY_LOCK_STALE_MS = 120_000;
/** The guard that serialises takeovers is held for a few file operations; one this old was left behind. */
export const HISTORY_GUARD_STALE_MS = 10_000;

export interface LockOptions {
  /** The longest wait for the lock, in milliseconds. */
  readonly waitMs?: number;
  /** A lock whose file has not been touched for this long is taken over. */
  readonly staleMs?: number;
  /** How long a guard may stand before it is taken to be left by a build that died. */
  readonly guardStaleMs?: number;
  /** How often the owner touches the lock. Default: a quarter of `staleMs`. */
  readonly refreshMs?: number;
  /**
   * A test seam: called after this build has judged the lock stale and before it does anything
   * about it. A test pauses the build here to let another one take the lock over first.
   */
  readonly afterJudgedStale?: () => Promise<void>;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((done) => setTimeout(done, ms));

const shown = (path: string): string => `"${path.replace(/\\/g, "/")}"`;

/** Whether a process with this id is running on this machine. A process we may not signal is alive. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** What a lock file says about its owner. */
function describeOwner(token: string): string {
  return JSON.stringify({ pid: process.pid, token, at: Date.now() });
}

interface Seen {
  /** The file's whole text, which carries the owner's token: the same text is the same owner. */
  readonly text: string;
  readonly stale: boolean;
}

/** What a lock or guard file holds and whether its owner is gone; undefined when there is no file. */
async function look(path: string, staleMs: number): Promise<Seen | undefined> {
  let text: string;
  let age: number;
  try {
    text = await readFile(path, "utf8");
    age = Date.now() - (await stat(path)).mtimeMs;
  } catch {
    return undefined; // released between our attempt and this look
  }
  let pid = NaN;
  try {
    pid = Number((JSON.parse(text) as { pid?: unknown }).pid);
  } catch {
    // Being written, or not ours: judged by its age alone.
  }
  const gone = Number.isInteger(pid) && pid > 0 && !alive(pid);
  return { text, stale: gone || age > staleMs };
}

/** Creates a file that must not be there yet. False when it is. */
async function create(path: string, text: string): Promise<boolean> {
  let handle;
  try {
    handle = await open(path, "wx");
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "EEXIST") {
      return false;
    }
    throw cause;
  }
  try {
    await handle.writeFile(text);
  } finally {
    await handle.close();
  }
  return true;
}

/** Removes `path` if it still holds `text` (the owner's own mark). */
async function removeIfStill(path: string, text: string): Promise<void> {
  const now = await readFile(path, "utf8").catch(() => undefined);
  if (now === text) {
    await rm(path, { force: true }).catch(() => undefined);
  }
}

/**
 * Removes a stale lock, and only that lock. Only the holder of the guard file may remove a lock,
 * and it reads the lock again under the guard: if the owner is no longer the one that was judged
 * stale (another build took over first and now holds a live lock), nothing is removed. The guard
 * is the one other file here that can be left behind by a build that died, so it is taken over
 * after `guardStaleMs`, by the same rule as a lock is, but never by a build that has not seen it
 * stand that long. Returns once the guard is released; the caller then tries for the lock in the
 * ordinary way.
 */
async function takeOver(
  lock: string,
  judged: string,
  staleMs: number,
  guardStaleMs: number
): Promise<"done" | "guarded"> {
  const guard = `${lock}.takeover`;
  const mark = describeOwner(randomBytes(8).toString("hex"));
  if (!(await create(guard, mark))) {
    const seen = await look(guard, guardStaleMs);
    if (seen?.stale === true) {
      // A guard left by a build that died. Removed only while it is still that one.
      await removeIfStill(guard, seen.text);
    }
    return "guarded";
  }
  try {
    const now = await look(lock, staleMs);
    if (now?.stale === true && now.text === judged) {
      await rm(lock, { force: true });
    }
  } finally {
    await removeIfStill(guard, mark);
  }
  return "done";
}

/**
 * Runs `work` while this build holds a lock file next to the history file, so that two builds that
 * append to one history take turns (each reads what the other wrote) and neither one's run is lost.
 *
 * - The lock is a file made with `wx` (it fails if there is one) that holds the owner's mark (pid,
 *   a random token, the start time). It is retried with a short back-off for up to `waitMs`.
 * - While `work` runs, the owner touches the lock's modified time on an interval well under
 *   `staleMs`, so a slow build is never taken for a dead one by its age.
 * - A lock whose process is gone, or that has not been touched for `staleMs`, is stale. A stale lock
 *   is removed only by a build that holds the takeover guard (`<lock>.takeover`, made with `wx`),
 *   after reading the lock again under the guard and finding the same stale owner: a build that
 *   judged a lock stale earlier, and was slow to act, can therefore never remove a live lock that
 *   another build put in its place. The lock itself is only ever made with `wx`, after the takeover.
 * - The lock is removed when `work` is done, if it still holds this build's mark.
 * - Waiting out the time is AM3407, naming the lock file.
 */
export async function withHistoryLock<T>(
  historyFile: string,
  work: () => Promise<T>,
  options: LockOptions = {}
): Promise<T> {
  const lock = `${historyFile}.lock`;
  const waitMs = options.waitMs ?? HISTORY_LOCK_WAIT_MS;
  const staleMs = options.staleMs ?? HISTORY_LOCK_STALE_MS;
  const guardStaleMs = options.guardStaleMs ?? HISTORY_GUARD_STALE_MS;
  const refreshMs = options.refreshMs ?? Math.max(10, Math.floor(staleMs / 4));
  const deadline = Date.now() + waitMs;
  const mark = describeOwner(randomBytes(8).toString("hex"));
  let pause = 10;
  let guarded = false;
  try {
    // The first run has no folder for the history yet.
    await mkdir(dirname(lock), { recursive: true });
  } catch (cause) {
    throw new ReportError(
      AM3407,
      `Cannot make the folder of the history file ${shown(historyFile)}: ${
        (cause as Error).message
      }`,
      cause
    );
  }
  for (;;) {
    try {
      if (await create(lock, mark)) {
        break;
      }
    } catch (cause) {
      throw new ReportError(
        AM3407,
        `Cannot take the lock ${shown(
          lock
        )} that keeps two builds from writing the history file at once: ${
          (cause as Error).message
        }`,
        cause
      );
    }
    guarded = false;
    const seen = await look(lock, staleMs);
    if (seen?.stale === true) {
      await options.afterJudgedStale?.();
      guarded =
        (await takeOver(lock, seen.text, staleMs, guardStaleMs)) === "guarded";
      if (!guarded) {
        continue; // try for the lock at once
      }
    }
    if (Date.now() >= deadline) {
      throw new ReportError(
        AM3407,
        `The history file is being written by another build: the lock ${shown(
          lock
        )} was still held after ${Math.round(waitMs / 1000)} s${
          guarded
            ? ` (and its takeover guard ${shown(`${lock}.takeover`)})`
            : ""
        }. Run the builds one after the other, or delete the lock file if no build is running.`
      );
    }
    await sleep(pause);
    pause = Math.min(pause * 2, 100);
  }
  const refresh = setInterval(() => {
    void touchIfStill(lock, mark);
  }, refreshMs);
  refresh.unref();
  try {
    return await work();
  } finally {
    clearInterval(refresh);
    await removeIfStill(lock, mark);
  }
}

/** Touches the lock's modified time, if the lock is still this build's. */
async function touchIfStill(lock: string, mark: string): Promise<void> {
  try {
    if ((await readFile(lock, "utf8")) === mark) {
      const now = new Date();
      await utimes(lock, now, now);
    }
  } catch {
    // The lock is gone; the owner finds out when it releases it.
  }
}
