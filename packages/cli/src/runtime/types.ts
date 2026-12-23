import type { ScenarioOutcome } from "@autometa/events";

/**
 * How a scenario ended. The last three say "no verdict" (a step called `endScenario`): `inconclusive` (the evidence did not
 * decide), `judge-error` (the grader failed, not the subject) and `budget-exceeded` (a budget ran out). Each fails the run,
 * and each has its own count in the summary. The same seven as `ScenarioEventStatus` in `@autometa/events`.
 */
export type ScenarioStatus =
  | "passed"
  | "failed"
  | "skipped"
  | "pending"
  | "inconclusive"
  | "judge-error"
  | "budget-exceeded";

/** True for a status that fails the run: every one but `passed`, `skipped` and `pending`. */
export function isFailingStatus(status: ScenarioStatus): boolean {
  return status !== "passed" && status !== "skipped" && status !== "pending";
}

/**
 * Whether a report is of a scenario the run did not select: the tag filter left it out, so it was recorded without running.
 * It is counted apart from the skipped ones, and is not one of the run's scenarios. A step that skips took time to do it.
 */
export function isNotSelectedReport(report: ScenarioReport): boolean {
  return report.status === "skipped" && report.reason === "tag-filter" && report.durationMs === undefined;
}

export interface ScenarioReport {
  readonly name: string;
  readonly fullName: string;
  readonly path: readonly string[];
  readonly status: ScenarioStatus;
  readonly durationMs?: number;
  readonly error?: Error;
  readonly reason?: string;
  /** How many attempts the scenario made, when it made more than one (`test.retries`). */
  readonly attempts?: number;
  /** The scenario passed after an earlier attempt of it failed. It is counted as passed too. */
  readonly flaky?: true;
  /** How many of its repetitions passed, failed or ended another way, when the scenario was repeated (`test.repeat`). It is one scenario in the summary. */
  readonly repeat?: ScenarioOutcome["repeat"];
  /**
   * The quarantine entry that matched the scenario and what came of it (D-129). `held`: the scenario's outcome would have
   * failed the run, and the entry held it: `status` stays what it was (`failed`), and it is counted in `held`, not in `failed`.
   * `passed`: the scenario passed with nothing for the entry to hold (AM7005).
   */
  readonly quarantine?: ScenarioOutcome["quarantine"];
}

/**
 * An After hook of a feature, a rule, an outline or the process (`AfterFeature`, `AfterAll`, `AfterRun`) that threw.
 * No scenario owns it, so the scenarios keep their results and the run fails.
 */
export interface HookFailure {
  /** The hook's kind as the author writes it: `AfterFeature`, `AfterAll`, `AfterRun`. Absent when the failure carried no hook with it (the teardown of a fixture that ended with the process, say). */
  readonly kind?: string;
  /** The name the author gave the hook, when it has one. */
  readonly name?: string;
  /** Where the hook is written: `file:line`, relative to the project root with forward slashes once the run has finished. */
  readonly source?: string;
  readonly error: Error;
}

/**
 * A worker process that ended while it had a feature file (AM3501, D-150). The scenario it was running is failed with the
 * same error, and the scenarios of the file it had not started are skipped with the reason `worker-ended`; this is the line
 * after the summary, for a run whose worker died with no scenario in flight too.
 */
export interface WorkerFailure {
  /** The worker's number, from 1. */
  readonly worker: number;
  /** The feature file it had, relative to the project root, when it had one. */
  readonly file?: string;
  /** What happened to it: `signal SIGSEGV` or `exit code 1`. */
  readonly ended: string;
  readonly error: Error;
}

/**
 * A promise nobody awaited that rejected, or an error thrown in a callback, after the step or hook that made it (AM5003).
 * No scenario is failed by it, and the run fails.
 */
export interface LateFailure {
  /** The diagnostic: what was rejected or thrown, where, and the scenario that was running when it surfaced. */
  readonly error: Error;
  /** The scenario that was running when Node noticed it, when one was. It is not always the one that caused it. */
  readonly surfacedDuring?: string;
}

export interface RuntimeSummary {
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly pending: number;
  /** Scenarios a step ended with `endScenario({ status: "inconclusive" })`. Each fails the run. */
  readonly inconclusive: number;
  /** Scenarios a step ended with `endScenario({ status: "judge-error" })`. Each fails the run. */
  readonly judgeError: number;
  /** Scenarios a step ended with `endScenario({ status: "budget-exceeded" })`. Each fails the run. */
  readonly budgetExceeded: number;
  /**
   * Scenarios that passed after an earlier attempt of them failed (`test.retries`). They are counted in `passed` too, and
   * they never fail the run.
   */
  readonly flaky: number;
  /**
   * Scenarios a quarantine entry held: their outcome would have failed the run, and it does not. They are counted here and
   * nowhere else (not in `failed`, `inconclusive` and the rest), and they never fail the run. A scenario that passed only
   * after a retry is held too, but it is counted in `passed` and `flaky`: its `ScenarioReport.quarantine` says it is held.
   */
  readonly held: number;
  /**
   * Scenarios the tag filter left out of the run (`--tags`, `test.tagFilter`, `test.exclude`). They are counted here and
   * nowhere else: not in `total` or `skipped`, and they are not in `scenarios`. A scenario that `test.skipTag` matches was
   * selected, and is in `skipped`. Feature files that `-g`, `-m` or a path leaves out are not read, so not counted.
   */
  readonly notSelected: number;
  readonly durationMs: number;
  readonly success: boolean;
  readonly scenarios: readonly ScenarioReport[];
  /** The After hooks of a feature or of the process that threw. Each fails the run (`success` is false), though no scenario failed. Absent when none did. */
  readonly hookFailures?: readonly HookFailure[];
  /** The workers that ended while they had a feature file. Each fails the run. Absent when none did. */
  readonly workerFailures?: readonly WorkerFailure[];
  /** The rejections and errors nothing handled while the run went. Each fails the run. Absent when there were none. */
  readonly lateFailures?: readonly LateFailure[];
  /** The run was stopped with Ctrl-C: what had run is reported, and the exit code is 130. */
  readonly aborted?: true;
}

export interface SummaryContext {
  readonly environment: string;
  /** How many worker processes ran feature files, when more than one did. */
  readonly workers?: number;
}

export type SummaryFormatter = (
  summary: RuntimeSummary,
  context: SummaryContext
) => string;
