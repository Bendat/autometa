import { AM2108, INTROSPECTION_CODES, type ProjectDiagnostic } from "@autometa/project";

import { introspectionBlocks, uncheckedLines, type Unchecked } from "../steps/introspection-text";
import { formatStepFindings, plural, type StepsReport } from "../steps/report";

import { isEnvFailure, type PreflightDecision } from "./policy";

export type { Unchecked };

export interface PreflightText {
  /** Absent when the run stopped before there was a plan to read. */
  readonly report?: StepsReport | undefined;
  /** Everything to print that is not a step finding: the model's diagnostics, and the plan's warnings. AM1004 is left out. */
  readonly diagnostics: readonly ProjectDiagnostic[];
  readonly unchecked: readonly Unchecked[];
  readonly decision: PreflightDecision;
}

const INTROSPECTION: ReadonlySet<string> = new Set(INTROSPECTION_CODES);

/** Where a finding is, when it has a place: its file (or feature) and line, as `verify` and `steps` print them. */
const at = (diagnostic: ProjectDiagnostic): string => {
  const file = diagnostic.uri ?? diagnostic.file;
  return file === undefined ? "" : `  (${file}${diagnostic.line !== undefined ? `:${diagnostic.line}` : ""})`;
};

const plain = (diagnostics: readonly ProjectDiagnostic[]): string[] =>
  diagnostics.map((diagnostic) => `  ${diagnostic.code}: ${diagnostic.message.split("\n").join("\n    ")}${at(diagnostic)}`);

/** The nodes whose env would fail, in the order they were found: they have a section of their own, not a place among the errors. */
const envFailures = (diagnostics: readonly ProjectDiagnostic[]): ProjectDiagnostic[] => diagnostics.filter(isEnvFailure);

/** The section for the nodes whose env would fail (D-118): the node, how many scenarios fail, and what the run says about it. */
const envSection = (failures: readonly ProjectDiagnostic[]): string[] => {
  const lines = ["", `Env (${failures.length})`];
  for (const failure of failures) {
    const [first = "", ...rest] = failure.message.split("\n");
    lines.push(
      `  ${failure.node ?? "root"}${failure.scenarios !== undefined ? `  ${plural(failure.scenarios, "scenario")} will fail` : ""}`,
      `    ${failure.code}: ${first}`,
      ...rest.map((line) => `      ${line.trim()}`)
    );
  }
  lines.push("  Run `autometa env check` to see every node.");
  return lines;
};

const summaryParts = (input: PreflightText): string[] => {
  const counts = input.report?.counts;
  const failedNodes = envFailures(input.diagnostics).length;
  const errors = input.diagnostics.filter((diagnostic) => diagnostic.severity === "error" && !isEnvFailure(diagnostic)).length;
  const warnings = input.diagnostics.filter((diagnostic) => diagnostic.severity === "warning").length;
  const parts: string[] = [];
  if (errors > 0) {
    parts.push(plural(errors, "error"));
  }
  if (counts) {
    if (counts.undefined > 0) {
      parts.push(`${counts.undefined} undefined ${counts.undefined === 1 ? "step" : "steps"}`);
    }
    if (counts.ambiguous > 0) {
      parts.push(`${counts.ambiguous} ambiguous ${counts.ambiguous === 1 ? "step" : "steps"}`);
    }
    if (counts.outOfScope > 0) {
      parts.push(`${counts.outOfScope} ${counts.outOfScope === 1 ? "step" : "steps"} defined out of scope`);
    }
    if (counts.stepData > 0) {
      parts.push(`${counts.stepData} ${counts.stepData === 1 ? "step" : "steps"} whose table or doc string does not fit ${counts.stepData === 1 ? "its" : "their"} definition`);
    }
  }
  if (failedNodes > 0) {
    parts.push(`${failedNodes} ${failedNodes === 1 ? "node" : "nodes"} whose env would fail`);
  }
  if (warnings > 0) {
    parts.push(plural(warnings, "warning"));
  }
  return parts;
};

/** True when there is anything to print: a finding, a warning or an error. A clean project prints nothing. */
export const hasFindings = (input: PreflightText): boolean => summaryParts(input).length > 0 || input.unchecked.length > 0;

/**
 * What `autometa run` prints before it starts anything. A clean project prints nothing (the caller
 * may print {@link formatClean}). Otherwise: one summary line, then the findings grouped by kind,
 * then what the run will do about them.
 */
export const formatPreflight = (input: PreflightText): string => {
  const lines: string[] = [];
  const parts = summaryParts(input);
  lines.push(`Preflight: ${parts.length > 0 ? parts.join(", ") : "nothing to report"}.`);

  const errors = input.diagnostics.filter((diagnostic) => diagnostic.severity === "error" && !isEnvFailure(diagnostic));
  const loadErrors = errors.filter((diagnostic) => INTROSPECTION.has(diagnostic.code));
  const otherErrors = errors.filter((diagnostic) => !INTROSPECTION.has(diagnostic.code));
  if (errors.length > 0) {
    lines.push("", `Errors (${errors.length})`);
    lines.push(...introspectionBlocks(loadErrors).map((line) => `  ${line}`), ...plain(otherErrors));
  }

  if (input.report) {
    lines.push(...formatStepFindings(input.report));
  }

  const failedNodes = envFailures(input.diagnostics);
  if (failedNodes.length > 0) {
    lines.push(...envSection(failedNodes));
  }

  const warnings = input.diagnostics.filter((diagnostic) => diagnostic.severity === "warning");
  if (warnings.length > 0) {
    lines.push("", `Warnings (${warnings.length})`);
    lines.push(
      ...introspectionBlocks(warnings.filter((diagnostic) => INTROSPECTION.has(diagnostic.code))).map((line) => `  ${line}`),
      ...plain(warnings.filter((diagnostic) => !INTROSPECTION.has(diagnostic.code)))
    );
  }

  if (input.unchecked.length > 0) {
    lines.push("", "Not checked");
    lines.push(...uncheckedLines(input.unchecked));
  }

  const { decision } = input;
  lines.push("");
  if (decision.stop && decision.reason === "strict") {
    lines.push(`--strict: the run did not start (exit code ${decision.exitCode}).`);
  } else if (decision.stop) {
    lines.push(`The run did not start (exit code ${decision.exitCode}).`);
  } else if (errors.some((diagnostic) => diagnostic.code === AM2108)) {
    lines.push(
      "The run continues, and a feature that cannot be placed fails while the other features run, as under any runner. `--strict` stops the run instead."
    );
  } else if (failedNodes.length > 0) {
    lines.push(
      "The run continues, and the scenarios of these nodes fail when they start, as they do without a preflight. `--strict` stops the run instead."
    );
  } else if (input.report && input.report.counts.undefined + input.report.counts.ambiguous + input.report.counts.outOfScope > 0) {
    lines.push("The run continues, and the scenarios with these steps fail as they do without a preflight. `autometa steps` lists every step finding.");
  } else {
    lines.push("The run continues.");
  }
  return `${lines.join("\n")}\n`;
};

/** The one line printed with `--verbose` when nothing is wrong. */
export const formatClean = (report: StepsReport, durationMs: number): string =>
  `[autometa] Preflight: ${plural(report.counts.steps, "step")} in ${plural(report.counts.scenarios, "scenario")} checked against ${plural(report.counts.definitions, "step definition")}; nothing to report (${durationMs} ms).`;
