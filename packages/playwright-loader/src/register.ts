/**
 * Registration entry point for Node.js module hooks.
 *
 * Import this module to register the .feature file loader:
 *
 * ```typescript
 * import '@autometa/playwright-loader/register';
 * ```
 *
 * Or use with NODE_OPTIONS:
 * ```bash
 * NODE_OPTIONS="--import=@autometa/playwright-loader/register" npx playwright test
 * ```
 */

import { register } from "node:module";

import { shareRunId } from "@autometa/project/runtime";

// Playwright's runner process starts the workers, and a worker is told its own index by TEST_WORKER_INDEX. The runner gives
// itself a run id before any worker exists, so every worker inherits the same one and a suite reads one `run.id` (U1).
// eslint-disable-next-line turbo/no-undeclared-env-vars -- set by Playwright in worker processes at run time; not a build input
if (process.env["TEST_WORKER_INDEX"] === undefined) {
  shareRunId();
}

// Register the loader hooks
// The second parameter should be the parent URL, and the first should be
// the specifier to resolve from that parent
register("./loader.js", import.meta.url);
