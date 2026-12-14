import type { ScenarioEventStatus, ScenarioOutcome } from "@autometa/events";

/** How one repetition of a scenario ended, after its retries. */
export interface RepetitionResult {
  /** The status of the repetition's last attempt. */
  readonly status: ScenarioEventStatus;
  /** Attempts the repetition made (retries included). */
  readonly attempts: number;
}

/**
 * The status a repeated scenario ends with, from how each repetition ended (D-131 item 7): `failed` if any repetition
 * failed (after its retries), otherwise the first status that is not `passed`, otherwise `passed`.
 *
 * This is the one rule that turns repetitions into a verdict, and it is `all`: every repetition must pass. A rule
 * with a pass-rate threshold replaces this function for a scenario; nothing in the events, the Messages or the hosts
 * changes when one does, because the verdict is reached inside the host's one test.
 */
export function reduceRepetitions(results: readonly Pick<RepetitionResult, "status">[]): ScenarioEventStatus {
  if (results.some((result) => result.status === "failed")) {
    return "failed";
  }
  return results.find((result) => result.status !== "passed")?.status ?? "passed";
}

/**
 * The counts of a repeated scenario: how many of its `of` repetitions passed, failed, or ended any other way
 * (skipped, pending, or with no verdict). They add up to `of` unless a repetition that ended `skipped` or `pending`
 * stopped the rest ({@link endsRepeating}).
 */
export function countRepetitions(
  results: readonly Pick<RepetitionResult, "status">[],
  of: number
): NonNullable<ScenarioOutcome["repeat"]> {
  const passed = results.filter((result) => result.status === "passed").length;
  const failed = results.filter((result) => result.status === "failed").length;
  return { of, passed, failed, other: results.length - passed - failed };
}

/**
 * Whether a repetition that ended with this status ends the scenario, with the rest not run: a repetition that is
 * `skipped` or `pending` says nothing the next one could change (the reason will not change).
 */
export function endsRepeating(status: ScenarioEventStatus): boolean {
  return status === "skipped" || status === "pending";
}
