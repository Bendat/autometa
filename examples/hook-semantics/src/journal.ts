import { appendFileSync } from "node:fs";

/**
 * One observable event: a hook or step that ran, and how it ended.
 *
 * Hooks that run after a scenario has finished (After hooks and feature teardown) cannot be checked by a later step, so
 * the fixture writes every event to a JSON-lines file. The integration test points HOOK_SEMANTICS_JOURNAL at a temporary
 * file and reads it back after the run. Without the variable (for example `pnpm run features`) nothing is written.
 */
export interface JournalEntry {
  /** Name of the scope the event belongs to: a scenario, a rule (`rule.name`) or a feature (`feature.name`). */
  readonly scope: string;
  /** Name of the hook or step, as the fixture labels it. */
  readonly name: string;
  readonly outcome: "ran" | "threw";
}

export function record(scope: string, name: string, outcome: JournalEntry["outcome"] = "ran"): void {
  const file = process.env.HOOK_SEMANTICS_JOURNAL;
  if (!file) {
    return;
  }
  const entry: JournalEntry = { scope, name, outcome };
  appendFileSync(file, `${JSON.stringify(entry)}\n`);
}

/** The text of what a hook or step threw, for a journal line. */
export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
