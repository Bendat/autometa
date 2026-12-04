import { appendFileSync } from "node:fs";
import type { HookLifecycleMetadata } from "@autometa/core/executor";

/**
 * One observable event: a hook or step that ran, and how it ended.
 *
 * Hooks that run after a scenario has finished (After hooks, feature and rule
 * teardown) cannot be checked by a later step, so the fixture writes every
 * event to a JSON-lines file. The integration test points
 * HOOK_SEMANTICS_JOURNAL at a temporary file and reads it back after the run.
 * Without the variable (for example `pnpm run features`) nothing is written.
 */
export interface JournalEntry {
  /** Name of the scope the event belongs to: a scenario, rule or feature. */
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

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Name of the scenario, rule or feature a hook is running for. `scope` in the
 * hook context is the scope the hook was registered on (the root scope for the
 * hooks in this fixture), so the target comes from the hook metadata.
 */
export function targetOf(context: { readonly metadata?: Record<string, unknown> }): string {
  const metadata = context.metadata as HookLifecycleMetadata | undefined;
  return metadata?.scenario?.name ?? metadata?.targetScope.name ?? "unknown";
}
