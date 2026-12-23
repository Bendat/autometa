import { colorSupported, createStyle, formatDuration } from "./style.js";

/** How a run ended, in counts. Every count after `total` is left out of the line when it is zero. */
export interface SummaryCounts {
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly pending: number;
  /** Scenarios a step ended with `endScenario({ status: "inconclusive" })`. Each fails the run. */
  readonly inconclusive?: number;
  /** Scenarios a step ended with `endScenario({ status: "judge-error" })`. Each fails the run. */
  readonly judgeError?: number;
  /** Scenarios a step ended with `endScenario({ status: "budget-exceeded" })`. Each fails the run. */
  readonly budgetExceeded?: number;
  /** Scenarios a quarantine entry holds: not failures, and the run does not fail for them. */
  readonly held?: number;
  /** Scenarios a host stopped before they ended (a Playwright run that was interrupted). */
  readonly interrupted?: number;
  /** Scenarios the tag filter left out of the run. They are in no other count, and not in `total`. */
  readonly notSelected?: number;
  readonly durationMs: number;
}

export interface SummaryLineOptions {
  /** The environment the run used, as the standalone runtime names it. A host with no such thing leaves it out. */
  readonly environment?: string;
  /** Colour on or off. Defaults to what the terminal the process writes to supports. */
  readonly color?: boolean;
}

/**
 * The line that ends a run: `Environment: default | Total: 3 | Passed: 1 | Skipped: 1 | Pending: 1 | Duration: 8 ms`. The
 * standalone runtime and the Playwright reporter both write it, so a run ends the same way under either.
 */
export function formatSummaryLine(counts: SummaryCounts, options: SummaryLineOptions = {}): string {
  const style = createStyle(options.color ?? colorSupported());
  const parts: string[] = options.environment === undefined ? [] : [`Environment: ${style.cyan(options.environment)}`];

  parts.push(`Total: ${style.bold(String(counts.total))}`);
  if (counts.passed > 0) {
    parts.push(`Passed: ${style.green(String(counts.passed))}`);
  }
  if (counts.failed > 0) {
    parts.push(`Failed: ${style.red(String(counts.failed))}`);
  }
  // Each status that says "no verdict" has its own count: it fails the run, and it is not a plain failure.
  if ((counts.inconclusive ?? 0) > 0) {
    parts.push(`Inconclusive: ${style.red(String(counts.inconclusive))}`);
  }
  if ((counts.judgeError ?? 0) > 0) {
    parts.push(`Judge error: ${style.red(String(counts.judgeError))}`);
  }
  if ((counts.budgetExceeded ?? 0) > 0) {
    parts.push(`Budget exceeded: ${style.red(String(counts.budgetExceeded))}`);
  }
  if ((counts.held ?? 0) > 0) {
    parts.push(`Held: ${style.cyan(String(counts.held))}`);
  }
  if (counts.skipped > 0) {
    parts.push(`Skipped: ${style.yellow(String(counts.skipped))}`);
  }
  if (counts.pending > 0) {
    parts.push(`Pending: ${style.cyan(String(counts.pending))}`);
  }
  if ((counts.interrupted ?? 0) > 0) {
    parts.push(`Interrupted: ${style.yellow(String(counts.interrupted))}`);
  }
  if ((counts.notSelected ?? 0) > 0) {
    parts.push(`Not selected: ${style.dim(String(counts.notSelected))}`);
  }
  parts.push(`Duration: ${style.dim(formatDuration(counts.durationMs))}`);
  return parts.join(" | ");
}
