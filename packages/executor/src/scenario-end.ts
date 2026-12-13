import { NO_VERDICT_STATUSES, isNoVerdictStatus, type NoVerdictStatus } from "@autometa/events";

import { thrownValueOf } from "./thrown-value";

// Registered, not private, for the reason `pending.ts` gives: a signal made by one copy of this package (an ES module
// build, say) must still be recognised by another (a CommonJS one, as under Playwright's loader).
const SCENARIO_END_SYMBOL: unique symbol = Symbol.for("@autometa/executor/scenario-end") as never;

/** What a step passes to {@link endScenario}: the status the scenario ends with, and why. */
export interface ScenarioEnd {
  /** `"inconclusive"` (the evidence does not decide), `"judge-error"` (the grader failed) or `"budget-exceeded"` (a budget ran out). */
  readonly status: NoVerdictStatus;
  /** Why. It is the rest of the error's message, so write it for the person reading the report. */
  readonly reason: string;
}

/**
 * What {@link endScenario} throws. The step that threw it fails with it as its error, the steps after it are skipped, and the
 * scenario ends with {@link ScenarioEndSignal.status}, not `"failed"`. The message starts with the status (`inconclusive: the
 * judge abstained`), which is what a host's own report shows.
 */
export class ScenarioEndSignal extends Error {
  readonly status: NoVerdictStatus;
  readonly reason: string;
  readonly [SCENARIO_END_SYMBOL] = true;

  constructor(end: ScenarioEnd) {
    const reason = typeof end.reason === "string" ? end.reason.trim() : "";
    super(reason.length > 0 ? `${end.status}: ${reason}` : end.status);
    this.name = "ScenarioEndSignal";
    this.status = end.status;
    this.reason = reason;
  }
}

export function isScenarioEndSignal(error: unknown): error is ScenarioEndSignal {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { [SCENARIO_END_SYMBOL]?: unknown })[SCENARIO_END_SYMBOL] === true
  );
}

/**
 * The signal behind a failure, if one ended the scenario. A step's error reaches the scenario wrapped for the report, so this
 * looks at what was actually thrown as well as at the error it is given.
 */
export function endSignalOf(error: unknown): ScenarioEndSignal | undefined {
  if (isScenarioEndSignal(error)) {
    return error;
  }
  const thrown = thrownValueOf(error);
  return isScenarioEndSignal(thrown) ? thrown : undefined;
}

/**
 * Ends the current scenario from inside a step, with a status that says "no verdict" and why. Nothing in Autometa's core calls
 * it: it is for code that grades a scenario, such as an AI judge, that cannot give a pass or a fail.
 *
 * - `"inconclusive"`: the evidence does not decide (a judge abstained).
 * - `"judge-error"`: the grader failed, not the subject.
 * - `"budget-exceeded"`: a cost, token or time budget ran out first.
 *
 * None of them is green: each fails the run, and each has its own count in the standalone summary.
 *
 * @example
 * ```ts
 * then("the answer is graded", async (world) => {
 *   const grade = await world.judge.grade(world.answer);
 *   if (grade.abstained) {
 *     endScenario({ status: "inconclusive", reason: "the judge abstained" });
 *   }
 * });
 * ```
 *
 * @throws ScenarioEndSignal, which the executor turns into the scenario's status.
 */
export function endScenario(end: ScenarioEnd): never {
  if (!isNoVerdictStatus(end?.status)) {
    throw new TypeError(
      `endScenario needs a status of ${NO_VERDICT_STATUSES.map((status) => `"${status}"`).join(", ")}, not ${JSON.stringify(end?.status)}`
    );
  }
  throw new ScenarioEndSignal(end);
}
