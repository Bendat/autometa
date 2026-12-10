import { realpathSync } from "node:fs";
import { createRequire } from "node:module";

import { importUrl } from "./import-url";

let imports = 0;

/**
 * Imports a built bundle and evaluates it again, whatever its format and however often this process has
 * imported that file before.
 *
 * A bundle is rewritten at the same path on every compile, and Node keeps what it loaded from a path:
 * - an ES module is cached by URL, so a query string on the URL names a new module;
 * - a CommonJS file is cached by file name in `require.cache`, and `import()` of it reuses that entry
 *   whatever the query says, so the entry is evicted first.
 *
 * Both are done for either format, so the caller does not need to know which one the bundle is. The bundle
 * stays at one path, so the cache folder does not grow with the number of runs; only the module Node holds
 * in memory is replaced.
 */
export const importFresh = async (bundlePath: string): Promise<unknown> => {
  const key = realpathSync(bundlePath);
  delete createRequire(key).cache[key];
  return import(`${importUrl(bundlePath)}?run=${++imports}`);
};
