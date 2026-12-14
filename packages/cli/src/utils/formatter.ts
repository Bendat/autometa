import pc from "picocolors";

import { redact } from "@autometa/env";
import { formatSummaryLine } from "@autometa/messages/terminal";

import type { HookFailure, RuntimeSummary, SummaryContext } from "../runtime/types";

export function formatSummary(
  summary: RuntimeSummary,
  context: SummaryContext
): string {
  return formatSummaryLine(summary, { environment: context.environment });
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
