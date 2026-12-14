import { registerTestListener } from "@autometa/events";
import { redact } from "@autometa/env";
import { isFrameworkStackFile } from "@autometa/errors/node";
import { createScenarioViews } from "@autometa/messages/view";

import type { FeatureFailure } from "@autometa/messages";

import { WATCH_REPORT_TYPE, type WatchReport } from "./protocol";
import { isFailingStatus, type RuntimeSummary, type ScenarioStatus } from "../runtime/types";

const toPosix = (path: string): string => path.replace(/\\/gu, "/");

/**
 * Collects which feature files had a scenario that failed (or had no verdict) while a run goes, from the same scenario views the
 * terminal report is drawn from. The run's own listeners are not touched.
 */
export function collectFailedFeatures(projectRoot: string): {
  readonly failed: ReadonlySet<string>;
  stop(): void;
} {
  const failed = new Set<string>();
  const stop = registerTestListener(
    createScenarioViews({
      root: projectRoot,
      isFrameworkFile: isFrameworkStackFile,
      redact,
      onScenario: (view) => {
        const uri = view.feature.uri;
        if (uri !== undefined && view.outcome !== undefined && isFailingStatus(view.outcome.status as ScenarioStatus)) {
          failed.add(toPosix(uri));
        }
      },
    }),
    { name: "watch report" }
  );
  return { failed, stop };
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
  // A run that failed with no scenario to blame (an After hook that threw) is all of its features, as far as a rerun can say.
  if (!summary.success && failed.size === 0) {
    for (const feature of ran) {
      failed.add(feature);
    }
  }
  const { total, passed, failed: failedCount, skipped, pending, inconclusive, judgeError, budgetExceeded, flaky, held, durationMs } = summary;
  return {
    ran: [...ran].sort(),
    failed: Array.from(failed).sort(),
    nothing: false,
    summary: { total, passed, failed: failedCount, skipped, pending, inconclusive, judgeError, budgetExceeded, flaky, held, durationMs },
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
