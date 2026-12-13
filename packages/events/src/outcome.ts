import type { ScenarioEventStatus, ScenarioOutcome } from "./types.js";

/**
 * The statuses that say "no verdict": the evidence did not decide, the grader failed, or a budget ran out. None is green.
 */
export const NO_VERDICT_STATUSES = ["inconclusive", "judge-error", "budget-exceeded"] as const;

/** One of the {@link NO_VERDICT_STATUSES}. */
export type NoVerdictStatus = (typeof NO_VERDICT_STATUSES)[number];

/** True for `"inconclusive"`, `"judge-error"` and `"budget-exceeded"`. */
export function isNoVerdictStatus(status: ScenarioEventStatus): status is NoVerdictStatus {
  return (NO_VERDICT_STATUSES as readonly string[]).includes(status);
}

/**
 * Whether an attempt that ended with this status fails the run: every status but `passed`, `skipped` and `pending`.
 */
export function statusFailsRun(status: ScenarioEventStatus): boolean {
  return status !== "passed" && status !== "skipped" && status !== "pending";
}

/**
 * Whether a scenario's outcome fails the run: its status does, unless a quarantine entry holds it.
 * A flaky pass never does.
 */
export function outcomeFailsRun(outcome: ScenarioOutcome): boolean {
  return statusFailsRun(outcome.status) && outcome.quarantine?.state !== "held";
}
