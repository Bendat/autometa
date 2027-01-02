import {
  AM3604,
  formatDiagnostic,
  loadProject,
  planProject,
  resolveLoadedProject,
  type ProjectDiagnostic,
  type SelectionInput,
} from "@autometa/project";

import { dropUnverifiable } from "../preflight";
import { isIntegrityError } from "../preflight/policy";
import { firstLine, fromProjectDiagnostic, thrownDiagnostics } from "../report/diagnostics";
import { stoppedRoot } from "../report/document";
import { loadFailure } from "../runtime/step-load-error";
import { serialFindings } from "../runtime/workers/serial";
import { stepErrors, warningDiagnostic } from "../steps/diagnostics";
import { introspectionBlocks, isLoadFinding, uncheckedLines } from "../steps/introspection-text";
import { buildStepsReport, formatStepFindings, plural, type ReportWarning } from "../steps/report";
import { missingFeaturePaths, selectionPaths } from "../utils/project-manifest";
import { effectiveTags } from "../utils/tag-filter";

import { AM2110, checkArguments } from "./bind";
import { affectedWithGraph, changedSummary, gitChanges } from "./changed";
import type { RawDiagnostic, StageName, StageOutcome, StageResult, VerifyState } from "./types";
import { lowerDecoratedSource } from "../loaders/decorated-source";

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

/** The parser's message without the `(line:column): ` it starts with: the finding carries the location itself. */
const withoutLocation = (message: string): string => {
  const close = message.startsWith("(") ? message.indexOf("): ") : -1;
  const inside = close > 1 ? message.slice(1, close) : "";
  return inside.length > 0 && /^[\d:,\s]+$/u.test(inside) ? message.slice(close + 3) : message;
};

/** Text for findings the introspection blocks do not cover: one `CODE severity: message` line each. */
export const projectLines = (diagnostics: readonly ProjectDiagnostic[]): string[] => {
  const introspection = diagnostics.filter((diagnostic) => isLoadFinding(diagnostic));
  const others = diagnostics.filter((diagnostic) => !isLoadFinding(diagnostic));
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

const failed = (diagnostics: readonly ProjectDiagnostic[], root: string | undefined): StageResult => ({
  diagnostics: diagnostics.filter((entry) => entry.severity !== "info").map((entry) => fromProjectDiagnostic(entry, root)),
  lines: projectLines(diagnostics.filter((entry) => entry.severity !== "info")),
});

/** Selection and model errors make the plan meaningless; a file that failed to load or parse only makes it partial. */
const makesPlanMeaningless = (diagnostic: ProjectDiagnostic): boolean =>
  diagnostic.severity === "error" && !isLoadFinding(diagnostic) && (diagnostic.code as string) !== AM2111;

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
    // AM1207: a feature path typed on the command line that does not exist is a finding of this stage, checked
    // before the config loads (as `run` and `steps` check it). The stage stops here, so the later stages are blocked.
    const missing = missingFeaturePaths(input.cwd, input.paths ?? []);
    if (missing.length > 0) {
      state.unusable = true;
      return { ran: failed(missing, input.cwd) };
    }
    try {
      state.loaded = await loadProject({
        cwd: input.cwd,
        ...(nonEmpty(input.configPath) ? { config: input.configPath } : {}),
        ...(nonEmpty(input.environment) ? { profile: input.environment } : {}),
        env: input.env,
        definitions: true,
        // Step files are compiled for the run by esbuild; the ones with decorators are read the same way here.
        transformSource: lowerDecoratedSource,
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
        return { ran: failed(stop.diagnostics, state.loaded?.root ?? stoppedRoot(input.cwd, input.configPath, input.env)) };
      }
      if (state.loaded === undefined) {
        // The loader failed on something it does not code (a step file it could not run at all): AM1109, or the diagnostic's own code when it threw one, as `steps` reports it.
        state.unusable = true;
        return { ran: failed(thrownDiagnostics(loadFailure(error))?.diagnostics ?? [], input.cwd) };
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
      const affected = await affectedWithGraph(state.changes, model, whole.plan, loaded);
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

    // An entry of `test.serial` that matches no feature file (AM1027): about the whole project, whatever was verified.
    const serial = serialFindings(model, loaded.root);
    const warnings = [...plan.diagnostics, ...serial]
      .filter((entry) => entry.severity === "warning")
      .map(
        (entry): ReportWarning => ({
          code: entry.code,
          message: entry.message,
          ...(entry.file !== undefined || entry.uri !== undefined ? { file: (entry.file ?? entry.uri) as string } : {}),
          ...(entry.line !== undefined ? { line: entry.line } : {}),
          ...(entry.node !== undefined ? { node: entry.node } : {}),
          ...(entry.entry !== undefined ? { entry: entry.entry } : {}),
        })
      );
    // A quarantine entry that holds nothing (AM7002, AM7004), a duplicated `@id:` (AM2115) or a perf weight the load cannot
    // use (AM3604) is an error of the plan that
    // is not a step: it fails the stage.
    const integrityErrors = plan.diagnostics.filter((entry) => entry.severity === "error" && isIntegrityError(entry));
    const lines = [...formatStepFindings(report)];
    const list = (title: string, entries: typeof integrityErrors): void => {
      if (entries.length === 0) {
        return;
      }
      lines.push("", `${title} (${entries.length})`);
      for (const entry of entries) {
        lines.push(`  ${entry.code}: ${entry.message.split("\n").join("\n    ")}${entry.file !== undefined ? `  (${entry.file})` : ""}`);
      }
    };
    list("Duplicated ids", integrityErrors.filter((entry) => entry.code === "AM2115"));
    list("Performance tags the load cannot use", integrityErrors.filter((entry) => entry.code === AM3604));
    list("Quarantine entries that hold nothing", integrityErrors.filter((entry) => entry.code !== "AM2115" && entry.code !== AM3604));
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
          ...stepErrors(report),
          ...integrityErrors.map((entry) => fromProjectDiagnostic(entry, loaded.root)),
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
 * here, so they are not checked yet; a conversion that reads the scenario's world is left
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
      const [verb, checked] = result.needsWorld === 1 ? ["converts", "it is"] : ["convert", "they are"];
      notes.push(`${plural(result.needsWorld, "step")} ${verb} arguments with the scenario's world; ${checked} checked when the scenario runs.`);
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
