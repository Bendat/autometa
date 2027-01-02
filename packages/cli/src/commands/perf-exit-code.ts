import { THRESHOLDS_FAILED_EXIT_CODE } from "../perf/thresholds";
import { INTERRUPTED_EXIT_CODE } from "./run";

/** A load that failed with no threshold to blame: it did not run its course, or left something behind. */
export const LOAD_FAILED_EXIT_CODE = 1;

/** How a load ended, as its exit code reads it. */
export interface LoadEnd {
  /** Stopped with Ctrl-C. */
  readonly interrupted: boolean;
  /** Every threshold held. */
  readonly thresholdsHeld: boolean;
  /** A threshold's `stopOnFail` stopped the load. */
  readonly stoppedOnFail: boolean;
  /** The load did not run its course: a worker was lost, or a limit stopped it. */
  readonly incomplete: boolean;
  /** A fixture or hook failed to tear down after the load. */
  readonly teardownFailed: boolean;
  /** How many workers the grace ended. */
  readonly endedWorkers: number;
}

/**
 * A load's exit code: 130 when it was stopped with Ctrl-C, else 8 when a threshold failed, else 1 when it did not run
 * its course or left something behind, else 0. A worker the grace ended is both: one ended during the load lost its
 * last figures, and one ended in its tear-down did not finish it.
 */
export function loadExitCode(end: LoadEnd): number {
  if (end.interrupted) return INTERRUPTED_EXIT_CODE;
  if (end.stoppedOnFail || !end.thresholdsHeld) return THRESHOLDS_FAILED_EXIT_CODE;
  const failed = end.incomplete || end.teardownFailed || end.endedWorkers > 0;
  return failed ? LOAD_FAILED_EXIT_CODE : 0;
}
