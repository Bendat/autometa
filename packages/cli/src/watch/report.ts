import { registerTestListener } from "@autometa/events";
import { redact } from "@autometa/env";
import { isFrameworkStackFile } from "@autometa/errors/node";
import { createScenarioViews, type ScenarioView } from "@autometa/messages/view";

import type { FeatureFailure } from "@autometa/messages";

import { WATCH_REPORT_TYPE, type WatchReport } from "./protocol";
import { isFailingStatus, type RuntimeSummary, type ScenarioStatus } from "../runtime/types";

const toPosix = (path: string): string => path.replace(/\\/gu, "/");

/**
 * Collects which feature files had a scenario that failed (or had no verdict) while a run goes, from the same scenario views the
 * terminal report is drawn from. The run's own listeners are not touched. A scenario that runs in this process is seen through
 * the events it emits; one that runs in a worker is seen only as the view the worker sends, which the run hands to `record`.
 */
export function collectFailedFeatures(projectRoot: string): {
  readonly failed: ReadonlySet<string>;
  /** Notes a scenario view, from a worker or from this process: the feature of one that failed is added to `failed`. */
  record(view: ScenarioView): void;
  stop(): void;
} {
  const failed = new Set<string>();
  const record = (view: ScenarioView): void => {
    const uri = view.feature.uri;
    if (uri !== undefined && view.outcome !== undefined && isFailingStatus(view.outcome.status as ScenarioStatus)) {
      failed.add(toPosix(uri));
    }
  };
  const stop = registerTestListener(
    createScenarioViews({
      root: projectRoot,
      isFrameworkFile: isFrameworkStackFile,
      redact,
      onScenario: record,
    }),
    { name: "watch report" }
  );
  return { failed, record, stop };
}

/** What a run tells the supervisor: the features that ran, the ones that failed, and the counts. */
export function reportOf(options: {
  readonly ran: readonly string[];
  readonly failed: ReadonlySet<string>;
  readonly failures: readonly FeatureFailure[];
  readonly summary: RuntimeSummary;
}): WatchReport {
  const { ran, summary } = options;
  const failed = new Set<string>(options.failed);
  for (const failure of options.failures) {
    failed.add(toPosix(failure.uri));
  }
  // A worker that ended while it had a feature file: that file did not pass.
  for (const failure of summary.workerFailures ?? []) {
    if (failure.file !== undefined) {
      failed.add(toPosix(failure.file));
    }
  }
  // A run that failed with no scenario to blame (an After hook that threw, a worker that ended with no file, a rejection
  // nothing handled) is all of its
  // features, as far as a rerun can say. A feature is never taken out of the failed set because another one is in it: the
  // watch keeps a feature as failed until a run passes it.
  const unattributed =
    (summary.hookFailures?.length ?? 0) > 0 ||
    (summary.lateFailures?.length ?? 0) > 0 ||
    (summary.workerFailures ?? []).some((failure) => failure.file === undefined);
  if (!summary.success && (failed.size === 0 || unattributed)) {
    for (const feature of ran) {
      failed.add(feature);
    }
  }
  const { total, passed, failed: failedCount, skipped, pending, inconclusive, judgeError, budgetExceeded, flaky, held, notSelected, durationMs } =
    summary;
  return {
    ran: [...ran].sort(),
    failed: Array.from(failed).sort(),
    nothing: false,
    summary: { total, passed, failed: failedCount, skipped, pending, inconclusive, judgeError, budgetExceeded, flaky, held, notSelected, durationMs },
  };
}

/** Sends the report to the supervisor over the IPC channel, when the run has one. Waits until it is sent: the process may end next. */
export async function sendReport(report: WatchReport): Promise<void> {
  if (typeof process.send !== "function") {
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      process.send?.({ type: WATCH_REPORT_TYPE, report }, () => resolve());
    } catch {
      // The supervisor is gone: nobody is waiting for the report.
      resolve();
    }
  });
}
