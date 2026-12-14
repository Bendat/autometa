import pc from "picocolors";

import { redact } from "@autometa/env";
import { formatDuration } from "@autometa/messages/terminal";

import type { HookFailure, RuntimeSummary, SummaryContext } from "../runtime/types";

export function formatSummary(
  summary: RuntimeSummary,
  context: SummaryContext
): string {
  const parts: string[] = [`Environment: ${pc.cyan(context.environment)}`];

  parts.push(`Total: ${pc.bold(String(summary.total))}`);

  if (summary.passed > 0) {
    parts.push(`Passed: ${pc.green(String(summary.passed))}`);
  }

  if (summary.failed > 0) {
    parts.push(`Failed: ${pc.red(String(summary.failed))}`);
  }

  // Each status that says "no verdict" has its own count: it fails the run, and it is not a plain failure.
  if (summary.inconclusive > 0) {
    parts.push(`Inconclusive: ${pc.red(String(summary.inconclusive))}`);
  }

  if (summary.judgeError > 0) {
    parts.push(`Judge error: ${pc.red(String(summary.judgeError))}`);
  }

  if (summary.budgetExceeded > 0) {
    parts.push(`Budget exceeded: ${pc.red(String(summary.budgetExceeded))}`);
  }

  // A scenario a quarantine entry holds is not a failure: it has its own count, and the run does not fail for it.
  if (summary.held > 0) {
    parts.push(`Held: ${pc.cyan(String(summary.held))}`);
  }

  if (summary.skipped > 0) {
    parts.push(`Skipped: ${pc.yellow(String(summary.skipped))}`);
  }

  if (summary.pending > 0) {
    parts.push(`Pending: ${pc.cyan(String(summary.pending))}`);
  }

  parts.push(`Duration: ${pc.dim(formatDuration(summary.durationMs))}`);

  return parts.join(" | ");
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
