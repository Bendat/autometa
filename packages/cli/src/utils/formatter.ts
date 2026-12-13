import pc from "picocolors";

import { redact } from "@autometa/env";

import type {
  HookFailure,
  RuntimeSummary,
  ScenarioStatus,
  SummaryContext,
} from "../runtime/types";

export interface FormattedReport {
  readonly status: ScenarioStatus;
  readonly fullName: string;
  readonly durationMs?: number;
  readonly error?: Error;
  readonly reason?: string;
}

export function formatScenarioReport(report: FormattedReport): string {
  const statusLabel = formatStatusLabel(report.status);
  const duration = report.durationMs !== undefined 
    ? formatDuration(report.durationMs) 
    : "";
  
  const nameWithDuration = duration 
    ? `${report.fullName} ${pc.dim(`(${duration})`)}`
    : report.fullName;
  
  return `${statusLabel} ${nameWithDuration}`;
}

export function formatStatusLabel(status: ScenarioStatus): string {
  switch (status) {
    case "passed":
      return pc.green("✓ PASS");
    case "failed":
      return pc.red("✗ FAIL");
    case "skipped":
      return pc.yellow("○ SKIP");
    case "pending":
      return pc.cyan("◌ PEND");
    case "inconclusive":
      return pc.red("? INCONCLUSIVE");
    case "judge-error":
      return pc.red("! JUDGE ERROR");
    case "budget-exceeded":
      return pc.red("◔ BUDGET EXCEEDED");
    default:
      return assertUnreachable(status);
  }
}

export function formatDuration(ms: number): string {
  if (ms < 1) {
    return `${ms.toFixed(2)} ms`;
  }
  if (ms < 1000) {
    return `${ms.toFixed(0)} ms`;
  }
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatError(error: Error): string {
  const stack = error.stack ?? error.message;
  // Indent each line and apply dim color to stack traces
  return stack
    .split("\n")
    .map((line, index) => {
      const indented = `    ${line}`;
      // First line (message) in red, stack traces in dim
      return index === 0 ? pc.red(indented) : pc.dim(indented);
    })
    .join("\n");
}

export function formatReason(reason: string): string {
  return pc.dim(`    Reason: ${reason}`);
}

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

export function formatFeatureHeader(featureName: string): string {
  return `\n${pc.bold(pc.blue(`Feature: ${featureName}`))}`;
}

export function formatRuleHeader(ruleName: string, indent = 2): string {
  const spaces = " ".repeat(indent);
  return `${spaces}${pc.bold(pc.magenta(`Rule: ${ruleName}`))}`;
}

function assertUnreachable(value: never): never {
  throw new Error(`Unhandled scenario status: ${String(value)}`);
}
