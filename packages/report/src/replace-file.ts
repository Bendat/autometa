import { rename as fsRename } from "node:fs/promises";

/** Errors Windows gives when a file is renamed over one that another process has open; they pass. */
const BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);

export interface ReplaceFileOptions {
  /** How long to keep trying, in milliseconds. */
  readonly forMs?: number;
  /** The rename to use; for tests. */
  readonly rename?: (from: string, to: string) => Promise<void>;
}

/**
 * Renames `from` over `to`. On Windows a rename over a file that another process is reading fails
 * with EPERM, EACCES or EBUSY until that reader closes it, so those are retried with a short back-off
 * for up to `forMs` (two seconds by default); any other error, or the last busy one, is thrown.
 */
export async function replaceFile(from: string, to: string, options: ReplaceFileOptions = {}): Promise<void> {
  const rename = options.rename ?? fsRename;
  const until = Date.now() + (options.forMs ?? 2000);
  for (let pause = 5; ; pause = Math.min(pause * 2, 100)) {
    try {
      await rename(from, to);
      return;
    } catch (cause) {
      const code = (cause as NodeJS.ErrnoException).code;
      if (code === undefined || !BUSY.has(code) || Date.now() + pause > until) {
        throw cause;
      }
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  }
}
