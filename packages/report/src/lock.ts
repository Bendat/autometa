import { randomBytes } from "node:crypto";
import {
  mkdir,
  open,
  readdir,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { basename, dirname } from "node:path";

import { AM3407, ReportError, causeText } from "./errors.js";
import { replaceFile } from "./replace-file.js";

/** How long a build waits for another build to finish with the history file. */
export const HISTORY_LOCK_WAIT_MS = 30_000;
/** A lock not touched for this long is taken over. A live owner touches it more often than that. */
export const HISTORY_LOCK_STALE_MS = 120_000;

export interface LockOptions {
  /** The longest wait for the lock, in milliseconds. */
  readonly waitMs?: number;
  /** A lock whose file has not been touched for this long is taken over. */
  readonly staleMs?: number;
  /** How often the owner touches its lock file. Default: a quarter of `staleMs`. */
  readonly refreshMs?: number;
  /**
   * A test seam: called after this build has judged the current lock stale and before it tries to
   * take the next one. A test pauses the build here to let other builds go first.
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

/** What a lock file says: who made it, and, once its owner is done, that it is released. */
interface Mark {
  readonly pid: number;
  readonly at: number;
  readonly released?: true;
}

const markOf = (released = false): string =>
  JSON.stringify({
    pid: process.pid,
    token: randomBytes(8).toString("hex"),
    at: Date.now(),
    ...(released ? { released: true } : {}),
  });

/**
 * The numbers `n` of the files `<history>.lock.<n>` that are there, oldest first. Names are compared
 * without case: on a file system that ignores case (Windows, macOS) `History.jsonl` and
 * `history.jsonl` are one file and so share one lock, and the folder lists the lock as it was first
 * spelt. Where case matters, two histories that differ only in case then take turns, which is safe.
 */
async function generations(historyFile: string): Promise<number[]> {
  const prefix = `${basename(historyFile)}.lock.`.toLowerCase();
  const names = await readdir(dirname(historyFile));
  return names
    .map((name) => name.toLowerCase())
    .filter(
      (name) =>
        name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length))
    )
    .map((name) => Number(name.slice(prefix.length)))
    .sort((a, b) => a - b);
}

/** Whether a lock file is held, and so for how long it has been left alone; undefined when it is gone. */
async function look(
  path: string,
  staleMs: number
): Promise<{ held: boolean; stale: boolean } | undefined> {
  let text: string;
  let age: number;
  try {
    text = await readFile(path, "utf8");
    age = Date.now() - (await stat(path)).mtimeMs;
  } catch {
    return undefined;
  }
  let mark: Partial<Mark> = {};
  try {
    mark = JSON.parse(text) as Partial<Mark>;
  } catch {
    // Being written: judged by its age alone.
  }
  if (mark.released === true) {
    return { held: false, stale: false };
  }
  const pid = Number(mark.pid);
  const gone = Number.isInteger(pid) && pid > 0 && !alive(pid);
  return { held: true, stale: gone || age > staleMs };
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

/** Rewrites the owner's own lock file as released: a temporary file renamed over it, never half written. */
async function release(path: string): Promise<void> {
  const temporary = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await writeFile(temporary, markOf(true), "utf8");
    await replaceFile(temporary, path);
  } catch {
    // The lock then goes stale (its process ends, or it is not touched), and the next build takes over.
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}

/**
 * Runs `work` while this build holds the lock of the history file, so that builds that append to one
 * history take turns (each reads what the one before wrote) and none loses its run.
 *
 * The lock is a series of files, `<history>.lock.1`, `.lock.2`, and on. **The owner of the highest
 * number holds the lock**, unless that file says it is released. Every file is made with `wx` (it
 * fails if the file is there) and is written only by the build that made it; no build ever removes
 * or overwrites a file that is not its own, apart from the clean-up below. To take the lock:
 *
 * 1. List the files; `n` is the highest, or 0.
 * 2. If `lock.n` is held and not stale (its process is running on this machine and the file has
 *    been touched within `staleMs`), wait and go back to 1, for up to `waitMs`.
 * 3. Otherwise make `lock.n+1` with `wx`. If that fails, another build went first: go back to 1.
 *    This is also why a build that judged `lock.n` stale a long time ago cannot displace the build
 *    that has taken the lock since: the file it would make is there.
 * 4. List again. If a number higher than ours is there, we lost a race with a build that was slow to
 *    act (its file had been cleaned away): release ours and go back to 1. Otherwise we hold the lock.
 *
 * While it works the owner touches its file, so a slow build is not taken for a dead one. When it is
 * done the owner rewrites its own file as released; it never removes the highest file.
 *
 * Clean-up: the holder of `n` removes the files below `n - 1` once it holds the lock. That cannot let
 * two builds in at once: the highest file is never removed (the files below it are), and a build
 * that makes a low number that has been cleaned away (step 3, after a long pause) finds a higher one
 * when it lists again in step 4, and gives it up. At most two files, the holder's and the one before
 * it, are left standing.
 *
 * Waiting out the time is AM3407, naming the lock file that is held.
 */
export async function withHistoryLock<T>(
  historyFile: string,
  work: () => Promise<T>,
  options: LockOptions = {}
): Promise<T> {
  const waitMs = options.waitMs ?? HISTORY_LOCK_WAIT_MS;
  const staleMs = options.staleMs ?? HISTORY_LOCK_STALE_MS;
  const refreshMs = options.refreshMs ?? Math.max(10, Math.floor(staleMs / 4));
  const deadline = Date.now() + waitMs;
  const fileOf = (n: number): string => `${historyFile}.lock.${n}`;
  let pause = 10;
  let held = 0;
  let waitingFor = "";
  try {
    // The first run has no folder for the history yet.
    await mkdir(dirname(historyFile), { recursive: true });
  } catch (cause) {
    throw new ReportError(
      AM3407,
      `Cannot make the folder of the history file ${shown(
        historyFile
      )}: ${causeText(cause)}`,
      cause
    );
  }
  try {
    while (held === 0) {
      const numbers = await generations(historyFile);
      const n = numbers.at(-1) ?? 0;
      const current = n === 0 ? undefined : await look(fileOf(n), staleMs);
      if (current?.held === true && !current.stale) {
        waitingFor = fileOf(n);
        if (Date.now() >= deadline) {
          throw new ReportError(
            AM3407,
            `The history file is being written by another build: the lock ${shown(
              waitingFor
            )} was still held after ${Math.round(
              waitMs / 1000
            )} s. Run the builds one after the other, or delete the lock files if no build is running.`
          );
        }
        await sleep(pause);
        pause = Math.min(pause * 2, 100);
        continue;
      }
      if (current?.stale === true) {
        await options.afterJudgedStale?.();
      }
      if (!(await create(fileOf(n + 1), markOf()))) {
        // Another build went first. The wait is bounded here too, so a lock file this build cannot
        // see (or make) never keeps it trying for ever.
        waitingFor = fileOf(n + 1);
        if (Date.now() >= deadline) {
          throw new ReportError(
            AM3407,
            `The history file is being written by another build: the lock ${shown(
              waitingFor
            )} could not be taken within ${Math.round(
              waitMs / 1000
            )} s. Run the builds one after the other, or delete the lock files if no build is running.`
          );
        }
        await sleep(pause);
        pause = Math.min(pause * 2, 100);
        continue;
      }
      const top = (await generations(historyFile)).at(-1) ?? n + 1;
      if (top > n + 1) {
        await release(fileOf(n + 1));
        continue; // a build that was slower to act than we were has gone ahead of us
      }
      held = n + 1;
    }
  } catch (cause) {
    if (cause instanceof ReportError) {
      throw cause;
    }
    throw new ReportError(
      AM3407,
      `Cannot take the lock ${shown(
        fileOf(held || 1)
      )} that keeps two builds from writing the history file at once: ${causeText(
        cause
      )}`,
      cause
    );
  }
  const mine = fileOf(held);
  const refresh = setInterval(() => {
    const now = new Date();
    utimes(mine, now, now).catch(() => undefined);
  }, refreshMs);
  refresh.unref();
  try {
    await cleanUp(historyFile, held);
    return await work();
  } finally {
    clearInterval(refresh);
    await release(mine);
  }
}

/** Removes the lock files below `held - 1`: only a holder does, and only after it holds the lock. */
async function cleanUp(historyFile: string, held: number): Promise<void> {
  try {
    for (const n of await generations(historyFile)) {
      if (n < held - 1) {
        await rm(`${historyFile}.lock.${n}`, { force: true });
      }
    }
  } catch {
    // A file left standing is only clutter.
  }
}
