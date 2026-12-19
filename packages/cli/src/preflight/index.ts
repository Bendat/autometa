import type { Config } from "@autometa/config";
import { DiagnosticError } from "@autometa/errors";
import {
  AM1004,
  AM1109,
  AM2101,
  ProjectError,
  loadProject,
  nodeForFile,
  nodeIdOf,
  planProject,
  resolveLoadedProject,
  type LoadedProject,
  type ProjectDiagnostic,
  type ProjectModel,
  type ProjectPlan,
  type SelectionInput,
} from "@autometa/project";

import { serialFindings } from "../runtime/workers/serial";
import { selectionPaths } from "../utils/project-manifest";
import { buildStepsReport, type StepsReport } from "../steps/report";

import { envDiagnostics } from "./env";
import { formatClean, formatPreflight, hasFindings, type Unchecked } from "./format";
import { decidePreflight, isStepDiagnostic, type PreflightDecision } from "./policy";
import { lowerDecoratedSource } from "../loaders/decorated-source";

export { PREFLIGHT_ENV_VAR, STRICT_EXIT_CODE, decidePreflight, preflightEnabled, type PreflightDecision } from "./policy";
export { formatPreflight, formatClean, hasFindings } from "./format";

/** The diagnostic code for a preflight that could not run to the end. See the error-code registry. */
export const AM1014 = "AM1014";

export interface PreflightOptions {
  /** The working folder: what command-line patterns are relative to. */
  readonly cwd: string;
  /** The config file's folder. */
  readonly projectRoot: string;
  /** The config instance the CLI already loaded, so the config file is not run a second time. */
  readonly config: Config;
  /** Absolute path of the config file. */
  readonly configPath: string;
  /** `-e`. */
  readonly environment?: string | undefined;
  /** `--tags`, as given: it overrides the environment and the config when the config is resolved. */
  readonly tags?: string | undefined;
  /** `--no-exclude`: the config the preflight loads leaves `test.exclude` out. */
  readonly noExclude?: boolean | undefined;
  /** The tag expression the run resolved (flag, environment, then config); what narrows the scenarios. */
  readonly effectiveTags?: string | undefined;
  readonly groups?: readonly string[] | undefined;
  readonly modules?: readonly string[] | undefined;
  /** Feature files, folders or globs typed on the command line, relative to `cwd`. */
  readonly patterns?: readonly string[] | undefined;
  /** `--strict`: a warning or a step finding stops the run with exit code 4. */
  readonly strict?: boolean | undefined;
  /** The cache folder: a file may write there while it loads. */
  readonly cacheDir?: string | undefined;
  readonly env?: NodeJS.ProcessEnv | undefined;
  /** Where findings go. Defaults to `console.warn` (standard error). */
  readonly print?: ((text: string) => void) | undefined;
  /** Print the one-line summary for a clean project, and the time the preflight took. */
  readonly verbose?: boolean | undefined;
}

export interface PreflightResult {
  /** `clean`: nothing to report. `findings`: printed, and the run continues. `incomplete`: the preflight could not finish (AM1014); the run continues. */
  readonly status: "clean" | "findings" | "incomplete";
  readonly report?: StepsReport;
  /**
   * The model the preflight resolved, with every step and hook definition the files registered: what
   * `autometa run` writes as the run's manifest, so the files are never imported a second time (D-53).
   * Absent when the preflight could not finish, and when a file was half-loaded (it threw, or a detector
   * stopped it), because the model's definitions would then be incomplete and a worker would find the
   * manifest stale. It carries the plan's recorded bindings (`model.bindings`), so each worker runs the
   * definition the plan bound a step to and matches nothing itself.
   */
  readonly model?: ProjectModel;
  /**
   * What the plan was made from, for a caller that places files with it (watch mode, D-153): the loaded project, the model resolved from it and its plan.
   * Present when the preflight finished, even when the model above is absent because a file was half-loaded.
   */
  readonly context?: { readonly loaded: LoadedProject; readonly model: ProjectModel; readonly plan: ProjectPlan };
  readonly durationMs: number;
}

/**
 * Thrown when the preflight stops the run: a config, selection or load error (exit code 2, or 3 when a
 * file failed to load), or `--strict` refusing a warning or a step finding (exit code 4). The message is
 * the whole report, so the caller prints it and exits with `exitCode`; nothing has been started.
 */
export class PreflightError extends DiagnosticError {
  readonly exitCode: number;
  readonly diagnostics: readonly ProjectDiagnostic[];
  readonly decision: Extract<PreflightDecision, { stop: true }>;

  constructor(text: string, decision: Extract<PreflightDecision, { stop: true }>) {
    const [first] = decision.diagnostics;
    if (!first) {
      throw new TypeError("PreflightError needs at least one diagnostic");
    }
    // `code` and `detail` are the first finding's; the message is the whole report.
    super(first.code, first.message, { message: text.trimEnd(), exitCode: decision.exitCode, diagnostics: decision.diagnostics });
    this.name = "PreflightError";
    this.exitCode = decision.exitCode;
    this.diagnostics = decision.diagnostics;
    this.decision = decision;
  }
}

/**
 * Whether node `step` is visible from `feature`: the scope rules, on node ids (project-model 3.6).
 * Internal to the CLI (shared by the preflight and `verify`); the package entry point does not export it.
 */
export const feeds = (step: string, feature: string, model: ProjectModel): boolean =>
  model.scoping === "global" || step === "root" || step === feature || feature.startsWith(`${step}/`);

/**
 * A step under a node that a half-loaded file feeds may be defined in that file, so an undefined-step
 * finding there is not trustworthy. They are dropped, and counted per file for the report.
 */
export const dropUnverifiable = (
  plan: ProjectPlan,
  model: ProjectModel,
  loaded: LoadedProject
): { readonly plan: ProjectPlan; readonly unchecked: Unchecked[] } => {
  const index = loaded.live?.index;
  const incomplete = loaded.incomplete ?? [];
  if (!index || incomplete.length === 0) {
    return { plan, unchecked: [] };
  }
  const skipped = new Map<string, number>(incomplete.map((file) => [file, 0]));
  const nodeOfFeature = new Map(model.features.map((feature) => [feature.uri, feature.node]));
  const kept: ProjectDiagnostic[] = [];
  for (const diagnostic of plan.diagnostics) {
    const featureNode = diagnostic.uri !== undefined ? nodeOfFeature.get(diagnostic.uri) : undefined;
    const owner =
      diagnostic.code === AM2101 && featureNode !== undefined
        ? incomplete.find((file) => feeds(nodeIdOf(nodeForFile(index, file)), featureNode, model))
        : undefined;
    if (owner === undefined) {
      kept.push(diagnostic);
    } else {
      skipped.set(owner, (skipped.get(owner) ?? 0) + 1);
    }
  }
  return {
    plan: { ...plan, diagnostics: kept },
    unchecked: Array.from(skipped, ([file, count]) => ({ file, skipped: count })),
  };
};

/**
 * A file that threw (AM1109, or a diagnostic under its own code: a `loading` finding) which no selected feature can see does not affect this run: the standalone
 * runtime never imports it, and a native runner imports only what a feature's node can see. It is still
 * reported, as a warning, because `autometa steps` and the editor import every file.
 */
const NOT_SELECTED = "No selected feature can see this file, so the run does not import it.";

const softenUnreachable = (
  diagnostics: readonly ProjectDiagnostic[],
  model: ProjectModel,
  loaded: LoadedProject
): ProjectDiagnostic[] => {
  const index = loaded.live?.index;
  if (!index) {
    return [...diagnostics];
  }
  const selected = model.features.filter((feature) => feature.selected).map((feature) => feature.node);
  return diagnostics.map((diagnostic) => {
    if ((diagnostic.code !== AM1109 && diagnostic.loading !== true) || diagnostic.file === undefined) {
      return diagnostic;
    }
    const node = nodeIdOf(nodeForFile(index, diagnostic.file));
    return selected.some((feature) => feeds(node, feature, model))
      ? diagnostic
      : {
          ...diagnostic,
          severity: "warning" as const,
          message: `${diagnostic.message} ${NOT_SELECTED}`,
          detail: `${NOT_SELECTED}${diagnostic.detail ? `\n${diagnostic.detail}` : ""}`,
        };
  });
};

/**
 * The model, when every file loaded whole, so its definitions are complete enough to write as a manifest.
 * It carries the plan's recorded bindings (`planProject`), which a worker executes instead of matching
 * each step again.
 */
const completeModel = (
  model: ProjectModel,
  loaded: LoadedProject,
  plan: ProjectPlan
): { readonly model?: ProjectModel } =>
  (loaded.incomplete ?? []).length === 0 ? { model: plan.bindings ? { ...model, bindings: plan.bindings } : model } : {};

const incompleteWarning = (error: unknown): ProjectDiagnostic => ({
  code: AM1014 as ProjectDiagnostic["code"],
  severity: "warning",
  message: `The preflight could not check the project, so the run goes ahead without it: ${error instanceof Error ? error.message : String(error)}`,
});

/**
 * The preflight of `autometa run` (D-46): load the project with its step definitions, resolve the
 * selection and plan it, in this process, before any service starts or runner spawns, and print what the
 * plan found.
 *
 * - A config, selection or load error stops the run: this throws a {@link PreflightError} (exit code 2,
 *   or 3 for a file that failed to load; 3 outranks 2).
 * - A step diagnostic (undefined, ambiguous, out of scope) is printed and the run continues, and those
 *   scenarios fail as they do today. Under `--strict` it stops with exit code 4, as does any warning.
 * - Introspection findings follow Q-53's schedule: Autometa's own guard (AM1108) and a file that threw
 *   (AM1109, or a diagnostic it threw, under its own code) are errors; the detectors' findings (AM1101 to AM1105) are warnings until 1.0.
 * - A project that is fine prints nothing (one line with `verbose`).
 * - If the preflight itself fails on something that is not a coded project error (a feature that does not
 *   parse, say), that is a warning (AM1014) and the run continues, so the runner reports it as it did
 *   before: the preflight never makes a run that works today stop.
 */
export const runPreflight = async (options: PreflightOptions): Promise<PreflightResult> => {
  const started = Date.now();
  const env = options.env ?? process.env;
  const print = options.print ?? ((text: string): void => console.warn(text.trimEnd()));
  const elapsed = (): number => Date.now() - started;

  let loaded: LoadedProject;
  let model: ProjectModel;
  const selection: SelectionInput = {
    ...(options.groups && options.groups.length > 0 ? { groups: options.groups } : {}),
    ...(options.modules && options.modules.length > 0 ? { modules: options.modules } : {}),
    ...(options.effectiveTags?.trim() ? { tags: options.effectiveTags.trim() } : {}),
    paths: await selectionPaths({ cwd: options.cwd, projectRoot: options.projectRoot, patterns: options.patterns }),
  };
  try {
    loaded = await loadProject({
      cwd: options.cwd,
      loaded: { config: options.config, path: options.configPath },
      ...(options.environment?.trim() ? { profile: options.environment.trim() } : {}),
      ...(options.tags?.trim() ? { tags: options.tags.trim() } : {}),
      ...(options.noExclude ? { noExclude: true } : {}),
      // -g and -m narrow the step roots when the config declares `modules.relativeRoots`, as they have
      // always done for a run: a file outside the selection is not imported here, as it is not by the run.
      ...(options.groups && options.groups.length > 0 ? { groups: options.groups } : {}),
      ...(options.modules && options.modules.length > 0 ? { modules: options.modules } : {}),
      env,
      definitions: true,
      // Step files are compiled for the run by esbuild; the ones with decorators are read the same way here.
      transformSource: lowerDecoratedSource,
      mode: "introspect",
      // Detector findings are warnings in the preflight until 1.0 (Q-53, D-46); the guard's are errors.
      detectors: "warn",
      writable: options.cacheDir ? [options.cacheDir] : [],
      fingerprints: false,
      strict: options.strict === true,
    });
    model = resolveLoadedProject(loaded, selection);
  } catch (error) {
    if (ProjectError.isProjectError(error)) {
      throw error;
    }
    print(`${AM1014} warning: ${incompleteWarning(error).message}`);
    return { status: "incomplete", durationMs: elapsed() };
  }

  // The model's own diagnostics, less the unknown config keys `autometa run` has already dealt with.
  const modelDiagnostics = softenUnreachable(
    model.diagnostics.filter((diagnostic) => diagnostic.code !== AM1004),
    model,
    loaded
  );

  // A config, selection or load error means the plan would be wrong or meaningless: stop here.
  const early = decidePreflight(modelDiagnostics);
  if (early.stop) {
    throw new PreflightError(
      formatPreflight({ diagnostics: modelDiagnostics, unchecked: [], decision: early }),
      early
    );
  }

  let planned: { readonly plan: ProjectPlan; readonly unchecked: Unchecked[] };
  try {
    const plan = planProject(model, { live: loaded.live });
    planned = dropUnverifiable(plan, model, loaded);
  } catch (error) {
    print(`${AM1014} warning: ${incompleteWarning(error).message}`);
    return { status: "incomplete", durationMs: elapsed() };
  }
  const { plan, unchecked } = planned;
  const report = buildStepsReport(model, plan, unchecked);
  const diagnostics = [
    ...modelDiagnostics,
    ...plan.diagnostics.filter((diagnostic) => !isStepDiagnostic(diagnostic) && diagnostic.severity !== "info"),
    // A node whose env would fail: printed, and its scenarios fail when they start, as they do without a preflight (D-118).
    ...envDiagnostics(loaded, model, env),
    // An entry of `test.serial` that matches no feature file (AM1027): a warning, as the plan's own are.
    ...serialFindings(model, options.projectRoot),
  ];

  const decision = decidePreflight([...diagnostics, ...plan.diagnostics.filter(isStepDiagnostic)], { strict: options.strict === true });
  const text = { report, diagnostics, unchecked, decision };
  if (decision.stop) {
    throw new PreflightError(formatPreflight(text), decision);
  }
  if (hasFindings(text)) {
    print(formatPreflight(text));
    if (options.verbose) {
      console.log(`[autometa] Preflight took ${elapsed()} ms.`);
    }
    return { status: "findings", report, ...completeModel(model, loaded, plan), context: { loaded, model, plan }, durationMs: elapsed() };
  }
  if (options.verbose) {
    console.log(formatClean(report, elapsed()));
  }
  return { status: "clean", report, ...completeModel(model, loaded, plan), context: { loaded, model, plan }, durationMs: elapsed() };
};

