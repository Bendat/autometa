import { INTROSPECTION_CODES, INTROSPECTION_RULES, type ProjectDiagnostic } from "@autometa/project";

import { formatStepFindings, plural, type StepsReport } from "../steps/report";

import type { PreflightDecision } from "./policy";

/** A finding the plan could not make because a file did not finish loading (the preflight left it out). */
export interface Unchecked {
  /** The project-relative file that did not finish loading. */
  readonly file: string;
  /** How many undefined-step findings under the nodes that file feeds were left out. */
  readonly skipped: number;
}

export interface PreflightText {
  /** Absent when the run stopped before there was a plan to read. */
  readonly report?: StepsReport | undefined;
  /** Everything to print that is not a step finding: the model's diagnostics, and the plan's warnings. AM1004 is left out. */
  readonly diagnostics: readonly ProjectDiagnostic[];
  readonly unchecked: readonly Unchecked[];
  readonly decision: PreflightDecision;
}

const INTROSPECTION: ReadonlySet<string> = new Set(INTROSPECTION_CODES);

const where = (diagnostic: ProjectDiagnostic): string =>
  diagnostic.file !== undefined ? `${diagnostic.file}${diagnostic.line !== undefined ? `:${diagnostic.line}` : ""}` : "";

/**
 * Introspection findings (AM1101 to AM1109), one block per code. The explanation is the same for every
 * file, so it appears once, with the files under it:
 *
 *     AM1102  A project file read an environment variable while Autometa was loading it (2)
 *       Read the variable in a fixture factory, a hook or a step, where the profile is chosen.
 *         src/steps/db.steps.ts:4  BASE_URL
 */
const introspectionBlocks = (diagnostics: readonly ProjectDiagnostic[]): string[] => {
  const lines: string[] = [];
  for (const code of INTROSPECTION_CODES) {
    const found = diagnostics.filter((diagnostic) => diagnostic.code === code);
    const rule = INTROSPECTION_RULES[code];
    if (found.length === 0 || !rule) {
      continue;
    }
    lines.push(`${code}  ${rule.summary} (${found.length})`, `  ${rule.fix}`);
    for (const diagnostic of found) {
      const [first = "", ...rest] = (diagnostic.detail ?? "").split("\n");
      lines.push(`    ${[where(diagnostic), first].filter((part) => part.length > 0).join("  ")}`);
      for (const more of rest) {
        lines.push(`      ${more.trim()}`);
      }
    }
  }
  return lines;
};

const plain = (diagnostics: readonly ProjectDiagnostic[]): string[] =>
  diagnostics.map((diagnostic) => `  ${diagnostic.code}: ${diagnostic.message.split("\n").join("\n    ")}`);

const summaryParts = (input: PreflightText): string[] => {
  const counts = input.report?.counts;
  const errors = input.diagnostics.filter((diagnostic) => diagnostic.severity === "error").length;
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

  const errors = input.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  const loadErrors = errors.filter((diagnostic) => INTROSPECTION.has(diagnostic.code));
  const otherErrors = errors.filter((diagnostic) => !INTROSPECTION.has(diagnostic.code));
  if (errors.length > 0) {
    lines.push("", `Errors (${errors.length})`);
    lines.push(...introspectionBlocks(loadErrors).map((line) => `  ${line}`), ...plain(otherErrors));
  }

  if (input.report) {
    lines.push(...formatStepFindings(input.report));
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
    for (const entry of input.unchecked) {
      lines.push(
        `  ${entry.file} did not finish loading, so ${entry.skipped === 0 ? "steps that it may define are" : `${plural(entry.skipped, "undefined step")} that it may define ${entry.skipped === 1 ? "was" : "were"}`} not reported.`
      );
    }
  }

  const { decision } = input;
  lines.push("");
  if (decision.stop && decision.reason === "strict") {
    lines.push(`--strict: the run did not start (exit code ${decision.exitCode}).`);
  } else if (decision.stop) {
    lines.push(`The run did not start (exit code ${decision.exitCode}).`);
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
