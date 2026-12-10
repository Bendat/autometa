import { relative } from "node:path";

import {
  INTROSPECTION_CODES,
  ProjectError,
  formatDiagnostic,
  loadProject,
  planProject,
  resolveLoadedProject,
  type ProjectDiagnostic,
  type SelectionInput,
} from "@autometa/project";
import { toPosix } from "@autometa/project/pure";

import { dropUnverifiable } from "../preflight";
import { StepLoadError } from "../runtime/step-load-error";
import { introspectionBlocks, uncheckedLines } from "../steps/introspection-text";
import { buildStepsReport, formatStepFindings, plural, type ReportWarning, type StepDataFinding, type StepFinding } from "../steps/report";
import { selectionPaths } from "../utils/project-manifest";
import { effectiveTags } from "../utils/tag-filter";

import { AM2110, checkArguments } from "./bind";
import { affectedFeatures, changedSummary, gitChanges } from "./changed";
import type { RawDiagnostic, StageName, StageOutcome, StageResult, VerifyState } from "./types";

/** The code for a feature file that does not parse. See the error-code registry. */
export const AM2111 = "AM2111";

/** What the stages are given: the command's options and the clock they read the environment from. */
export interface StageInput {
  readonly cwd: string;
  readonly configPath?: string | undefined;
  readonly environment?: string | undefined;
  readonly groups?: readonly string[] | undefined;
  readonly modules?: readonly string[] | undefined;
  readonly tags?: string | undefined;
  readonly paths?: readonly string[] | undefined;
  readonly strict?: boolean | undefined;
  /** `--changed` or `--since`: verify only the features the changed files reach. */
  readonly changed?: boolean | undefined;
  /** `--since <ref>`; `HEAD` when `changed` is set without it. */
  readonly since?: string | undefined;
  readonly env: NodeJS.ProcessEnv;
}

/** One stage. `run` returns the stage that blocked it when what it needs was not produced. */
export interface StageDef {
  readonly name: StageName;
  readonly run: (state: VerifyState, input: StageInput) => Promise<StageOutcome>;
}

const nonEmpty = (value: string | undefined): value is string => typeof value === "string" && value.trim().length > 0;

const INTROSPECTION: ReadonlySet<string> = new Set(INTROSPECTION_CODES);

/** The parser's message without the `(line:column): ` it starts with: the finding carries the location itself. */
const withoutLocation = (message: string): string => {
  const close = message.startsWith("(") ? message.indexOf("): ") : -1;
  const inside = close > 1 ? message.slice(1, close) : "";
  return inside.length > 0 && /^[\d:,\s]+$/u.test(inside) ? message.slice(close + 3) : message;
};

const firstLine = (text: string): { readonly line: string; readonly rest: string } => {
  const [line = "", ...rest] = text.split("\n");
  return { line: line.trim(), rest: rest.join("\n").trim() };
};

/** A path for a person: relative to the project root, forward slashes. An absolute path outside the root is kept. */
const projectPath = (root: string | undefined, file: string): string => {
  if (root === undefined) {
    return toPosix(file);
  }
  const path = relative(root, file);
  return path.length > 0 && !path.startsWith("..") ? toPosix(path) : toPosix(file);
};

/** Text without the project's absolute folder, so a report names the same files on every machine (best effort: stack frames included). */
const scrub = (text: string, root: string | undefined): string => {
  if (root === undefined) {
    return text;
  }
  let result = text;
  for (const form of new Set([root, toPosix(root)])) {
    result = result.split(`${form}/`).join("").split(`${form}\\`).join("");
  }
  return result;
};

const fromProjectDiagnostic = (diagnostic: ProjectDiagnostic, root: string | undefined): RawDiagnostic => {
  const { line, rest } = firstLine(scrub(diagnostic.message, root));
  const file = diagnostic.file ?? diagnostic.uri ?? (diagnostic.configPath !== undefined ? projectPath(root, diagnostic.configPath) : undefined);
  const detail = diagnostic.detail !== undefined ? scrub(diagnostic.detail, root) : rest.length > 0 ? rest : undefined;
  return {
    code: diagnostic.code,
    severity: diagnostic.severity === "error" ? "error" : "warning",
    message: line,
    ...(file !== undefined ? { location: { file, ...(diagnostic.line !== undefined ? { line: diagnostic.line } : {}) } } : {}),
    ...(diagnostic.node !== undefined ? { scope: diagnostic.node } : {}),
    ...(detail !== undefined || diagnostic.key !== undefined || diagnostic.suggestion !== undefined
      ? {
          details: {
            ...(detail !== undefined ? { detail } : {}),
            ...(diagnostic.key !== undefined ? { key: diagnostic.key } : {}),
            ...(diagnostic.suggestion !== undefined ? { suggestion: diagnostic.suggestion } : {}),
          },
        }
      : {}),
  };
};

/** Text for findings the introspection blocks do not cover: one `CODE severity: message` line each. */
const projectLines = (diagnostics: readonly ProjectDiagnostic[]): string[] => {
  const introspection = diagnostics.filter((diagnostic) => INTROSPECTION.has(diagnostic.code));
  const others = diagnostics.filter((diagnostic) => !INTROSPECTION.has(diagnostic.code));
  const lines: string[] = [];
  if (introspection.length > 0) {
    lines.push("", ...introspectionBlocks(introspection));
  }
  if (others.length > 0) {
    lines.push("", `Project findings (${others.length})`);
    for (const diagnostic of others) {
      lines.push(`  ${formatDiagnostic(diagnostic).split("\n").join("\n    ")}`);
    }
  }
  return lines;
};

/** The findings a thrown error stands for, when it is one a command reports (a project, config, selection or load error). */
const thrownDiagnostics = (error: unknown): { readonly diagnostics: ProjectDiagnostic[] } | undefined => {
  if (ProjectError.isProjectError(error)) {
    return { diagnostics: [...error.diagnostics] };
  }
  const code = (error as { code?: unknown } | null | undefined)?.code;
  const exitCode = (error as { exitCode?: unknown } | null | undefined)?.exitCode;
  if (error instanceof Error && typeof code === "string" && typeof exitCode === "number") {
    // `AM1206 error: ...` and `AM1005 ...` prefixes are the CLI's own; the code is carried separately.
    const prefixes = [`${code} error: `, `${code} `];
    const prefix = prefixes.find((candidate) => error.message.startsWith(candidate));
    const message = prefix === undefined ? error.message : error.message.slice(prefix.length);
    return { diagnostics: [{ code: code as ProjectDiagnostic["code"], severity: "error", message }] };
  }
  return undefined;
};

const failed = (diagnostics: readonly ProjectDiagnostic[], root: string | undefined): StageResult => ({
  diagnostics: diagnostics.filter((entry) => entry.severity !== "info").map((entry) => fromProjectDiagnostic(entry, root)),
  lines: projectLines(diagnostics.filter((entry) => entry.severity !== "info")),
});

/** Selection and model errors make the plan meaningless; a file that failed to load or parse only makes it partial. */
const makesPlanMeaningless = (diagnostic: ProjectDiagnostic): boolean =>
  diagnostic.severity === "error" && !INTROSPECTION.has(diagnostic.code) && (diagnostic.code as string) !== AM2111;

const selectionOf = async (state: VerifyState, input: StageInput): Promise<SelectionInput> => {
  const loaded = state.loaded;
  if (!loaded) {
    return {};
  }
  const { tags } = effectiveTags(loaded, input.tags, input.env);
  if (tags !== undefined) {
    state.tags = tags;
  }
  return {
    ...(input.groups && input.groups.length > 0 ? { groups: input.groups } : {}),
    ...(input.modules && input.modules.length > 0 ? { modules: input.modules } : {}),
    ...(tags !== undefined ? { tags } : {}),
    paths: await selectionPaths({ cwd: input.cwd, projectRoot: loaded.root, patterns: input.paths }),
  };
};

/**
 * `parse`: the project loads. The config is found and checked (unknown keys, the profile), the event,
 * support and step files are imported in introspection mode with the detectors as warnings (as `steps`
 * does), every feature file is parsed, and the selection (`-g`, `-m`, `-t`, paths) is valid. With
 * `--changed`, git is asked what changed. Nothing here matches a step to a definition.
 */
const parse: StageDef = {
  name: "parse",
  async run(state, input) {
    try {
      state.loaded = await loadProject({
        cwd: input.cwd,
        ...(nonEmpty(input.configPath) ? { config: input.configPath } : {}),
        ...(nonEmpty(input.environment) ? { profile: input.environment } : {}),
        env: input.env,
        definitions: true,
        // Importing a step file must not touch a service; what a file did that it should not have is a
        // warning here, as in `steps` and the run's preflight, until 1.0 (Q-53).
        mode: "introspect",
        detectors: "warn",
        writable: [],
        // Hash the files so `rev` changes when a step body or a feature does.
        fingerprints: true,
        parseErrors: "collect",
        strict: input.strict === true,
      });
      const profile = state.loaded.input.profile?.name;
      if (profile !== undefined) {
        state.profile = profile;
      }
      const selection = await selectionOf(state, input);
      state.selection = selection;
      state.model = resolveLoadedProject(state.loaded, selection);
      if (input.changed) {
        state.changes = await gitChanges(state.loaded.root, input.since, input.env);
      }
    } catch (error) {
      const stop = thrownDiagnostics(error);
      if (stop) {
        state.unusable = true;
        return { ran: failed(stop.diagnostics, state.loaded?.root ?? input.cwd) };
      }
      if (state.loaded === undefined) {
        // The loader failed on something it does not code (a step file it could not run at all): AM1109, as `steps` reports it.
        state.unusable = true;
        return { ran: failed(thrownDiagnostics(new StepLoadError(error))?.diagnostics ?? [], input.cwd) };
      }
      throw error;
    }

    const { loaded, model } = state;
    const diagnostics = [...model.diagnostics];
    const unparsed = loaded.unparsed ?? [];
    const raw: RawDiagnostic[] = [
      ...failed(diagnostics, loaded.root).diagnostics,
      ...unparsed.flatMap((feature) =>
        feature.errors.map(
          (error): RawDiagnostic => ({
            code: AM2111,
            severity: "error",
            message: `The feature file does not parse: ${firstLine(withoutLocation(error.message)).line}`,
            location: {
              file: feature.uri,
              ...(error.line !== undefined ? { line: error.line } : {}),
              ...(error.column !== undefined ? { column: error.column } : {}),
            },
          })
        )
      ),
    ];
    const lines = [...projectLines(diagnostics.filter((entry) => entry.severity !== "info"))];
    if (unparsed.length > 0) {
      lines.push("", `Features that do not parse (${unparsed.length})`);
      for (const feature of unparsed) {
        lines.push(`  ${feature.uri}`);
        for (const error of feature.errors) {
          lines.push(`    ${error.line !== undefined ? `line ${error.line}  ` : ""}${firstLine(withoutLocation(error.message)).line}`);
        }
      }
    }
    if (diagnostics.some(makesPlanMeaningless)) {
      state.unusable = true;
    }
    return { ran: { diagnostics: raw, lines } };
  },
};

const stepFinding = (finding: StepFinding): RawDiagnostic => {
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
const stepDataDiagnostic = (finding: StepDataFinding): RawDiagnostic => {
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

const warningDiagnostic = (warning: ReportWarning): RawDiagnostic => {
  const { line, rest } = firstLine(warning.message);
  return {
    code: warning.code,
    severity: "warning",
    message: line,
    ...(warning.file !== undefined ? { location: { file: warning.file, ...(warning.line !== undefined ? { line: warning.line } : {}) } } : {}),
    ...(warning.node !== undefined ? { scope: warning.node } : {}),
    ...(rest.length > 0 ? { details: { detail: rest } } : {}),
  };
};

/**
 * `resolve`: every step of the verified scenarios binds to exactly one definition its feature's node can
 * see: undefined (AM2101), ambiguous (AM2102) and out-of-scope (AM2103, AM2104) steps are errors; a step
 * file on another group's environment (AM2105), an expression that does not compile (AM2106) and a
 * definition written twice (AM2107) are warnings. It is `planProject`, as `steps` runs it. With
 * `--changed` the verified scenarios are those of the features the changed files reach.
 */
const resolve: StageDef = {
  name: "resolve",
  async run(state) {
    const { loaded, model } = state;
    if (!loaded || !model || state.unusable) {
      return { blocked: "parse" };
    }
    const planOf = (target: typeof model) => dropUnverifiable(planProject(target, { live: loaded.live }), target, loaded);

    let verified = model;
    const notes: string[] = [];
    if (state.changes) {
      const whole = planOf(model);
      const affected = affectedFeatures(state.changes, model, whole.plan, loaded);
      state.changed = changedSummary(state.changes, affected);
      notes.push(...affected.notes);
      if (affected.features.length === 0) {
        state.empty = true;
        return {
          ran: {
            diagnostics: [],
            lines: [],
            notes: [...notes, `None of the ${plural(state.changes.changed.length, "changed file")} reaches a feature, so there is nothing to resolve.`],
          },
        };
      }
      verified = resolveLoadedProject(loaded, { ...(state.selection ?? {}), paths: affected.features });
    }

    const { plan, unchecked } = planOf(verified);
    const report = buildStepsReport(verified, plan, unchecked);
    state.verifiedModel = verified;
    state.plan = plan;
    state.stepsReport = report;

    const warnings = plan.diagnostics
      .filter((entry) => entry.severity === "warning")
      .map(
        (entry): ReportWarning => ({
          code: entry.code,
          message: entry.message,
          ...(entry.file !== undefined || entry.uri !== undefined ? { file: (entry.file ?? entry.uri) as string } : {}),
          ...(entry.line !== undefined ? { line: entry.line } : {}),
          ...(entry.node !== undefined ? { node: entry.node } : {}),
        })
      );
    const lines = [...formatStepFindings(report)];
    if (warnings.length > 0) {
      lines.push("", `Warnings (${warnings.length})`);
      for (const warning of warnings) {
        const at = warning.file !== undefined ? `  (${warning.file}${warning.line !== undefined ? `:${warning.line}` : ""})` : "";
        lines.push(`  ${warning.code}: ${warning.message.split("\n").join("\n    ")}${at}`);
      }
    }
    if (unchecked.length > 0) {
      lines.push("", "Not checked", ...uncheckedLines(unchecked));
      notes.push(...unchecked.map((entry) => `${entry.file} did not finish loading; ${plural(entry.skipped, "undefined step")} under the nodes it feeds ${entry.skipped === 1 ? "was" : "were"} not reported.`));
    }
    notes.push(...report.limits);
    return {
      ran: {
        diagnostics: [
          ...[...report.undefined, ...report.ambiguous, ...report.outOfScope].map(stepFinding),
          ...report.stepData.map(stepDataDiagnostic),
          ...warnings.map(warningDiagnostic),
        ],
        lines,
        notes,
      },
    };
  },
};

/**
 * `bind`: what the runner does with each bound step before it calls the handler. The live table is the
 * one the project loaded; every bound step's parameter types convert the arguments the feature gives
 * (every example row of an outline) with the registry the step's own runner uses, and a transform that
 * throws is AM2110. No handler, hook or fixture factory is called. Hooks and fixtures are not modelled
 * by the RC builder, so they are not checked yet; a conversion that reads the scenario's world is left
 * for the run and counted in the stage's notes.
 */
const bindStage: StageDef = {
  name: "bind",
  async run(state) {
    if (state.unusable) {
      return { blocked: "parse" };
    }
    if (state.empty) {
      return { ran: { diagnostics: [], lines: [], notes: [] } };
    }
    const { loaded, verifiedModel, plan } = state;
    if (!loaded || !verifiedModel || !plan) {
      return { blocked: "resolve" };
    }
    const result = await checkArguments(verifiedModel, plan, loaded);
    const lines: string[] = [];
    if (result.failures.length > 0) {
      lines.push("", `Step arguments that do not convert (${result.failures.length})`);
      let current = "";
      for (const failure of result.failures) {
        if (failure.feature !== current) {
          lines.push(`  ${failure.feature}`);
          current = failure.feature;
        }
        const defined =
          failure.definition?.file !== undefined
            ? `defined at ${failure.definition.file}${failure.definition.line !== undefined ? `:${failure.definition.line}` : ""}`
            : undefined;
        lines.push(`    line ${failure.line}  ${failure.step}`, `      ${AM2110}: ${failure.reason}`, ...(defined ? [`      ${defined}`] : []));
      }
    }
    const notes: string[] = [];
    if (result.needsWorld > 0) {
      notes.push(`${plural(result.needsWorld, "step")} convert arguments with the scenario's world; they are checked when the scenario runs.`);
    }
    if (result.unreachable > 0) {
      notes.push(`${plural(result.unreachable, "step")} could not be checked: no parameter registry was reachable for them.`);
    }
    return {
      ran: {
        diagnostics: result.failures.map(
          (failure): RawDiagnostic => ({
            code: AM2110,
            severity: "error",
            message: `A parameter type could not convert the arguments of "${failure.step}": ${failure.reason}`,
            location: { file: failure.feature, line: failure.line },
            scope: failure.node,
            details: {
              step: failure.step,
              reason: failure.reason,
              ...(failure.definition?.file !== undefined ? { definition: failure.definition } : {}),
            },
          })
        ),
        lines,
        notes,
      },
    };
  },
};

/** The stages in the order they run. */
export const STAGES: readonly StageDef[] = [parse, resolve, bindStage];
