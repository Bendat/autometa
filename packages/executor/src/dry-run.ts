import type { ScenarioExecution, StepResolutionIssue } from "@autometa/test-builder";

/**
 * Environment variable that switches the executor into dry-run mode.
 * In a dry run every step is resolved against the registered step definitions, but no step
 * handler, hook or lifecycle event is invoked. Undefined and ambiguous steps fail the scenario.
 */
export const DRY_RUN_ENV_VAR = "AUTOMETA_DRY_RUN";

const FALSY_VALUES = new Set(["", "0", "false", "no", "off"]);

export function isDryRunEnabled(
  env: Record<string, string | undefined> | undefined = globalThis.process?.env
): boolean {
  const raw = env?.[DRY_RUN_ENV_VAR];
  if (raw === undefined) {
    return false;
  }
  return !FALSY_VALUES.has(raw.trim().toLowerCase());
}

/**
 * Raised by a dry run when a scenario contains undefined or ambiguous steps.
 */
export class DryRunStepResolutionError extends Error {
  readonly issues: readonly StepResolutionIssue[];

  constructor(message: string, issues: readonly StepResolutionIssue[]) {
    super(message);
    this.name = "DryRunStepResolutionError";
    this.issues = issues;
  }
}

function formatLocation(uri: string | undefined, issue: StepResolutionIssue): string {
  const file = uri && uri.length > 0 ? uri : "<unknown feature>";
  if (issue.line === undefined) {
    return file;
  }
  return `${file}:${issue.line}${issue.column !== undefined ? `:${issue.column}` : ""}`;
}

/**
 * Formats step resolution issues as `file:line` diagnostics with closest-match suggestions.
 */
export function formatStepResolutionIssues(
  uri: string | undefined,
  issues: readonly StepResolutionIssue[]
): string {
  const blocks = issues.map((issue) => {
    const label = issue.kind === "undefined" ? "Undefined step" : "Ambiguous step";
    const keyword = issue.keyword ? `${issue.keyword} ` : "";
    const lines = [`${label} at ${formatLocation(uri, issue)}`, `  ${keyword}${issue.text}`];

    if (issue.kind === "ambiguous") {
      lines.push("  Matched by:");
      for (const candidate of issue.candidates) {
        lines.push(`    - ${candidate}`);
      }
      return lines.join("\n");
    }

    const { sameType, differentType, weakMatch } = issue.suggestions;
    if (sameType.length > 0) {
      lines.push(weakMatch ? "  Closest step (weak match):" : "  Did you mean:");
      for (const suggestion of sameType) {
        lines.push(`    - ${suggestion}`);
      }
    }
    if (differentType.length > 0) {
      lines.push("  Close matches with a different step type:");
      for (const suggestion of differentType) {
        lines.push(`    - ${suggestion}`);
      }
    }
    return lines.join("\n");
  });

  return blocks.join("\n\n");
}

/**
 * Resolves the steps of a scenario without executing anything. Throws a
 * {@link DryRunStepResolutionError} when any step is undefined or ambiguous.
 */
export function runScenarioDryRun<World>(execution: ScenarioExecution<World>): void {
  const issues = execution.analyzeSteps?.() ?? [];
  if (issues.length === 0) {
    return;
  }
  const uri = execution.feature.feature.uri;
  throw new DryRunStepResolutionError(
    `Dry run found ${issues.length} unresolved step${issues.length === 1 ? "" : "s"} in scenario '${execution.name}':\n\n${formatStepResolutionIssues(uri, issues)}`,
    issues
  );
}
