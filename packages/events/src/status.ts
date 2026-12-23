/**
 * Standardised execution statuses for Autometa test lifecycle events.
 */
export const TestStatus = {
  /** Not started. */
  IDLE: "idle",
  /** Running. */
  RUNNING: "running",
  /** Ended and passed. */
  PASSED: "passed",
  /** Ended and failed. */
  FAILED: "failed",
  /** Did not run, or stopped without failing. */
  SKIPPED: "skipped",
  /** Ended broken. */
  BROKEN: "broken",
} as const;

/** The status on a `status.changed` event: one of the values of the {@link TestStatus} object. */
export type TestStatus = (typeof TestStatus)[keyof typeof TestStatus];

/**
 * True for `passed`, `failed`, `skipped` and `broken`.
 *
 * @example
 * ```ts
 * import { isTerminalStatus, TestStatus } from "@autometa/events";
 *
 * isTerminalStatus(TestStatus.RUNNING); // false
 * ```
 */
export function isTerminalStatus(status: TestStatus): boolean {
  return (
    status === TestStatus.PASSED ||
    status === TestStatus.FAILED ||
    status === TestStatus.SKIPPED ||
    status === TestStatus.BROKEN
  );
}
