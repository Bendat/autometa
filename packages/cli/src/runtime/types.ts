export type ScenarioStatus = "passed" | "failed" | "skipped" | "pending";

export interface ScenarioReport {
  readonly name: string;
  readonly fullName: string;
  readonly path: readonly string[];
  readonly status: ScenarioStatus;
  readonly durationMs?: number;
  readonly error?: Error;
  readonly reason?: string;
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

export interface RuntimeSummary {
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly pending: number;
  readonly durationMs: number;
  readonly success: boolean;
  readonly scenarios: readonly ScenarioReport[];
  /** The After hooks of a feature or of the process that threw. Each fails the run (`success` is false), though no scenario failed. Absent when none did. */
  readonly hookFailures?: readonly HookFailure[];
}

export interface SummaryContext {
  readonly environment: string;
}

export type SummaryFormatter = (
  summary: RuntimeSummary,
  context: SummaryContext
) => string;
