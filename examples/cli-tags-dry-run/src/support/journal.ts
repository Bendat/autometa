import { appendFileSync } from "node:fs";

/**
 * Records that a step handler or hook actually ran.
 *
 * The integration tests point PLAYBOOK_JOURNAL at a temporary file and read it back after
 * each `autometa run`, so they can prove which scenarios executed (tag filtering) and that a
 * dry run executed nothing at all. Without the variable this is a no-op.
 */
export function journal(entry: string): void {
  const file = process.env.PLAYBOOK_JOURNAL;
  if (!file) {
    return;
  }
  appendFileSync(file, `${entry}\n`);
}
