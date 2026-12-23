import pc from "picocolors";

import { redact } from "@autometa/env";
import { formatSummaryLine } from "@autometa/messages/terminal";

import type { HookFailure, RuntimeSummary, SummaryContext } from "../runtime/types";

export function formatSummary(
  summary: RuntimeSummary,
  context: SummaryContext
): string {
  const line = formatSummaryLine(summary, { environment: context.environment });
  // Rejections and errors nothing handled are in no scenario's count, so the line says there were some.
  const errors = summary.lateFailures?.length ?? 0;
  const counted = errors > 0 ? `${line} | Errors: ${errors}` : line;
  // A run with more than one worker says so (D-148 item 5).
  return context.workers !== undefined && context.workers > 1 ? `${counted} | Workers: ${context.workers}` : counted;
}

/**
 * What names a hook that failed, without its error: `AfterAll "close the till" (src/suite.ts:7)`. A failure that carries
 * no hook (the error alone reached the runtime, a fixture's teardown for one) is `A teardown`.
 */
export function describeHookFailure(failure: HookFailure): string {
  const kind = failure.kind ?? "A teardown";
  const name = failure.name ? ` "${failure.name}"` : "";
  const where = failure.source ? ` (${failure.source})` : "";
  return `${kind}${name}${where}`;
}

/**
 * One block for each After hook of a feature or of the process that threw: the hook, then its error, with a secret
 * the run knows masked. The scenarios keep their results, so this is the only place the failure shows in the summary.
 * Empty when no hook failed.
 */
export function formatHookFailures(summary: RuntimeSummary): readonly string[] {
  return (summary.hookFailures ?? []).map((failure) => {
    const [first = "", ...rest] = redact(failure.error.message).split("\n");
    const detail = rest.map((line) => `    ${line}`).join("\n");
    return `${pc.red("✗")} ${pc.bold(describeHookFailure(failure))} ${pc.red("failed:")} ${first}${detail ? `\n${detail}` : ""}`;
  });
}

/**
 * One block for each worker that ended while it had a feature file (AM3501): its number, what ended it and the file it had.
 * The scenario that was running shows the error in its own block; this is the one place the failure shows when no scenario
 * was in flight. Empty when no worker did.
 */
export function formatWorkerFailures(summary: RuntimeSummary): readonly string[] {
  return (summary.workerFailures ?? []).map((failure) => {
    const where = failure.file ? ` while it had ${failure.file}` : "";
    return `${pc.red("✗")} ${pc.bold(`AM3501: worker ${failure.worker}`)} ${pc.red(`ended (${failure.ended})${where}`)}`;
  });
}

/** One block for each rejection or error nothing handled (AM5003), masked where it was made. Empty when there was none. */
export function formatLateFailures(summary: RuntimeSummary): readonly string[] {
  return (summary.lateFailures ?? []).map((failure) => `${pc.red("✗")} ${redact(failure.error.message)}`);
}

/**
 * The closing list of the quarantine (D-129 item 2): which scenarios an entry held, and which entries hold nothing and
 * can go (AM7005). One line to count them and one for each scenario, so the file is read once at the end of the run.
 * Empty when no scenario of the run has an entry.
 */
export function formatQuarantine(summary: RuntimeSummary): readonly string[] {
  const held = summary.scenarios.filter((scenario) => scenario.quarantine?.state === "held");
  const passing = summary.scenarios.filter((scenario) => scenario.quarantine?.state === "passed");
  if (held.length === 0 && passing.length === 0) {
    return [];
  }
  const counts = [`${held.length} held`, `${passing.length} passing`].join(", ");
  const heading =
    passing.length > 0
      ? `quarantined: ${counts}: remove the entries of the passing ones from autometa.quarantine.json (AM7005)`
      : `quarantined: ${counts}`;
  const line = (mark: string, scenario: (typeof held)[number]): string => {
    const entry = scenario.quarantine;
    const facts = entry
      ? `${entry.reason}; ${entry.owner}, since ${entry.since}${entry.expires ? `, expires ${entry.expires}` : ""}${entry.issue ? `, ${entry.issue}` : ""}`
      : "";
    return `  ${mark} ${scenario.fullName}${facts ? pc.dim(` (${facts})`) : ""}`;
  };
  return [
    pc.cyan(redact(heading)),
    ...held.map((scenario) => redact(line("◇", scenario))),
    ...passing.map((scenario) => redact(line("✓", scenario))),
  ];
}
