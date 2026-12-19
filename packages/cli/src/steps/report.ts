import { AM2301, AM2302, AM2303, AM2304, AM2309, AM2312, INTROSPECTION_CODES } from "@autometa/project";
import type { ExpressionSpec, ProjectDiagnostic, ProjectModel, ProjectPlan, StepDef } from "@autometa/project/pure";

import { documentHead, numberDiagnostics, type CommandDocumentHead } from "../report/document";

import { stepCounts, stepDiagnostics, type StepCounts } from "./diagnostics";
import { introspectionBlocks, uncheckedLines, type Unchecked } from "./introspection-text";
import { plural } from "./plural";

export type { Unchecked };
export { plural };

/** The `schema` value of the JSON document. It changes only when a field is removed or changes meaning. */
export const STEPS_SCHEMA = "autometa.steps/v1";

/** Exit code when the report holds an error finding, or, under `--strict`, a warning (D-33, D-113). */
export const STRICT_EXIT_CODE = 4;

/** A step definition, as the report names it. `file` is relative to the project root. */
export interface DefinitionRef {
  readonly id: string;
  readonly keyword: StepDef["keyword"];
  readonly expression: ExpressionSpec;
  readonly node: string;
  /** The step pack that registered it, when one did. */
  readonly pack?: string;
  readonly file?: string;
  readonly line?: number;
}

/** A step in a feature that has no definition it can use. `feature` is relative to the project root. */
export interface StepFinding {
  /** AM2101, AM2102, AM2103 or AM2104. */
  readonly code: string;
  readonly feature: string;
  readonly line: number;
  /** The step as written, keyword included. For an outline, the example text that failed. */
  readonly step: string;
  /** The node the feature runs on. */
  readonly node: string;
  /** Ambiguous: the tied definitions, in the order a run tries them. Out of scope: the definitions that match. */
  readonly candidates?: readonly DefinitionRef[];
}

/**
 * A step whose table or doc string does not fit the definition it binds to (`AM2301`, `AM2302`, `AM2309`): the feature gives
 * one the definition does not declare, or lacks one it declares and does not make optional. `feature` is relative to the project root.
 */
export interface StepDataFinding extends StepFinding {
  /** The plan's message, which names the feature step and the definition. */
  readonly message: string;
}

/** A finding about the project or a definition that is not one of the three step kinds (AM2105 to AM2107, and the model's warnings). */
export interface ReportWarning {
  readonly code: string;
  readonly message: string;
  readonly file?: string;
  readonly line?: number;
  readonly node?: string;
  /** For AM1101 to AM1105: what the file did, for example `127.0.0.1:5432` or `BASE_URL`. */
  readonly detail?: string;
  /** For AM7003: the index of the quarantine file's entry. */
  readonly entry?: number;
}

/**
 * What `formatStepsText`, the run's preflight and the stages of `autometa verify` read. The JSON document is
 * `stepsDocument(report)`: the findings below are its diagnostics there.
 */
export interface StepsReport {
  /** The profile (`-e`, `AUTOMETA_ENVIRONMENT`, the config's selector, or `default`). */
  readonly profile: string;
  /** The tag expression that narrowed the scenarios, or `null`. */
  readonly tags: string | null;
  readonly selection: {
    readonly groups: readonly string[];
    readonly modules: readonly string[];
    readonly paths: readonly string[];
  };
  /** False when `-g`, `-m`, `-t` or a path narrowed the project: the counts then cover the selection, and `unused` the selected nodes. */
  readonly wholeProject: boolean;
  readonly counts: StepsCounts;
  readonly undefined: readonly StepFinding[];
  readonly ambiguous: readonly StepFinding[];
  readonly outOfScope: readonly StepFinding[];
  /** Steps whose table or doc string does not fit the definition they bind to (AM2301, AM2302, AM2309). Absent in a report written before they were checked. */
  readonly stepData: readonly StepDataFinding[];
  readonly unused: readonly DefinitionRef[];
  readonly warnings: readonly ReportWarning[];
  /** What the plan could not know, in sentences. */
  readonly limits: readonly string[];
  /** Files that did not finish loading, with the undefined-step findings left out because of them. */
  readonly unchecked: readonly Unchecked[];
  /**
   * The display titles of the nodes that have one (D-183), by id, for the text report. Not in the JSON document: a node is
   * named by its id there. Absent when no node has a title.
   */
  readonly titles?: Readonly<Record<string, string>>;
}

/** The counts of a steps report: the ones `verify` prints too, then what only `steps` knows. */
export interface StepsCounts extends StepCounts {
  /** Step definitions in the project. */
  readonly definitions: number;
  readonly unused: number;
  readonly warnings: number;
}

const INTROSPECTION: ReadonlySet<string> = new Set(INTROSPECTION_CODES);

/** The codes of a table or doc string that does not fit its step definition. */
export const STEP_DATA_CODES: readonly string[] = [AM2301, AM2302, AM2303, AM2304, AM2309, AM2312];

const definitionRef = (step: StepDef): DefinitionRef => ({
  id: step.id,
  keyword: step.keyword,
  expression: step.expression,
  node: step.node,
  ...(step.pack !== undefined ? { pack: step.pack } : {}),
  ...(step.source.file !== undefined ? { file: step.source.file } : {}),
  ...(step.source.line !== undefined ? { line: step.source.line } : {}),
});

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const byDefinition = (a: DefinitionRef, b: DefinitionRef): number =>
  compare(a.node, b.node) || compare(a.file ?? "", b.file ?? "") || (a.line ?? 0) - (b.line ?? 0) || compare(a.id, b.id);

/**
 * The report for a resolved project and its plan. It reads data only, and the same project prints
 * the same bytes: findings are sorted by file and line, definitions by node and file, and no
 * absolute path appears.
 */
export const buildStepsReport = (model: ProjectModel, plan: ProjectPlan, unchecked: readonly Unchecked[] = []): StepsReport => {
  const finding = (diagnostic: ProjectDiagnostic): StepFinding => ({
    code: diagnostic.code,
    feature: diagnostic.uri ?? "",
    line: diagnostic.line ?? 0,
    step: diagnostic.step ?? "",
    node: diagnostic.node ?? "root",
    ...(diagnostic.code === "AM2101"
      ? {}
      : {
          candidates: (diagnostic.candidates ?? [])
            .map((id) => model.steps[id])
            .filter((step): step is StepDef => step !== undefined)
            .map(definitionRef),
        }),
  });

  const of = (...codes: string[]): StepFinding[] =>
    plan.diagnostics.filter((entry) => codes.includes(entry.code) && entry.uri !== undefined).map(finding);

  const undefinedSteps = of("AM2101");
  const ambiguous = of("AM2102");
  const outOfScope = of("AM2103", "AM2104");
  const stepData: StepDataFinding[] = plan.diagnostics
    .filter((entry) => STEP_DATA_CODES.includes(entry.code) && entry.uri !== undefined)
    .map((entry) => ({ ...finding(entry), message: entry.message }));
  const unused = plan.unused
    .map((id) => model.steps[id])
    .filter((step): step is StepDef => step !== undefined)
    .map(definitionRef)
    .sort(byDefinition);

  const warnings: ReportWarning[] = [...model.diagnostics, ...plan.diagnostics]
    .filter((entry) => entry.severity === "warning")
    .map((entry) => ({
      code: entry.code,
      message: entry.message,
      ...(entry.file !== undefined || entry.uri !== undefined ? { file: (entry.file ?? entry.uri) as string } : {}),
      ...(entry.line !== undefined ? { line: entry.line } : {}),
      ...(entry.node !== undefined ? { node: entry.node } : {}),
      ...(entry.detail !== undefined ? { detail: entry.detail } : {}),
      ...(entry.entry !== undefined ? { entry: entry.entry } : {}),
    }));

  const titles: Record<string, string> = Object.assign(
    Object.create(null) as Record<string, string>,
    Object.fromEntries(model.nodes.flatMap((node) => (node.title !== undefined ? [[node.id, node.title] as const] : [])))
  );
  // The counts of findings are the number of diagnostics of each kind, so a count never disagrees with its list.
  const diagnostics = stepDiagnostics({ undefined: undefinedSteps, ambiguous, outOfScope, stepData, warnings });
  return {
    profile: model.profile?.name ?? "default",
    tags: model.selection.tags ?? null,
    selection: {
      groups: model.selection.groups,
      modules: model.selection.modules,
      paths: model.selection.paths,
    },
    wholeProject: plan.wholeProject,
    counts: {
      ...stepCounts(plan, diagnostics),
      definitions: Object.keys(model.steps).length,
      unused: unused.length,
      warnings: warnings.length,
    },
    undefined: undefinedSteps,
    ambiguous,
    outOfScope,
    stepData,
    unused,
    warnings,
    limits: plan.limits,
    unchecked,
    ...(Object.keys(titles).length > 0 ? { titles } : {}),
  };
};

/**
 * The exit code for a report, by the rule `autometa verify` uses: an error finding is exit 4, and so is a
 * warning under `--strict`. An undefined, ambiguous or out-of-scope step and a table or doc string that does not
 * fit are errors; the loading-contract findings (AM1101 to AM1105) and the model's warnings are warnings; an
 * unused definition is information (AM2109) and never fails.
 */
export const exitCodeFor = (report: StepsReport, strict: boolean): number => {
  const { undefined: missing, ambiguous, outOfScope, stepData, warnings } = report.counts;
  const errors = missing + ambiguous + outOfScope + stepData;
  return errors > 0 || (strict && warnings > 0) ? STRICT_EXIT_CODE : 0;
};

/** The `autometa.steps/v1` document: the head, then what only `steps` knows. */
export interface StepsDocument extends CommandDocumentHead {
  /** False when `-g`, `-m`, `-t` or a path narrowed the project: the counts then cover the selection, and `unused` the selected nodes. */
  readonly wholeProject: boolean;
  readonly counts: StepsCounts;
  readonly unused: readonly DefinitionRef[];
  /** What the plan could not know, in sentences. */
  readonly limits: readonly string[];
  /** Files that did not finish loading, with the undefined-step findings left out because of them. */
  readonly unchecked: readonly Unchecked[];
}

/**
 * The JSON document of a report. Every finding is a diagnostic; `ok` and `exitCode` follow `exitCodeFor`, so a
 * document that says `ok: true` has no error in it.
 */
export const stepsDocument = (report: StepsReport, options: { readonly strict: boolean; readonly version: string }): StepsDocument => ({
  ...documentHead({
    schema: STEPS_SCHEMA,
    version: options.version,
    exitCode: exitCodeFor(report, options.strict),
    profile: report.profile,
    tags: report.tags,
    selection: report.selection,
    diagnostics: numberDiagnostics(stepDiagnostics(report)),
  }),
  wholeProject: report.wholeProject,
  counts: report.counts,
  unused: report.unused,
  limits: report.limits,
  unchecked: report.unchecked,
});

const expressionText = (expression: ExpressionSpec): string =>
  expression.kind === "regexp" ? `/${expression.source}/${expression.flags}` : `"${expression.source}"`;

/** A node as the text names it: its title with the id in brackets when it has one, else the id. */
const nodeName = (titles: StepsReport["titles"], node: string): string => {
  // Own keys only: a node may be named like an Object property (`constructor`, `toString`).
  const title = titles !== undefined && Object.prototype.hasOwnProperty.call(titles, node) ? titles[node] : undefined;
  return typeof title === "string" ? `${title} (${node})` : node;
};

const definitionText = (definition: DefinitionRef, titles: StepsReport["titles"]): string => {
  const where = definition.file ? `  ${definition.file}${definition.line !== undefined ? `:${definition.line}` : ""}` : "";
  return `${definition.keyword} ${expressionText(definition.expression)}  [${nodeName(titles, definition.node)}${definition.pack !== undefined ? `, pack ${definition.pack}` : ""}]${where}`;
};

const groupByFeature = (findings: readonly StepFinding[]): [string, StepFinding[]][] => {
  const grouped = new Map<string, StepFinding[]>();
  for (const entry of findings) {
    grouped.set(entry.feature, [...(grouped.get(entry.feature) ?? []), entry]);
  }
  return Array.from(grouped);
};

/**
 * The lines for undefined, ambiguous and out-of-scope steps, each kind only when there is one, each
 * preceded by a blank line. `autometa steps` and the preflight in `autometa run` both print these, so a
 * finding reads the same wherever it is first seen.
 */
export const formatStepFindings = (report: StepsReport): string[] => {
  const lines: string[] = [];
  const section = (title: string, findings: readonly StepFinding[], detail: (entry: StepFinding) => string[]): void => {
    if (findings.length === 0) {
      return;
    }
    lines.push("", `${title} (${findings.length})`);
    for (const [feature, entries] of groupByFeature(findings)) {
      lines.push(`  ${feature}`);
      for (const entry of entries) {
        lines.push(`    line ${entry.line}  ${entry.step}`, ...detail(entry).map((text) => `      ${text}`));
      }
    }
  };
  const runsOn = (entry: StepFinding): string =>
    `runs on ${entry.node === "root" ? "the root" : `"${nodeName(report.titles, entry.node)}"`}`;
  const candidates = (entry: StepFinding): string[] =>
    (entry.candidates ?? []).map((definition) => `- ${definitionText(definition, report.titles)}`);

  section("Undefined steps", report.undefined, (entry) => [`${entry.code}: no definition matches; ${runsOn(entry)}`]);
  section("Ambiguous steps", report.ambiguous, (entry) => [`${entry.code}: matches ${plural(entry.candidates?.length ?? 0, "definition")} on one node; a run takes the first`, ...candidates(entry)]);
  section("Steps defined out of scope", report.outOfScope, (entry) => [
    `${entry.code}: ${runsOn(entry)}, which does not see:`,
    ...candidates(entry),
  ]);
  // The message names the feature step and the definition; the section already names the feature and the line.
  if (report.stepData.length > 0) {
    lines.push("", `Steps whose table or doc string does not fit their definition (${report.stepData.length})`);
    for (const [feature, entries] of groupByFeature(report.stepData)) {
      lines.push(`  ${feature}`);
      for (const entry of entries as StepDataFinding[]) {
        lines.push(`    line ${entry.line}  ${entry.step}`, `      ${entry.code}: ${entry.message.split("\n").join("\n        ")}`);
      }
    }
  }
  return lines;
};

/**
 * The plain-text report. When nothing is wrong it is a few lines; each kind of finding appears only
 * when there is one.
 */
export const formatStepsText = (report: StepsReport): string => {
  const { counts } = report;
  const lines: string[] = [];
  lines.push(`Profile: ${report.profile}${report.tags !== null ? `, tags: ${report.tags}` : ""}`);
  lines.push(
    `Checked ${plural(counts.steps, "step")} in ${plural(counts.scenarios, "scenario")} against ${plural(counts.definitions, "step definition")}.`
  );
  lines.push(...formatStepFindings(report));

  if (report.unused.length > 0) {
    lines.push("", `Unused definitions (${report.unused.length})`);
    for (const definition of report.unused) {
      lines.push(`  ${definitionText(definition, report.titles)}`);
    }
  }
  if (report.warnings.length > 0) {
    // The loading-contract findings (AM1101 to AM1105) read as in the run's preflight: one block per code.
    const introspection = report.warnings.filter((warning) => INTROSPECTION.has(warning.code));
    lines.push("", `Warnings (${report.warnings.length})`);
    lines.push(...introspectionBlocks(introspection).map((line) => `  ${line}`));
    for (const warning of report.warnings.filter((entry) => !INTROSPECTION.has(entry.code))) {
      // Where the finding is: a definition's file and line, or a feature.
      const at = warning.file !== undefined ? `  (${warning.file}${warning.line !== undefined ? `:${warning.line}` : ""})` : "";
      lines.push(`  ${warning.code}: ${warning.message.split("\n").join("\n    ")}${at}`);
    }
  }
  if (report.unchecked.length > 0) {
    lines.push("", "Not checked", ...uncheckedLines(report.unchecked));
  }
  if (report.limits.length > 0) {
    lines.push("", "Limits");
    for (const limit of report.limits) {
      lines.push(`  ${limit}`);
    }
  }

  const found = counts.undefined + counts.ambiguous + counts.outOfScope + counts.stepData;
  if (found === 0 && counts.unused === 0 && counts.warnings === 0) {
    lines.push("No undefined, ambiguous or out-of-scope steps, and no unused definitions.");
  } else if (found === 0) {
    lines.push("", "No undefined, ambiguous or out-of-scope steps.");
  }
  return `${lines.join("\n")}\n`;
};
