import { AM2301, AM2302, AM2303, AM2304, AM2309, AM2312 } from "@autometa/project";
import type { ProjectPlan } from "@autometa/project/pure";

import { firstLine } from "../report/diagnostics";
import type { RawDiagnostic } from "../report/document";

import { plural } from "./plural";
import type { ReportWarning, StepDataFinding, StepFinding, StepsReport } from "./report";

/** The step counts both `verify` and `steps` print: `counts` means one thing in the two documents. */
export interface StepCounts {
  /** Features with at least one scenario in the checked set. */
  readonly features: number;
  readonly scenarios: number;
  /** Steps checked: every step of every selected scenario (a Background step counts once per scenario). */
  readonly steps: number;
  /** Steps that bind to exactly one definition their feature's node can see. */
  readonly resolved: number;
  /** The number of diagnostics of each kind in the same document (AM2101; AM2102; AM2103 and AM2104; AM2301, AM2302 and AM2309). */
  readonly undefined: number;
  readonly ambiguous: number;
  readonly outOfScope: number;
  /** Steps whose table or doc string does not fit their definition. */
  readonly stepData: number;
}

const UNDEFINED_CODES: ReadonlySet<string> = new Set(["AM2101"]);
const AMBIGUOUS_CODES: ReadonlySet<string> = new Set(["AM2102"]);
const OUT_OF_SCOPE_CODES: ReadonlySet<string> = new Set(["AM2103", "AM2104"]);
const STEP_DATA_CODES: ReadonlySet<string> = new Set([AM2301, AM2302, AM2303, AM2304, AM2309, AM2312]);

const countOf = (diagnostics: readonly { readonly code: string }[], codes: ReadonlySet<string>): number =>
  diagnostics.filter((entry) => codes.has(entry.code)).length;

/**
 * The counts of a plan and the diagnostics of the same document. What was checked comes from the plan; what was
 * found is the number of diagnostics of each kind, so a count can never disagree with the list it counts.
 */
export const stepCounts = (plan: Pick<ProjectPlan, "scenarios">, diagnostics: readonly { readonly code: string }[]): StepCounts => ({
  features: new Set(plan.scenarios.map((scenario) => scenario.uri)).size,
  scenarios: plan.scenarios.length,
  steps: plan.scenarios.reduce((total, scenario) => total + scenario.steps.length, 0),
  resolved: plan.scenarios.reduce((total, scenario) => total + scenario.steps.filter((step) => step.status === "bound").length, 0),
  undefined: countOf(diagnostics, UNDEFINED_CODES),
  ambiguous: countOf(diagnostics, AMBIGUOUS_CODES),
  outOfScope: countOf(diagnostics, OUT_OF_SCOPE_CODES),
  stepData: countOf(diagnostics, STEP_DATA_CODES),
});

/** An undefined, ambiguous or out-of-scope step as a diagnostic (an error). */
export const stepFinding = (finding: StepFinding): RawDiagnostic => {
  const where = finding.node === "root" ? "the root" : `"${finding.node}"`;
  const message =
    finding.code === "AM2101"
      ? `No step definition matches "${finding.step}"; the feature runs on ${where}.`
      : finding.code === "AM2102"
        ? `"${finding.step}" matches ${plural(finding.candidates?.length ?? 0, "definition")} on one node; a run takes the first.`
        : `"${finding.step}" is defined, but not where the feature runs (${where}).`;
  return {
    code: finding.code,
    severity: "error",
    message,
    location: { file: finding.feature, line: finding.line },
    scope: finding.node,
    details: { step: finding.step, ...(finding.candidates ? { candidates: finding.candidates } : {}) },
  };
};

/** A table or doc string that does not fit the definition its step binds to (AM2301, AM2302, AM2309), with the definition named. */
export const stepDataDiagnostic = (finding: StepDataFinding): RawDiagnostic => {
  const definition = finding.candidates?.[0];
  return {
    code: finding.code,
    severity: "error",
    message: finding.message.split("\n")[0] ?? finding.message,
    location: { file: finding.feature, line: finding.line },
    scope: finding.node,
    details: {
      step: finding.step,
      ...(definition?.file !== undefined ? { definition: { file: definition.file, ...(definition.line !== undefined ? { line: definition.line } : {}) } } : {}),
    },
  };
};

/** A warning of the report as a diagnostic: the first line of its message, and the rest (or the detail the loader gave) as `details.detail`. */
export const warningDiagnostic = (warning: ReportWarning): RawDiagnostic => {
  const { line, rest } = firstLine(warning.message);
  const detail = warning.detail ?? (rest.length > 0 ? rest : undefined);
  const details = { ...(detail !== undefined ? { detail } : {}), ...(warning.entry !== undefined ? { entry: warning.entry } : {}) };
  return {
    code: warning.code,
    severity: "warning",
    message: line,
    ...(warning.file !== undefined ? { location: { file: warning.file, ...(warning.line !== undefined ? { line: warning.line } : {}) } } : {}),
    ...(warning.node !== undefined ? { scope: warning.node } : {}),
    ...(Object.keys(details).length > 0 ? { details } : {}),
  };
};

/** The errors of a steps report: undefined, ambiguous and out-of-scope steps, and tables or doc strings that do not fit. */
export const stepErrors = (report: Pick<StepsReport, "undefined" | "ambiguous" | "outOfScope" | "stepData">): RawDiagnostic[] => [
  ...[...report.undefined, ...report.ambiguous, ...report.outOfScope].map(stepFinding),
  ...report.stepData.map(stepDataDiagnostic),
];

/** Every finding of a steps report as a diagnostic: the errors, then the warnings. Not yet sorted or numbered. */
export const stepDiagnostics = (
  report: Pick<StepsReport, "undefined" | "ambiguous" | "outOfScope" | "stepData" | "warnings">
): RawDiagnostic[] => [...stepErrors(report), ...report.warnings.map(warningDiagnostic)];
