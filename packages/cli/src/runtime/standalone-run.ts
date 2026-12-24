import { isAbsolute, resolve as resolvePath } from "node:path";

import type { CiGroupsInput, Config, ExecutorConfig, LoggingConfig } from "@autometa/config";
import { isDryRunEnabled, type ExecuteFeatureOptions } from "@autometa/executor";
import { HTTP, createLoggingPlugin, maskQueryInText, type HTTPLogEvent } from "@autometa/http";
import type { DefinitionCatalogue, FeatureFailure } from "@autometa/messages";
import type { ViewLocation } from "@autometa/messages/view";
import { FEATURE_FALLBACK_GLOB, toGlobPatterns, toRelative } from "@autometa/project";
import type { ProjectModel } from "@autometa/project/runtime";
import { relayFailedBeforeRun } from "@autometa/suite-tree";
import type { TerminalReport } from "@autometa/messages/terminal";

import { resolveCiProvider } from "../report/ci-groups";
import { buildCatalogue, type MessagesFormatSpec } from "../utils/messages-output";
import { expandFilePatterns } from "../utils/glob";
import {
  createCliRuntime,
  createRuntimeTerminal,
  type RegisteredRange,
  type RuntimeOptions,
  type RuntimeSession,
  type SessionDriver,
  type SessionOptions,
} from "./cli-runtime";
import { failedBeforeRun } from "./failed-before-run";
import type { LateErrors } from "./late-errors";
import { finishPlanMessages, startPlanMessages } from "./plan-messages";
import { registerFeatures, type CataloguePlan, type RunBundle } from "./standalone-features";
import { createRunScope, runHookReporter } from "./workers/run-scope";
import { matchSerialEntries } from "./workers/serial";
import type { LateFailure, RuntimeSummary } from "./types";

/**
 * The standalone run in two halves (D-144). The plan is everything up to the registered features: the
 * feature files the run covers, the project model and the compiled bundle, the catalogue of definitions,
 * and the CLI runtime with the features registered. Executing a plan in this process is the second half:
 * it starts the Messages stream, walks the registered suites and reports. Planning runs nothing a scenario
 * does, so a plan can be made once and its parts handed to another process.
 */

/** What the plan needs from the command: the config the CLI loaded, the run's selection and its settings. */
export interface PlanStandaloneRunOptions {
  /** The working folder: patterns typed on the command line are relative to it. */
  readonly cwd: string;
  /** The config file's folder. */
  readonly projectRoot: string;
  /** Where compiled step bundles go. */
  readonly cacheDir: string;
  /** The config instance the CLI already loaded. */
  readonly config: Config;
  /** The config file, absolute. */
  readonly configPath: string;
  /** The config resolved under the profile, with the run's tag filter and module selection. */
  readonly executorConfig: ExecutorConfig;
  /** The profile the CLI resolved. */
  readonly environment: string;
  /** Feature paths or globs typed on the command line. */
  readonly patterns?: readonly string[] | undefined;
  /** The features the selected groups or modules hold, as paths from the project root, when the CLI resolved them. */
  readonly selectedFeatureUris?: readonly string[] | undefined;
  /** `-g`. */
  readonly groups?: readonly string[] | undefined;
  /** `-m`. */
  readonly modules?: readonly string[] | undefined;
  readonly dryRun?: boolean | undefined;
  /** `--verbose`: the report lists the scenarios the run did not select. */
  readonly verbose?: boolean | undefined;
  /** `--ci-groups`, when typed: it wins over `reporting.ciGroups`. */
  readonly ciGroups?: CiGroupsInput | undefined;
  /** Where the report's lines go; defaults to `console.log`. */
  readonly write?: ((line: string) => void) | undefined;
  /** `--retries`, when typed. */
  readonly retries?: number | undefined;
  /** How many retries the run allows, from `--retries`, `AUTOMETA_RETRIES` or `test.retries`. */
  readonly retriesAllowed: number;
  /** `--repeat`, when typed. */
  readonly repeat?: number | undefined;
  readonly strict?: boolean | undefined;
  /** The model the preflight resolved, when it ran. */
  readonly model?: ProjectModel | undefined;
}

/** One feature file of the plan: where it is and what registering it left in the runtime. */
export interface PlannedFeature {
  /** The feature file, absolute. */
  readonly file: string;
  /** What the file registered: the suites and the collected callbacks between two marks. */
  readonly range: RegisteredRange;
  /**
   * Whether the file runs last and alone when the run has workers (D-146): a `@serial` tag is written anywhere in it, or it
   * matches an entry of `test.serial`. Absent for any other file.
   */
  readonly serial?: boolean;
  /** What runs the feature's hooks without its scenarios (see `RegisteredFile.runHooks`). */
  readonly runHooks?: ExecuteFeatureOptions<unknown>;
  /** Why the feature failed before any scenario ran (AM2108), when it did. Its range holds the failed scenario. */
  readonly failure?: FeatureFailure;
}

/** The standalone run, planned: every feature registered with the CLI runtime, ready to execute. */
export interface StandalonePlan {
  /** The feature files the run covers, absolute, in the order a serial run uses. */
  readonly featureFiles: readonly string[];
  /** The project model the run resolved. */
  readonly model: ProjectModel;
  /** The compiled bundle, or `undefined` when the project lists no event, support or step file. */
  readonly bundle?: RunBundle;
  /** The step and hook definitions of every feature, as the Messages stream starts with them. */
  readonly catalogue: DefinitionCatalogue;
  /** The features that failed before any scenario ran (AM2108); each is registered as a failed scenario. */
  readonly failures: readonly FeatureFailure[];
  /** Runs the registered suites in this process, one after another. */
  readonly execute: (drive?: SessionDriver) => Promise<RuntimeSummary>;
  /** Each feature file with what it registered, in `featureFiles` order. */
  readonly features: readonly PlannedFeature[];
  /** The full name of the scenario that is running in this process, when one is. */
  readonly currentScenario: () => string | undefined;
  /** Whether anything registered is focused (`only`): with it, no scenario that is not focused runs, in any file. */
  readonly focused: boolean;
  /** Opens a session that runs the registered suites in parts (a feature file's range at a time). */
  readonly openSession: (options?: SessionOptions) => RuntimeSession;
  /** The terminal report this run writes to, as the runtime would draw it. A run with workers draws every scenario through one. */
  readonly createReport: () => TerminalReport;
}

/** What executing a plan needs: the formats asked for and where paths are read from. */
export interface ExecuteStandalonePlanOptions {
  readonly cwd: string;
  readonly projectRoot: string;
  /** `--format`, parsed. */
  readonly formatSpecs: readonly MessagesFormatSpec[];
  readonly dryRun?: boolean | undefined;
  /** The profile the CLI resolved, which the Messages stream records. */
  readonly environment: string;
  /** What takes the rejections and errors nothing handles while the run goes; they fail the run. */
  readonly late?: LateErrors | undefined;
}

function normalizeGlobLikePath(input: string): string {
  return input.replace(/\\/g, "/").replace(/^\.\//u, "");
}

/** A loop, not `/\/+$/`: the pattern retries at every slash of a run, so its time grows with the square of the run. */
function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end -= 1;
  return value.slice(0, end);
}

export function patternIsUnderRoot(pattern: string, root: string): boolean {
  const p = normalizeGlobLikePath(pattern);
  const r = trimTrailingSlashes(normalizeGlobLikePath(root));
  if (!r) {
    return false;
  }
  return p === r || p.startsWith(`${r}/`);
}

/** Where each step definition of a plan is, for a failure that has no frame of the project's (a step that timed out). */
export function rememberDefinitionLocations(
  locations: Map<string, ViewLocation>,
  plan: CataloguePlan
): void {
  for (const step of plan.stepsById.values()) {
    if (step.source?.file !== undefined && step.source.line !== undefined) {
      locations.set(step.id, {
        file: step.source.file,
        line: step.source.line,
        ...(step.source.column !== undefined ? { column: step.source.column } : {}),
      });
    }
  }
}

/**
 * The first half of the standalone run: creates the CLI runtime, finds the feature files, compiles the
 * project and registers every feature with the runtime. Nothing a scenario does has run when it returns.
 *
 * @throws Error when no feature file matches.
 * @throws StepLoadError (AM1109) and ProjectError as `registerFeatures` does.
 */
/** What finding a run's feature files reads. */
export interface ResolveFeatureFilesOptions {
  readonly cwd: string;
  readonly projectRoot: string;
  readonly executorConfig: ExecutorConfig;
  readonly patterns?: readonly string[] | undefined;
  readonly selectedFeatureUris?: readonly string[] | undefined;
  readonly groups?: readonly string[] | undefined;
  readonly modules?: readonly string[] | undefined;
}

/**
 * The feature files a run covers, absolute: the paths typed on the command line, else the config's feature roots
 * (narrowed to the selected groups' roots under `-g`/`-m`), else the features the CLI already resolved. Throws when
 * none is found. `autometa run` and `autometa perf` both find their files here.
 */
export async function resolveFeatureFiles(options: ResolveFeatureFilesOptions): Promise<string[]> {
  const { cwd, projectRoot, executorConfig, groups, modules } = options;
  const hasModuleSelection = (groups?.length ?? 0) > 0 || (modules?.length ?? 0) > 0;
  const hasExplicitPatterns = (options.patterns?.length ?? 0) > 0;
  const patternSource = (() => {
    if (hasExplicitPatterns) {
      return [...(options.patterns ?? [])];
    }

    const roots = [...executorConfig.roots.features];

    // When the user opts into module selection (-g/-m), the expectation is typically
    // "run the selected modules" rather than "run everything including hoisted/root features".
    // So we narrow default feature discovery to module group roots.
    if (hasModuleSelection && executorConfig.modules?.groups) {
      const allowedGroups = (groups?.length ?? 0) > 0
        ? new Set(groups)
        : new Set(Object.keys(executorConfig.modules.groups));

      const allowedRoots = Object.entries(executorConfig.modules.groups)
        .filter(([group]) => allowedGroups.has(group))
        .map(([, groupConfig]) => groupConfig.root);

      const filtered = roots.filter((pattern) =>
        allowedRoots.some((root) => patternIsUnderRoot(pattern, root))
      );

      // If we couldn't confidently filter (e.g. unusual config), fall back to current behavior.
      if (filtered.length > 0) {
        return filtered;
      }
    }

    return roots;
  })();

  const featurePatterns = toGlobPatterns(patternSource, FEATURE_FALLBACK_GLOB);
  // Patterns typed on the command line are relative to the working folder; patterns from the
  // config are relative to the project root.
  const featureFiles =
    options.selectedFeatureUris !== undefined
      ? options.selectedFeatureUris.map((uri) => resolvePath(projectRoot, uri))
      : (
          await expandFilePatterns(featurePatterns, hasExplicitPatterns ? cwd : projectRoot)
        ).filter((file) => file.toLowerCase().endsWith(".feature"));

  if (featureFiles.length === 0) {
    throw new Error(
      `No feature files found for patterns: ${patternSource.map((pattern) => `"${pattern}"`).join(", ")}`
    );
  }
  return featureFiles;
}

export async function planStandaloneRun(options: PlanStandaloneRunOptions): Promise<StandalonePlan> {
  const { cwd, projectRoot, executorConfig, groups, modules } = options;
  const hasModuleSelection = (groups?.length ?? 0) > 0 || (modules?.length ?? 0) > 0;
  const hasExplicitPatterns = (options.patterns?.length ?? 0) > 0;

  // Where each step definition is, once the features are registered: the report names it when a failure has no frame of
  // the project's (a step that timed out).
  const definitionLocations = new Map<string, ViewLocation>();
  const terminalLogs = executorConfig.reporting?.terminal?.logs;
  const ciProvider = resolveCiProvider(options.ciGroups ?? executorConfig.reporting?.ciGroups, process.env);
  const runtimeOptions: RuntimeOptions = {
    ...(typeof options.dryRun === "boolean" ? { dryRun: options.dryRun } : {}),
    ...(options.write ? { write: options.write } : {}),
    root: projectRoot,
    definitions: (id) => definitionLocations.get(id),
    terminal: {
      ...(terminalLogs ? { logs: terminalLogs } : {}),
      ...(options.verbose ? { notSelected: true } : {}),
      ...(ciProvider ? { ciGroups: { provider: ciProvider } } : {}),
      ...(options.retriesAllowed > 0 ? { attemptsAllowed: options.retriesAllowed + 1 } : {}),
    },
  };
  const { runtime, execute, openSession, checkpoint, focused, currentScenario } = createCliRuntime(runtimeOptions);
  configureHttpLogging(executorConfig.logging);

  if (hasExplicitPatterns && hasModuleSelection) {
    const patterns = [...(options.patterns ?? [])];

    const shouldWarn = (() => {
      const configuredGroups = executorConfig.modules?.groups;
      if (!configuredGroups) {
        return true;
      }

      // If groups were explicitly selected and we can determine group roots, only warn
      // when the provided patterns clearly extend beyond the allowed group roots.
      if ((groups?.length ?? 0) > 0) {
        const allowedGroups = new Set(groups);
        const allowedRoots = Object.entries(configuredGroups)
          .filter(([group]) => allowedGroups.has(group))
          .map(([, groupConfig]) => groupConfig.root);

        if (allowedRoots.length > 0) {
          return patterns.some((pattern) =>
            !allowedRoots.some((root) =>
              // Command-line patterns are relative to the working folder, group roots to the project root.
              patternIsUnderRoot(resolvePath(cwd, pattern), resolvePath(projectRoot, root))
            )
          );
        }
      }

      // If we can't confidently assess scope, warn to avoid surprising runs.
      return true;
    })();

    if (shouldWarn) {
      // eslint-disable-next-line no-console -- CLI warning
      console.warn(
        "[autometa] Note: when you pass explicit feature patterns, they are used as-is. " +
          "Group/module filters (-g/-m) affect module/step loading, but do not automatically filter your feature patterns."
      );
    }
  }

  const featureFiles = await resolveFeatureFiles({
    cwd,
    projectRoot,
    executorConfig,
    patterns: options.patterns,
    selectedFeatureUris: options.selectedFeatureUris,
    groups,
    modules,
  });

  // The files `test.serial` takes out of the parallel phase (D-146): the tag is read from each file as it is registered.
  const { files: serialFiles } = matchSerialEntries(executorConfig.test?.serial ?? [], projectRoot, featureFiles);

  // What each feature file registered: the runtime's marks before and after it.
  const features: PlannedFeature[] = [];
  let mark = checkpoint();
  const registered = await registerFeatures({
    cwd,
    projectRoot,
    cacheDir: options.cacheDir,
    config: options.config,
    configPath: options.configPath,
    executorConfig,
    environment: options.environment,
    featureFiles,
    groups,
    modules,
    runtime,
    ...(options.dryRun !== undefined ? { dryRun: options.dryRun } : {}),
    ...(options.retries !== undefined ? { retries: options.retries } : {}),
    ...(options.repeat !== undefined ? { repeat: options.repeat } : {}),
    ...(options.strict ? { strict: true } : {}),
    ...(options.model ? { model: options.model } : {}),
    onFeature: (file, { failure, serial: tagged, runHooks }) => {
      const next = checkpoint();
      features.push({
        file,
        range: { from: mark, to: next },
        ...(failure ? { failure } : {}),
        ...(tagged || serialFiles.has(file) ? { serial: true } : {}),
        ...(runHooks ? { runHooks } : {}),
      });
      mark = next;
    },
  });

  for (const plan of registered.plans) {
    rememberDefinitionLocations(definitionLocations, plan);
  }

  return {
    featureFiles,
    model: registered.model,
    ...(registered.bundle ? { bundle: registered.bundle } : {}),
    catalogue: buildCatalogue(registered.plans, (file) => toRelative(projectRoot, file)),
    failures: registered.failures ?? [],
    execute,
    features,
    focused: focused(),
    currentScenario,
    openSession,
    createReport: () => createRuntimeTerminal(runtimeOptions),
  };
}

/**
 * The second half of the standalone run, in this process: starts the Messages stream once the features are
 * registered (a dry run runs no scenarios, so it writes none), runs every registered scenario and ends the stream.
 * The summary's hook call sites are from the project root. Printing the summary line is the caller's.
 */
export async function executeStandalonePlan(
  plan: StandalonePlan,
  options: ExecuteStandalonePlanOptions
): Promise<RuntimeSummary> {
  const { projectRoot } = options;
  // The stream starts after registration, when every definition and feature is known, and ends
  // after the run. A dry run runs no scenarios, so it writes none.
  const messagesOutput = startPlanMessages(plan, options);

  let executed: RuntimeSummary;
  try {
    // A dry run runs no hook, the run's included.
    executed = await plan.execute(options.dryRun || isDryRunEnabled() ? undefined : runInOneProcess(plan, projectRoot));
  } catch (error) {
    messagesOutput?.finish({ success: false });
    throw error;
  }
  // The call sites of the hooks that failed are absolute where the executor wrote them; people read them from the project root.
  const summary = withLateFailures(withProjectRelativeHooks(executed, projectRoot), (await options.late?.collect()) ?? []);
  finishPlanMessages(messagesOutput, summary);
  return summary;
}

/**
 * The whole run in this process, in the order a run with workers has it (`createRunScope`): every `BeforeRun` hook first,
 * a failed one said once under its name, then the features, then `AfterRun` and the end of the process's scope. What the
 * run reports and streams is then the same whatever the worker count.
 */
const runInOneProcess =
  (plan: StandalonePlan, projectRoot: string): SessionDriver =>
  async (session, report) => {
    const runScope = createRunScope(plan, session, (line) => console.warn(line), runHookReporter(report, projectRoot));
    await runScope.setUp(() => false);
    // Each scenario a failed hook reaches says which hook stopped it, as a worker is told to.
    await relayFailedBeforeRun(failedBeforeRun);
    await session.runCallbacks();
    for (const feature of plan.features) {
      // One at a time, in file order.
      // eslint-disable-next-line no-await-in-loop
      await session.runFiles(feature.range);
    }
    await runScope.tearDown();
  };

/** The summary of a run that also had rejections or errors nothing handled: it did not succeed. */
export function withLateFailures(summary: RuntimeSummary, lateFailures: readonly LateFailure[]): RuntimeSummary {
  return lateFailures.length > 0 ? { ...summary, success: false, lateFailures } : summary;
}

/** `file:line:column` of a hook as the executor reports it, as `file:line` from the project root, with forward slashes. */
export function withProjectRelativeHooks(summary: RuntimeSummary, projectRoot: string): RuntimeSummary {
  if (!summary.hookFailures) {
    return summary;
  }
  return {
    ...summary,
    hookFailures: summary.hookFailures.map((failure) => {
      const located = failure.source ? /^(.*?):(\d+)(?::\d+)?$/u.exec(failure.source) : null;
      if (!failure.source) {
        return failure;
      }
      const file = located ? (located[1] as string) : failure.source;
      const shown = isAbsolute(file) ? toRelative(projectRoot, file) : file.replace(/\\/gu, "/");
      const where = located ? `${shown}:${located[2]}` : shown;
      return { ...failure, source: where };
    }),
  };
}

export function configureHttpLogging(logging: LoggingConfig | undefined): void {
  if (!logging?.http) {
    return;
  }

  const registered = HTTP.getSharedPlugins();
  if (registered.some((plugin) => plugin.name === "http-logging")) {
    return;
  }

  HTTP.registerSharedPlugin(createLoggingPlugin(logHttpEvent));
}

function logHttpEvent(event: HTTPLogEvent): void {
  const timestamp = new Date(event.timestamp).toISOString();
  const url = resolveRequestUrl(event.request);

  switch (event.type) {
    case "request": {
      const method = event.request.method ?? "<unknown>";
      console.log(`[HTTP ${timestamp}] → ${method} ${url}`);
      break;
    }
    case "response": {
      const status = event.response.status;
      console.log(`[HTTP ${timestamp}] ← ${status} ${url}`);
      break;
    }
    case "error": {
      const message =
        event.error instanceof Error ? event.error.message : String(event.error);
      console.error(`[HTTP ${timestamp}] ! ${url} ${message}`);
      break;
    }
  }
}

function resolveRequestUrl(request: HTTPLogEvent["request"]): string {
  const url = request.fullUrl;
  if (url) {
    // The signed-URL parameters and any query parameter a mask names are credentials: the log shows them masked.
    return maskQueryInText(url, request);
  }

  if (request.baseUrl && request.route && request.route.length > 0) {
    const normalizedRoute = request.route.join("/");
    return `${request.baseUrl.replace(/\/?$/u, "")}/${normalizedRoute}`;
  }

  if (request.baseUrl) {
    return request.baseUrl;
  }

  if (request.route && request.route.length > 0) {
    return request.route.join("/");
  }

  return "<unknown>";
}
