import type { ScenarioView } from "../view/types.js";

/**
 * Whether the run did not select the scenario: the tag filter (`test.tagFilter`, `--tags`, `test.exclude`) left it out,
 * so it reports `skipped` with the reason `tag-filter` without having run. That is not a skipped scenario, which the run
 * selected: a report counts the two apart, and lists the ones not selected only when asked.
 */
export function isNotSelected(view: ScenarioView): boolean {
  const attempt = view.attempts[view.attempts.length - 1];
  const status = view.outcome?.status ?? attempt?.status;
  // A step may skip with any words. A scenario nothing ran has no items and took no time.
  return status === "skipped" && attempt?.reason === "tag-filter" && attempt.items.length === 0 && (attempt.durationMs ?? 0) === 0;
}
