import {
  link,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { dirname } from "node:path";

import { AM3407, ReportError } from "./errors.js";

/** How long a build waits for another build to finish with the history file. */
export const HISTORY_LOCK_WAIT_MS = 30_000;
/** A lock older than this is taken over, whatever process holds it: a crash or a hung build. */
export const HISTORY_LOCK_STALE_MS = 120_000;

export interface LockOptions {
  /** The longest wait for the lock, in milliseconds. */
  readonly waitMs?: number;
  /** A lock whose file is older than this is taken over. */
  readonly staleMs?: number;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((done) => setTimeout(done, ms));

/** Whether a process with this id is running on this machine. A process we may not signal is alive. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The text of a lock that is stale, or undefined when its holder may still be working. */
async function staleLock(
  lock: string,
  staleMs: number
): Promise<string | undefined> {
  let text: string;
  let age: number;
  try {
    text = await readFile(lock, "utf8");
    age = Date.now() - (await stat(lock)).mtimeMs;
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
  return gone || age > staleMs ? text : undefined;
}

/**
 * Takes a stale lock away. The lock file is moved aside under a name only this call uses, which one
 * taker can do and the others cannot (they get ENOENT); if what was moved is not the stale lock we
 * looked at (a build took the lock over first and made its own), it is put back.
 */
async function takeOver(lock: string, text: string): Promise<void> {
  const aside = `${lock}.${process.pid}.${randomBytes(4).toString(
    "hex"
  )}.stale`;
  try {
    await rename(lock, aside);
  } catch {
    return;
  }
  const moved = await readFile(aside, "utf8").catch(() => "");
  if (moved !== text) {
    // Not the lock we judged. Put it back if nobody has taken the name since; link fails if so.
    await link(aside, lock).catch(() => undefined);
  }
  await rm(aside, { force: true }).catch(() => undefined);
}

/**
 * Runs `work` while this build holds a lock file next to the history file, so that two builds that
 * append to one history take turns (each reads what the other wrote) and neither one's run is lost.
 * The lock is a file made with `wx` (it fails if there is one), retried with a short back-off for
 * up to `waitMs`, and removed when `work` is done. A lock whose process is gone, or that is older
 * than `staleMs`, is taken over. Waiting out the time is AM3407, naming the lock file.
 */
export async function withHistoryLock<T>(
  historyFile: string,
  work: () => Promise<T>,
  options: LockOptions = {}
): Promise<T> {
  const lock = `${historyFile}.lock`;
  const waitMs = options.waitMs ?? HISTORY_LOCK_WAIT_MS;
  const staleMs = options.staleMs ?? HISTORY_LOCK_STALE_MS;
  const deadline = Date.now() + waitMs;
  let pause = 10;
  try {
    // The first run has no folder for the history yet.
    await mkdir(dirname(lock), { recursive: true });
  } catch (cause) {
    throw new ReportError(
      AM3407,
      `Cannot make the folder of the history file "${historyFile.replace(
        /\\/g,
        "/"
      )}": ${(cause as Error).message}`,
      cause
    );
  }
  for (;;) {
    try {
      const handle = await open(lock, "wx");
      try {
        await handle.writeFile(
          JSON.stringify({ pid: process.pid, at: Date.now() })
        );
      } finally {
        await handle.close();
      }
      break;
    } catch (cause) {
      const code = (cause as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") {
        throw new ReportError(
          AM3407,
          `Cannot take the lock "${lock.replace(
            /\\/g,
            "/"
          )}" that keeps two builds from writing the history file at once: ${
            (cause as Error).message
          }`,
          cause
        );
      }
      const stale = await staleLock(lock, staleMs);
      if (stale !== undefined) {
        await takeOver(lock, stale);
        continue;
      }
      if (Date.now() >= deadline) {
        throw new ReportError(
          AM3407,
          `The history file is being written by another build: the lock "${lock.replace(
            /\\/g,
            "/"
          )}" was still held after ${Math.round(
            waitMs / 1000
          )} s. Run the builds one after the other, or delete the lock file if no build is running.`
        );
      }
      await sleep(pause);
      pause = Math.min(pause * 2, 100);
    }
  }
  try {
    return await work();
  } finally {
    await rm(lock, { force: true }).catch(() => undefined);
  }
}
