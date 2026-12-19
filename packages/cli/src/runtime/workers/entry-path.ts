import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The file `fork` starts for a worker: `worker.cjs` or `worker.js` beside the bundle that is running (`dist/bin.cjs`,
 * `dist/index.js`), or the package's built one when the sources run (Vitest, the CLI's own tests).
 */
export function resolveWorkerEntry(from: string = fileURLToPath(import.meta.url)): string {
  const folder = dirname(from);
  const beside = from.endsWith(".cjs") ? "worker.cjs" : from.endsWith(".js") || from.endsWith(".mjs") ? "worker.js" : undefined;
  if (beside !== undefined && existsSync(join(folder, beside))) {
    return join(folder, beside);
  }
  // Running from `src/runtime/workers`: the built file is in the package's `dist`.
  for (const candidate of [join(folder, "..", "..", "..", "dist"), join(folder, "..", "dist")]) {
    for (const name of ["worker.cjs", "worker.js"]) {
      if (existsSync(join(candidate, name))) {
        return join(candidate, name);
      }
    }
  }
  throw new Error(`The worker entry of @autometa/cli was not found next to "${from}". Build the package (pnpm --filter @autometa/cli build).`);
}
