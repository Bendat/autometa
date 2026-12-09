import { appendFileSync } from "node:fs";

/**
 * One observable event: a hook or step that ran, and how it ended.
 *
 * Hooks that run after a scenario has finished (After hooks and feature teardown) cannot be checked by a later step, so
 * the fixture writes every event to a JSON-lines file. The integration test points HOOK_SEMANTICS_JOURNAL at a temporary
 * file and reads it back after the run. Without the variable (for example `pnpm run features`) nothing is written.
 */
export interface JournalEntry {
  /** Name of the scope the event belongs to: a scenario, or the feature scope (see FEATURE_SCOPE). */
  readonly scope: string;
  /** Name of the hook or step, as the fixture labels it. */
  readonly name: string;
  readonly outcome: "ran" | "threw";
}

/**
 * The scope of a feature-level hook. The suite tree's feature hooks (`BeforeFeature`, `AfterFeature`) are given no name
 * of the feature they run for, so their events cannot say which feature they were. TODO(D-67): use the feature's name
 * once the tree gives it to a feature hook.
 */
export const FEATURE_SCOPE = "feature";

export function record(scope: string, name: string, outcome: JournalEntry["outcome"] = "ran"): void {
  const file = process.env.HOOK_SEMANTICS_JOURNAL;
  if (!file) {
    return;
  }
  const entry: JournalEntry = { scope, name, outcome };
  appendFileSync(file, `${JSON.stringify(entry)}\n`);
}

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
