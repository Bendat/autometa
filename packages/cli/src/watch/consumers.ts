import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { Consumers } from "../verify/changed";

/**
 * What each step, hook or helper file affected as of the last run of a watch (D-153 item 2). Every run is a fresh process and
 * loads the project anew, and a hook that was removed or narrowed is not in the model it loads; so the run before leaves what
 * every file affected in the cache folder, and the run after covers it as well as what the file affects now.
 */
const FILE = ["watch", "consumers.json"] as const;
const VERSION = 1;

const pathOf = (cacheDir: string): string => join(cacheDir, ...FILE);

/** The consumers the last run left, or `undefined` when there are none (a first run) or the file cannot be read. */
export async function readConsumers(cacheDir: string): Promise<Consumers | undefined> {
  try {
    const parsed = JSON.parse(await readFile(pathOf(cacheDir), "utf8")) as { version?: unknown; files?: unknown } | null;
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

/** Leaves the consumers of this run for the next one. A cache folder that cannot be written costs the next run its precision, not the run. */
export async function writeConsumers(cacheDir: string, files: Consumers): Promise<void> {
  const target = pathOf(cacheDir);
  const temporary = `${target}.${process.pid}.tmp`;
  try {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(temporary, JSON.stringify({ version: VERSION, files }), "utf8");
    await rename(temporary, target);
  } catch {
    // The next run covers the whole selection for a file that registers nothing, as a first run does.
  }
}
