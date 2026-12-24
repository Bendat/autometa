import { runIdentity } from "@autometa/env";
import { toRelative } from "@autometa/project";

import { describeHookFailure } from "../utils/formatter";
import { startMessagesOutput, warnMessagesOutput, type MessagesFormatSpec, type MessagesOutput } from "../utils/messages-output";
import type { StandalonePlan } from "./standalone-run";
import type { RuntimeSummary } from "./types";

/** What starting the Messages stream of a planned run needs: the formats asked for and where paths are read from. */
export interface PlanMessagesOptions {
  readonly cwd: string;
  readonly projectRoot: string;
  /** `--format`, parsed. */
  readonly formatSpecs: readonly MessagesFormatSpec[];
  readonly dryRun?: boolean | undefined;
  /** The environment the CLI resolved, which the stream records. */
  readonly environment: string;
}

/**
 * Starts the Messages stream of a planned run: the head (`meta`, every selected feature's source and pickles, the catalogue)
 * and `testRunStarted`, written once by this process whether the scenarios run here or on workers (D-149 item 1). Returns
 * `undefined` when no format was asked for, or for a dry run, which runs no scenario and so writes none.
 */
export function startPlanMessages(plan: StandalonePlan, options: PlanMessagesOptions): MessagesOutput | undefined {
  const { cwd, projectRoot } = options;
  const messagesSpec = options.formatSpecs[0];
  if (messagesSpec && options.dryRun) {
    warnMessagesOutput(`--format ${messagesSpec.format} writes nothing in a dry run, so "${messagesSpec.path}" was not written.`);
  }
  return messagesSpec && !options.dryRun
    ? startMessagesOutput({
        spec: messagesSpec,
        cwd,
        projectRoot,
        features: plan.featureFiles.map((file) => toRelative(projectRoot, file)),
        catalogue: plan.catalogue,
        ...(plan.failures.length > 0 ? { featureFailures: plan.failures } : {}),
        // The stream names the run as a suite reads it in `run.id`.
        testRunId: runIdentity().id,
        environment: options.environment,
        ...(plan.traceLink !== undefined ? { traceLink: plan.traceLink } : {}),
      })
    : undefined;
}

/**
 * Ends the Messages stream with the run's verdict. A run that fails only because an After hook did has no failed scenario to
 * say so, and a worker that ended while it had a feature file left nothing in the stream for the scenarios it lost: the end
 * of the stream says both (D-149 item 3, D-150 item 1).
 */
export function finishPlanMessages(output: MessagesOutput | undefined, summary: RuntimeSummary): void {
  const lost = (summary.workerFailures ?? []).map(
    (failure) => `AM3501: ${failure.error.message.split("\n")[0]}${failure.file ? ` Its file: ${failure.file}.` : ""}`
  );
  const hookFailureMessage = [
    ...(summary.hookFailures ?? []).map((failure) => `${describeHookFailure(failure)} failed: ${failure.error.message}`),
    ...lost,
    ...(summary.lateFailures ?? []).map((failure) => failure.error.message),
  ].join("\n");
  output?.finish({ success: summary.success, ...(hookFailureMessage ? { message: hookFailureMessage } : {}) });
}
