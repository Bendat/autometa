import { shareRunId as share } from "@autometa/env";

/**
 * Makes sure this process's environment carries the run's id (`AUTOMETA_RUN_ID`), and returns it: the one already there, or a
 * new one. A host's setup (a Vitest plugin, a Playwright loader) calls it in the process that starts the workers, before it
 * starts them, so every worker reads the same `run.id` (U1).
 *
 * @throws DiagnosticError AM2537 when the id that is there cannot be used.
 */
export function shareRunId(): string {
  return share();
}
