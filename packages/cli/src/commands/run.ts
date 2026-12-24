import { dirname } from "node:path";

import { Command, InvalidArgumentError } from "commander";
import { composeTagExpression, NO_EXCLUDE_ENV_VAR, type CiGroupsInput } from "@autometa/config";
import { loadEnvPool, registerEnvironmentSecrets, registerMaskNames, registerPoolSecrets } from "@autometa/env";
import { flushTracing, registerTracing } from "@autometa/tracing";
import {
  ProjectError,
  checkUnknownKeys,
  createTagMatcher,
  describeTagExpressionSource,
  formatDiagnostic,
  loadProject,
  resolveLoadedProject,
  resolveProjectCacheDir,
  resolveProjectRoot,
  toRelative,
} from "@autometa/project";

import { failOnErrorsAfterRun, watchLateErrors } from "../runtime/late-errors";
import { executeStandalonePlan, planStandaloneRun } from "../runtime/standalone-run";
import { beginRunIdentity } from "../runtime/run-identity";
import { runWithWorkers, workersToFork } from "../runtime/workers/pool";
import { parseWorkersFlag, resolveWorkers, WORKERS_ENV_VAR, type WorkersSetting } from "../runtime/workers/settings";
import { loadExecutorConfig } from "../loaders/config";
import {
  formatHookFailures,
  formatLateFailures,
  formatQuarantine,
  formatSummary,
  formatWorkerFailures,
} from "../utils/formatter";
import { splitPatternsAndRunnerArgs } from "../utils/handover";
import type { SummaryFormatter } from "../runtime/types";
import type { RuntimeSummary } from "../runtime/types";
import {
  REPEAT_ENV_VAR,
  RETRIES_ENV_VAR,
  assertRepeatHasTimeout,
  assertRetriesHaveTimeout,
  resolveRepeat,
  resolveRetries,
} from "@autometa/executor";
import { detectRunner, orchestrate } from "../orchestrator";
import { PREFLIGHT_ENV_VAR, preflightEnabled, runPreflight } from "../preflight";
import { missingFeaturePaths, prepareRunManifest } from "../utils/project-manifest";
import { reportCommandError } from "../utils/report-command-error";
import { EXCLUDE_SOURCE, exclusionLine } from "../utils/tag-filter";
import { findRootShifts, rootShiftDiagnostic } from "../utils/root-transition";
import { parseFormatSpecs, warnMessagesOutput } from "../utils/messages-output";
import { importGraphFromEdges } from "../compiler/import-graph";
import { buildProjectImportGraph, consumersByFile } from "../verify/changed";
import { readConsumers, readImports, writeConsumers, writeImports } from "../watch/consumers";
import { selectForWatch, type WatchContext } from "../watch/narrow";
import { readWatchRequest, readWatchSession } from "../watch/protocol";
import { collectFailedFeatures, reportOf, sendReport } from "../watch/report";
import { runWatch } from "../watch/run-watch";

export { AM1109, LOAD_ERROR_EXIT_CODE, StepLoadError } from "../runtime/step-load-error";

/** The exit code of a run that was stopped with Ctrl-C (D-150 item 6): 128 plus the signal's number. */
export const INTERRUPTED_EXIT_CODE = 130;

/**
 * A command line that cannot be run as typed and has no code of its own: printed as the argument parser prints its own
 * errors, with exit code 2.
 */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

export interface RunCommandOptions {
  readonly cwd?: string;
  /**
   * Directory used by the CLI to write transpiled/cached runtime artifacts.
   * When omitted, the CLI will choose a sensible default (preferring node_modules/.cache).
   */
  readonly cacheDir?: string;
  /**
   * Explicit path to the Autometa config file (`-c/--config`), relative to the working folder.
   * If omitted, `AUTOMETA_CONFIG` is used, then the CLI searches upward from the working folder
   * for autometa.config.* or autometa.<name>.config.* files.
   */
  readonly configPath?: string;
  /**
   * Treat every unknown config key as an error (`--strict`). Without it, only a key that looks
   * like a misspelling of a known key is an error and other unknown keys are warnings (AM1004).
   * It also fails a quarantined scenario that passes (AM7005): it reaches the process that runs the scenario as `AUTOMETA_STRICT`.
   */
  readonly strict?: boolean;
  /**
   * Run the preflight before anything starts (default). `false` (`--no-preflight`, or
   * `AUTOMETA_PREFLIGHT=0`) skips it: the project is then first loaded by the runner, as before. The
   * opt-out is for one minor release. It is also skipped under `--dry-run`, which is itself a check.
   */
  readonly preflight?: boolean;
  readonly patterns?: readonly string[];
  /**
   * Extra args to pass directly to the detected native runner.
   * Only used when mode is not "standalone".
   */
  readonly runnerArgs?: readonly string[];
  /**
   * Resolve every step without invoking step handlers or hooks. Undefined and ambiguous steps
   * are reported with file:line and make the run fail.
   */
  readonly dryRun?: boolean;
  /**
   * Extra outputs, each `name` or `name:path`. The only format is `messages`, which writes the run
   * as Cucumber Messages (NDJSON) to the path, or to `reports/run.ndjson`. Standalone runtime only:
   * under a native runner a warning (AM3104) says nothing is written. An invalid value stops the run
   * with AM1012 and exit code 2.
   */
  readonly formats?: readonly string[];
  /**
   * Tag expression that overrides `test.tagFilter` from config and the
   * `AUTOMETA_TAGS` / `CUCUMBER_FILTER_TAGS` environment variables.
   */
  readonly tags?: string;
  /**
   * `--no-exclude`: leave `test.exclude` out of this run, so a scenario it names runs when the selection keeps it. Else
   * `AUTOMETA_NO_EXCLUDE` (`1` or `true`) decides.
   */
  readonly noExclude?: boolean;
  /**
   * How many times a scenario that fails is run again (`--retries`). Overrides `test.retries` and `AUTOMETA_RETRIES`. A scenario
   * that passes on a retry is flaky. Needs `test.timeout` (AM1022).
   */
  readonly retries?: number;
  /**
   * How many times each scenario is run (`--repeat`). Overrides `test.repeat` and `AUTOMETA_REPEAT`. Every repetition must
   * pass. Needs `test.timeout` when above 1 (AM1022).
   */
  readonly repeat?: number;
  /**
   * How many worker processes run feature files (`--workers`): a whole number of 1 or more, or `"auto"` (half the processors).
   * Overrides `AUTOMETA_WORKERS` and `test.workers`. 1, the default, runs in this process. Standalone runtime only.
   */
  readonly workers?: WorkersSetting;
  readonly watch?: boolean;
  readonly verbose?: boolean;
  /**
   * Whether the standalone runtime folds each passed scenario into a CI log group (`--ci-groups`). Overrides
   * `reporting.ciGroups`; the default, `auto`, reads the environment.
   */
  readonly ciGroups?: CiGroupsInput;
  /**
   * Where the standalone runtime writes its report: once for each line, without its line end. Defaults to `console.log`.
   * The report is the scenario view drawn by `createTerminalReport` (`@autometa/messages/terminal`); to take the results
   * yourself, register a listener built with `createScenarioViews` (`@autometa/messages/view`) instead.
   */
  readonly write?: (line: string) => void;
  readonly summaryFormatter?: SummaryFormatter;
  readonly modules?: readonly string[];
  readonly groups?: readonly string[];
  readonly environment?: string;
  /**
   * Force a specific runner mode.
   * - "native": Use the host runner the config names (vitest, jest or playwright); with none, the built-in runtime (default behavior)
   * - "standalone": Always use the built-in CLI runtime
   * - "auto": Detect from config (same as "native")
   */
  readonly mode?: "native" | "standalone" | "auto";
}

export interface RunCommandResult extends RuntimeSummary {
  /**
   * The exit code a native runner (Vitest, Jest, Playwright) returned. Absent for the standalone
   * runtime, which exits 1 for failed scenarios.
   */
  readonly exitCode?: number;
}

export interface RegisterRunOptions {
  /** The command's process is its own: an error nothing handles after its run is reported in the run's words. */
  readonly ownsProcess?: boolean;
}

/** The value of `--repeat`: a whole number, 1 or more. A usage error (exit code 2) otherwise. */
function parseRepeat(value: string): number {
  const count = /^\d+$/u.test(value.trim()) ? Number(value.trim()) : 0;
  if (count < 1) {
    throw new InvalidArgumentError("it must be a whole number of repetitions, 1 or more.");
  }
  return count;
}

/** The value of `--retries`: a whole number, 0 or more. A usage error (exit code 2) otherwise. */
function parseRetries(value: string): number {
  if (!/^\d+$/u.test(value.trim())) {
    throw new InvalidArgumentError("it must be a whole number of retries, 0 or more.");
  }
  return Number(value.trim());
}

/** The value of `--workers`: a whole number of 1 or more, or `auto`. A usage error (exit code 2) otherwise. */
function parseWorkers(value: string): WorkersSetting {
  try {
    return parseWorkersFlag(value);
  } catch (error) {
    throw new InvalidArgumentError(error instanceof Error ? error.message : String(error));
  }
}

const CI_GROUPS: readonly CiGroupsInput[] = ["auto", "off", "github", "gitlab", "azure"];

/** The value of `--ci-groups`. A usage error (exit code 2) otherwise. */
function parseCiGroups(value: string): CiGroupsInput {
  const setting = CI_GROUPS.find((each) => each === value.trim());
  if (setting === undefined) {
    throw new InvalidArgumentError(`it must be one of ${CI_GROUPS.join(", ")}.`);
  }
  return setting;
}

function collectRepeatedString(value: string, previous: string[]): string[] {
  return [...previous, value];
}

export function registerRunCommand(program: Command, options: RegisterRunOptions = {}): Command {
  return program
    .command("run")
    .description("Execute Autometa feature files")
    .argument("[paths...]", "Feature files, folders or glob patterns to run (default: the whole project)")
    .option(
      "--handover",
      "Pass through runner args after '--' directly to the detected native runner (vitest/jest/playwright)"
    )
    .option(
      "--cache-dir <dir>",
      "Directory for Autometa CLI cache (defaults to node_modules/.cache/autometa when available)"
    )
    .option(
      "--dry-run",
      "Resolve every step without running steps or hooks; reports undefined/ambiguous steps and fails if any are found"
    )
    .option(
      "-t, --tags <expression>",
      "Tag expression selecting scenarios to run (e.g. \"@smoke and not @slow\"). Overrides test.tagFilter and the AUTOMETA_TAGS / CUCUMBER_FILTER_TAGS environment variables"
    )
    .option(
      "--no-exclude",
      `Run the scenarios test.exclude keeps out. test.exclude is ANDed as not (...) with whatever selects scenarios, --tags included, so only this drops it (or set ${NO_EXCLUDE_ENV_VAR}=1)`
    )
    .option(
      "--retries <n>",
      `Run a scenario that fails again, up to n more times, each attempt with a new world. A scenario that passes on a retry is reported as flaky. Overrides test.retries and ${RETRIES_ENV_VAR}; needs test.timeout (AM1022)`,
      parseRetries
    )
    .option(
      "--repeat <n>",
      `Run each scenario n times in one run, each repetition with a new world. Every repetition must pass, and the report says how many did. Overrides test.repeat and ${REPEAT_ENV_VAR}; needs test.timeout when above 1 (AM1022)`,
      parseRepeat
    )
    .option(
      "--workers <n|auto>",
      `How many worker processes run feature files: a whole number, or auto for half the processors (default 1: this process). Standalone runtime only. Overrides test.workers and ${WORKERS_ENV_VAR}`,
      parseWorkers
    )
    .option(
      "-f, --format <format>",
      "Write an extra output: messages[:path] writes the run as Cucumber Messages (NDJSON), by default to reports/run.ndjson. Standalone runtime only",
      collectRepeatedString,
      [] as string[]
    )
    .option("--watch", "Rerun on save: a supervisor reruns the features a changed file reaches (standalone runtime); the hosts keep their own watch (vitest/jest)")
    .option("--verbose", "Show detailed output: runner detection, and each scenario the tag filter did not select")
    .option(
      "--ci-groups <mode>",
      "Fold each passed scenario's output into a CI log group: auto (the default, from the environment), off, github, gitlab or azure. Standalone runtime only. Overrides reporting.ciGroups",
      parseCiGroups
    )
    .option("--standalone", "Force standalone runtime instead of native runner")
    .option(
      "--strict",
      "Treat every unknown config key as an error (AM1004), and stop before the run (exit code 4) when the preflight finds a warning, an undefined, ambiguous or out-of-scope step, or a node whose env would fail. A quarantined scenario that passes fails the run too (AM7005, AUTOMETA_STRICT)"
    )
    .option(
      "--no-preflight",
      `Skip the check that loads the step files and reports undefined steps and loading errors before the run starts (or set ${PREFLIGHT_ENV_VAR}=0)`
    )
    .option("-c, --config <path>", "Path to Autometa config file (e.g. autometa.config.ts)")
    .option("-e, --environment <environment>", "Select config environment")
    .option(
      "-g, --group <group>",
      "Filter module groups to include (affects module/step loading; patterns are not auto-scoped)",
      collectRepeatedString,
      [] as string[]
    )
    .option(
      "-m, --module <module>",
      "Filter modules to include (by id or unambiguous suffix; affects module/step loading; patterns are not auto-scoped)",
      collectRepeatedString,
      [] as string[]
    )
    .action(async (
      patterns: string[],
      flags: {
        handover?: boolean;
        cacheDir?: string;
        config?: string;
        dryRun?: boolean;
        format?: string[];
        tags?: string;
        exclude?: boolean;
        retries?: number;
        repeat?: number;
        workers?: WorkersSetting;
        watch?: boolean;
        verbose?: boolean;
        ciGroups?: CiGroupsInput;
        standalone?: boolean;
        strict?: boolean;
        preflight?: boolean;
        module?: string[];
        group?: string[];
        environment?: string;
      }
    ) => {
      try {
        const split = flags?.handover === true
          ? splitPatternsAndRunnerArgs({ patterns, rawArgv: process.argv, handover: true })
          : splitPatternsAndRunnerArgs({ patterns, rawArgv: process.argv });

        const summary = await runFeatures({
          cwd: process.cwd(),
          ...(typeof flags?.cacheDir === "string" && flags.cacheDir.trim().length > 0
            ? { cacheDir: flags.cacheDir }
            : {}),
          ...(typeof flags?.config === "string" && flags.config.trim().length > 0
            ? { configPath: flags.config }
            : {}),
          ...(split.patterns.length > 0 ? { patterns: split.patterns } : {}),
          ...(split.runnerArgs.length > 0 ? { runnerArgs: split.runnerArgs } : {}),
          ...(typeof flags?.dryRun === "boolean" ? { dryRun: flags.dryRun } : {}),
          ...(Array.isArray(flags?.format) && flags.format.length > 0 ? { formats: flags.format } : {}),
          ...(typeof flags?.tags === "string" && flags.tags.trim().length > 0
            ? { tags: flags.tags.trim() }
            : {}),
          ...(flags?.exclude === false ? { noExclude: true } : {}),
          ...(typeof flags?.retries === "number" ? { retries: flags.retries } : {}),
          ...(typeof flags?.repeat === "number" ? { repeat: flags.repeat } : {}),
          ...(flags?.workers !== undefined ? { workers: flags.workers } : {}),
          ...(typeof flags?.watch === "boolean" ? { watch: flags.watch } : {}),
          ...(typeof flags?.verbose === "boolean" ? { verbose: flags.verbose } : {}),
          ...(flags?.ciGroups !== undefined ? { ciGroups: flags.ciGroups } : {}),
          ...(flags?.standalone ? { mode: "standalone" as const } : {}),
          ...(flags?.strict ? { strict: true } : {}),
          ...(flags?.preflight === false ? { preflight: false } : {}),
          ...(typeof flags?.environment === "string" && flags.environment.trim().length > 0
            ? { environment: flags.environment }
            : {}),
          ...(Array.isArray(flags?.group) && flags.group.length > 0 ? { groups: flags.group } : {}),
          ...(Array.isArray(flags?.module) && flags.module.length > 0 ? { modules: flags.module } : {}),
        });

        if (!summary.success) {
          // A native runner's own exit code passes through; the standalone runtime reports 1.
          process.exitCode = summary.exitCode ?? 1;
        }
        const projectRoot = standaloneRoots.get(summary);
        if (options.ownsProcess && projectRoot !== undefined) {
          failOnErrorsAfterRun(projectRoot);
        }
      } catch (error) {
        if (error instanceof UsageError) {
          // eslint-disable-next-line no-console -- CLI error reporting
          console.error(`error: ${error.message}`);
          process.exitCode = 2;
          return;
        }
        reportCommandError(error);
      }
    });
}

export async function runFeatures(options: RunCommandOptions = {}): Promise<RunCommandResult> {
  // Whatever --format is, secret-looking process variables are masked from the first line this run prints (D-96 item 1).
  registerEnvironmentSecrets();
  const cwd = options.cwd ?? process.cwd();

  // AM1207: a path that does not exist stops the run here, with exit code 2, whatever runner follows.
  const missingPaths = missingFeaturePaths(cwd, options.patterns ?? []);
  if (missingPaths.length > 0) {
    throw new ProjectError(missingPaths);
  }

  const summaryFormatter = options.summaryFormatter ?? formatSummary;
  // Without an explicit --cache-dir the config loader picks the cache from the config's folder.
  const { resolved, config, filePath: loadedConfigPath, dropped } = await loadExecutorConfig(cwd, {
    ...(options.cacheDir ? { cacheDir: options.cacheDir } : {}),
    ...(typeof options.configPath === "string" && options.configPath.trim().length > 0
      ? { configPath: options.configPath }
      : {}),
    ...(typeof options.environment === "string" && options.environment.trim().length > 0
      ? { environment: options.environment }
      : {}),
    ...(options.modules ? { modules: [...options.modules] } : {}),
    ...(options.groups ? { groups: [...options.groups] } : {}),
    ...(options.tags ? { tags: options.tags } : {}),
    ...(options.noExclude ? { noExclude: true } : {}),
  });
  const executorConfig = resolved.config;
  // The variables the config lists in reporting.redact (D-96 item 3), read from the run's env pool: its .env layers and
  // the process environment. The names come from config, so they register here, once it is loaded.
  const redactNames = executorConfig.reporting?.redact ?? [];
  if (redactNames.length > 0) {
    registerPoolSecrets(redactNames, loadEnvPool({ root: dirname(loadedConfigPath), environment: resolved.environment }));
  }
  // The names (not values) the config masks in every HTTP exchange it records: reporting.mask.
  if (executorConfig.reporting?.mask) {
    registerMaskNames(executorConfig.reporting.mask);
  }

  // AM1206: an expression that does not parse stops the run here, whatever runner follows, with
  // exit code 2. The source is `--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` or the config, and `test.exclude` is the
  // config's: each is parsed on its own, so the message names the one that is wrong and not the two joined.
  const selectionExpression = executorConfig.test?.tagFilter;
  if (typeof selectionExpression === "string" && selectionExpression.trim().length > 0) {
    createTagMatcher(
      selectionExpression,
      describeTagExpressionSource(selectionExpression, options.tags ? { explicit: options.tags } : {})
    );
  }
  const excludeExpression = executorConfig.test?.exclude;
  if (typeof excludeExpression === "string" && excludeExpression.trim().length > 0) {
    createTagMatcher(excludeExpression, EXCLUDE_SOURCE);
  }
  // What the run filters with: the selection that won, and not the exclusion. The preflight and the manifest record it.
  const tagExpression = composeTagExpression(selectionExpression, excludeExpression);

  // The header: the exclusion in effect is named before anything runs, so a scenario that does not start is not a mystery.
  // `--no-exclude` or `AUTOMETA_NO_EXCLUDE` names what it set aside instead.
  if (typeof excludeExpression === "string" && excludeExpression.trim().length > 0) {
    console.log(`[autometa] ${exclusionLine(excludeExpression.trim())}`);
  } else if (dropped !== undefined) {
    console.log(`[autometa] Not excluding ${dropped}: ${options.noExclude ? "--no-exclude" : NO_EXCLUDE_ENV_VAR}`);
  }

  // AM1022: retries need `test.timeout` to bound each attempt, whichever of `--retries`, `AUTOMETA_RETRIES` or `test.retries`
  // asks for them. Stops here, with exit code 2, before any runner starts.
  const retriesSetting =
    options.retries !== undefined
      ? ({ retries: options.retries, source: "--retries" } as const)
      : resolveRetries(executorConfig);
  assertRetriesHaveTimeout(executorConfig, retriesSetting);
  // The same for repeat runs: `--repeat`, `AUTOMETA_REPEAT` or `test.repeat` above 1 need `test.timeout`.
  assertRepeatHasTimeout(
    executorConfig,
    options.repeat !== undefined
      ? ({ repeat: options.repeat, source: "--repeat" } as const)
      : resolveRepeat(executorConfig)
  );

  // AM1024: `AUTOMETA_WORKERS` that is not a whole number of 1 or more, or auto, stops the run here, whatever runner follows.
  const workersSetting = resolveWorkers(executorConfig, options.workers);
  const workersAsked = options.workers !== undefined || (process.env[WORKERS_ENV_VAR]?.trim().length ?? 0) > 0;

  // AM2537: the run's id is made here, before anything starts, so the Messages stream, the workers and a native runner's
  // processes name the run the same way (`run.id` in a suite).
  const run = beginRunIdentity();

  // `tracing`: the headers the HTTP client adds, for requests made outside a feature too (a run hook's), and the spans
  // the run exports.
  registerTracing(executorConfig.tracing, { runId: run.id, environment: resolved.environment });

  // AM1012: an unsupported or empty --format stops the run here, whatever runner follows.
  const formatSpecs = parseFormatSpecs(options.formats ?? []);

  // Watch (D-152): on the standalone runtime `--watch` starts a supervisor that never loads the project; every run is
  // this same command in a fresh process, told what changed. A run it started (the request is in the environment) does not
  // watch, and the supervisor leaves the warnings below to the runs it starts.
  const watchRequest = readWatchRequest();
  const supervising =
    options.watch === true &&
    watchRequest === undefined &&
    (options.mode === "standalone" || detectRunner(executorConfig) === "default");

  // AM1004: keys the schema would silently drop. Warnings print and the run goes on; errors stop
  // it with exit code 2 (a likely misspelling, or any unknown key under --strict).
  const keyFindings = checkUnknownKeys(config, {
    strict: options.strict === true,
    configPath: loadedConfigPath,
  });
  for (const finding of keyFindings) {
    if (finding.severity === "warning" && !supervising) {
      // eslint-disable-next-line no-console -- CLI warning
      console.warn(formatDiagnostic(finding));
    }
  }
  const keyErrors = keyFindings.filter((finding) => finding.severity === "error");
  if (keyErrors.length > 0) {
    throw new ProjectError(keyErrors);
  }

  // The project root is the config file's folder. The config's relative paths (roots, group roots,
  // globs) resolve against it; the working folder only decides where config discovery starts and
  // what patterns typed on the command line are relative to.
  const projectRoot = resolveProjectRoot(loadedConfigPath);

  // The cache lives under the nearest node_modules at or above the project root. The rule is the
  // project package's, so the manifest below lands where a runner looks for it.
  const cacheDir = options.cacheDir ?? resolveProjectCacheDir(projectRoot);

  // AM1006 (temporary): paths used to resolve against the working folder. Warn once per run.
  const rootShifts = findRootShifts(executorConfig, cwd, projectRoot);
  const rootShiftWarning = rootShiftDiagnostic(rootShifts, cwd, projectRoot, loadedConfigPath);
  if (rootShiftWarning && !supervising) {
    // eslint-disable-next-line no-console -- CLI warning
    console.warn(formatDiagnostic(rootShiftWarning));
  }

  if (supervising) {
    return runWatch({
      options,
      cwd,
      projectRoot,
      configPath: loadedConfigPath,
      cacheDir,
      builderOutDir: executorConfig.builder?.outDir,
      formatSpecs,
    });
  }

  // The preflight (D-46): load the project with its step definitions, resolve and plan it in this
  // process, and print what is wrong before any service starts or runner spawns. A config, selection or
  // load error stops here (exit code 2, or 3); step findings print and the run continues; `--strict`
  // stops on any of them (exit code 4). A dry run is itself a check, so it skips this.
  // Its model, with every definition the files registered, is what the manifest below records (D-53).
  let preflightModel: Awaited<ReturnType<typeof runPreflight>>["model"];
  let watchContext: WatchContext | undefined;
  if (preflightEnabled(options.preflight) && !options.dryRun) {
    const preflight = await runPreflight({
      cwd,
      projectRoot,
      config,
      configPath: loadedConfigPath,
      cacheDir,
      effectiveTags: typeof tagExpression === "string" ? tagExpression : undefined,
      environment: options.environment,
      tags: options.tags,
      noExclude: options.noExclude,
      groups: options.groups,
      modules: options.modules,
      patterns: options.patterns,
      strict: options.strict,
      verbose: options.verbose,
    });
    preflightModel = preflight.model;
    watchContext = preflight.context;
  }

  const hasModuleSelection = (options.groups?.length ?? 0) > 0 || (options.modules?.length ?? 0) > 0;
  const hasExplicitPatterns = (options.patterns?.length ?? 0) > 0;
  const hasConfiguredGroups =
    !!executorConfig.modules?.groups && Object.keys(executorConfig.modules.groups).length > 0;
  const hasRelativeFeatureRoots = (executorConfig.modules?.relativeRoots?.features?.length ?? 0) > 0;

  let selectedFeatureUris: readonly string[] | undefined;
  if (hasModuleSelection && !hasExplicitPatterns && hasConfiguredGroups && !hasRelativeFeatureRoots) {
    let selectionModel = preflightModel;
    if (!selectionModel && typeof (config as { resolve?: unknown } | undefined)?.resolve === "function") {
      const loadedStatic = await loadProject({
        cwd,
        loaded: { config, path: loadedConfigPath },
        ...(typeof options.environment === "string" && options.environment.trim().length > 0
          ? { profile: options.environment.trim() }
          : {}),
        ...(typeof options.tags === "string" && options.tags.trim().length > 0
          ? { tags: options.tags.trim() }
          : {}),
        ...(options.noExclude ? { noExclude: true } : {}),
        ...(options.groups && options.groups.length > 0 ? { groups: options.groups } : {}),
        ...(options.modules && options.modules.length > 0 ? { modules: options.modules } : {}),
        definitions: false,
        fingerprints: false,
        strict: options.strict === true,
      });
      selectionModel = resolveLoadedProject(loadedStatic, {
        ...(options.groups && options.groups.length > 0 ? { groups: options.groups } : {}),
        ...(options.modules && options.modules.length > 0 ? { modules: options.modules } : {}),
      });
      const selectionErrors = selectionModel.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
      if (selectionErrors.length > 0) {
        throw new ProjectError(selectionErrors);
      }
      for (const warning of selectionModel.diagnostics) {
        if (warning.severity === "warning" && warning.code !== "AM1004") {
          // eslint-disable-next-line no-console -- CLI warning
          console.warn(formatDiagnostic(warning));
        }
      }
    }
    if (selectionModel) {
      const selectedNodes = new Set(selectionModel.nodes.filter((node) => node.selected).map((node) => node.id));
      selectedFeatureUris = selectionModel.features
        .filter((feature) => selectedNodes.has(feature.node))
        .map((feature) => feature.uri);
    }
  }

  // A run a watch started covers what its request reaches, not the whole selection (D-153 item 2).
  let watchSelection: Awaited<ReturnType<typeof selectForWatch>> | undefined;
  if (watchRequest !== undefined) {
    // Every run is a fresh process: what the files affected before this change is what the run before left in the cache folder.
    const watchSession = readWatchSession();
    const previous = watchContext ? await readConsumers(cacheDir, watchSession) : undefined;
    const previousEdges = watchContext ? await readImports(cacheDir, watchSession) : undefined;
    // The graph is built once per run: it places the changed files, and its edges are what the next run compares with.
    const graph = watchContext ? await buildProjectImportGraph(watchContext.model, watchContext.loaded) : undefined;
    watchSelection = await selectForWatch(
      watchRequest,
      watchContext,
      previous,
      previousEdges ? importGraphFromEdges(previousEdges) : undefined,
      graph
    );
    if (watchContext) {
      await writeConsumers(cacheDir, watchSession, consumersByFile(watchContext.model, watchContext.plan));
      if (graph !== undefined) {
        await writeImports(cacheDir, watchSession, graph.edges());
      }
    }
    if (watchSelection.line) {
      console.log(watchSelection.line);
    }
    if (watchSelection.features !== undefined) {
      const narrowed = watchSelection.features;
      selectedFeatureUris = selectedFeatureUris === undefined ? narrowed : narrowed.filter((uri) => selectedFeatureUris?.includes(uri));
    }
    if (watchSelection.nothing) {
      selectedFeatureUris = [];
      await sendReport({ ran: [], failed: [], nothing: true });
    }
  }

  if (selectedFeatureUris !== undefined && selectedFeatureUris.length === 0) {
    if (options.verbose) {
      console.log("[autometa] No feature files matched the selected groups or modules.");
    }
    return {
      success: true,
      exitCode: 0,
      total: 0,
      passed: 0,
      failed: 0,
      skipped: 0,
      pending: 0,
      inconclusive: 0,
      judgeError: 0,
      budgetExceeded: 0,
      flaky: 0,
      held: 0,
      notSelected: 0,
      durationMs: 0,
      scenarios: [],
    };
  }

  // =========================================================================
  // SMART ORCHESTRATOR: Try native runner first (vitest/jest)
  // =========================================================================
  const mode = options.mode ?? "native";
  
  if (mode !== "standalone") {
    const orchestratorResult = await orchestrate({
      cwd,
      projectRoot,
      config: executorConfig,
      // Always forward the config that was loaded, so the runner cannot discover a different one.
      configPath: loadedConfigPath,
      // A native runner reads the project from a manifest written here, once, so every worker sees the
      // profile, tag filter and selection this run resolved: with the definitions the preflight collected
      // when it ran, static otherwise (`--no-preflight`, `--dry-run`). See `prepareRunManifest`.
      prepareManifest: async () => {
        const manifest = await prepareRunManifest({
          cwd,
          projectRoot,
          config,
          configPath: loadedConfigPath,
          effectiveTags: typeof tagExpression === "string" ? tagExpression : undefined,
          ...(options.cacheDir ? { cacheDir: options.cacheDir } : {}),
          environment: options.environment,
          tags: options.tags,
          noExclude: options.noExclude,
          groups: options.groups,
          modules: options.modules,
          patterns: options.patterns,
          strict: options.strict,
          model: preflightModel,
        });
        if (options.verbose && manifest.path) {
          console.log(
            manifest.status === "user"
              ? `[autometa] Using the manifest named by AUTOMETA_MANIFEST: ${manifest.path}`
              : `[autometa] Wrote project manifest${manifest.definitions ? " with definitions" : ""}: ${manifest.path}`
          );
        }
        return manifest.status === "written" ? manifest.path : undefined;
      },
      ...(options.patterns ? { patterns: options.patterns } : {}),
      ...(options.runnerArgs ? { runnerArgs: options.runnerArgs } : {}),
      ...(options.dryRun !== undefined ? { dryRun: options.dryRun } : {}),
      ...(options.tags ? { tags: options.tags } : {}),
      ...(options.noExclude ? { noExclude: true } : {}),
      ...(options.retries !== undefined ? { retries: options.retries } : {}),
      ...(options.repeat !== undefined ? { repeat: options.repeat } : {}),
      ...(options.strict ? { strict: true } : {}),
      ...(typeof options.environment === "string" && options.environment.trim().length > 0
        ? { environment: options.environment }
        : {}),
      ...(options.watch !== undefined ? { watch: options.watch } : {}),
      ...(options.verbose !== undefined ? { verbose: options.verbose } : {}),
      groups: options.groups,
      modules: options.modules,
      ...(selectedFeatureUris !== undefined ? { selectedFeatures: selectedFeatureUris } : {}),
    });

    // If a native runner was used (vitest/jest), return its result
    if (orchestratorResult.runner !== "default") {
      for (const spec of formatSpecs) {
        warnMessagesOutput(
          `--format ${spec.format} writes nothing under the "${orchestratorResult.runner}" runner, so "${spec.path}" was not written. ` +
            `Add --standalone to run with the built-in runtime.`
        );
      }
      // AM3504: the worker count is the standalone runtime's. `test.workers` is ignored without a word (a project may keep one
      // config for two runners); the flag and the variable are typed on purpose, so they get one warning.
      if (workersAsked) {
        warnWorkersIgnored(orchestratorResult.runner, options.workers !== undefined ? "--workers" : WORKERS_ENV_VAR);
      }
      return {
        success: orchestratorResult.success,
        exitCode: orchestratorResult.exitCode,
        total: 0, // Native runner handles its own reporting
        passed: 0,
        failed: 0,
        skipped: 0,
        pending: 0,
        inconclusive: 0,
        judgeError: 0,
        budgetExceeded: 0,
        flaky: 0,
        held: 0,
        notSelected: 0,
        durationMs: 0,
        scenarios: [],
      };
    }

    // The config names no host runner (none, or "standalone") - fall through to the built-in runtime
    if (options.verbose) {
      console.log("[autometa] Using standalone runtime");
    }
  }

  // =========================================================================
  // STANDALONE RUNTIME: Built-in CLI execution
  // =========================================================================
  const moreThanOne = workersSetting.workers > 1;

  // A rejection or an error that nothing handles, from the first file the plan loads until the run is reported, fails the
  // run (AM5003) instead of ending the process.
  let currentScenario: (() => string | undefined) | undefined;
  const late = watchLateErrors({ projectRoot, during: () => currentScenario?.() });
  try {
    // Two halves (D-144): the plan registers every feature, and executing it runs them in this process, or in workers.
    const plan = await planStandaloneRun({
      cwd,
      projectRoot,
      cacheDir,
      config,
      configPath: loadedConfigPath,
      executorConfig,
      environment: resolved.environment,
      patterns: options.patterns,
      selectedFeatureUris,
      groups: options.groups,
      modules: options.modules,
      dryRun: options.dryRun,
      write: options.write,
      retries: options.retries,
      retriesAllowed: retriesSetting.retries,
      repeat: options.repeat,
      strict: options.strict,
      model: preflightModel,
      verbose: options.verbose,
      ciGroups: options.ciGroups,
    });
    currentScenario = plan.currentScenario;
    // A rerun of a watch says which feature files failed. Scenario views are built from the events of this process, so a feature
    // that ran in a worker is not seen: a failed run with no feature to blame is all of the features that ran (see `reportOf`).
    const watched = watchRequest !== undefined ? collectFailedFeatures(projectRoot) : undefined;

    // Never more workers than feature files that run in one, and a dry run runs no step: both stay in this process (D-144 item 6).
    const runnable = plan.features.filter((feature) => feature.failure === undefined).length;
    const workers = moreThanOne && !options.dryRun ? Math.min(workersSetting.workers, runnable) : 1;
    let summary: RuntimeSummary;
    // The workers that are forked: fewer than asked for when the run has fewer files that are not serial (D-146).
    const forked = workers > 1 ? workersToFork(plan, workers) : 1;
    try {
      if (workers > 1) {
        if (options.verbose) {
          console.log(`[autometa] Running ${runnable} feature files on ${forked} ${forked === 1 ? "worker" : "workers"}`);
        }
        summary = await runWithWorkers({
          plan,
          workers,
          cwd,
          projectRoot,
          cacheDir,
          environment: resolved.environment,
          executorConfig,
          redactNames,
          formatSpecs,
          // What ran in a worker is seen here only as the views the workers send: the watch report reads its failures from them.
          ...(watched ? { onScenario: watched.record } : {}),
          retries: options.retries,
          repeat: options.repeat,
          strict: options.strict,
          write: options.write,
          late,
          onWorkerReady: (worker, startupMs) => {
            if (options.verbose) {
              console.log(`[autometa] Worker ${worker} ready in ${startupMs} ms`);
            }
          },
        });
      } else {
        summary = await executeStandalonePlan(plan, {
          cwd,
          projectRoot,
          formatSpecs,
          dryRun: options.dryRun,
          environment: resolved.environment,
          late,
        });
      }
    } finally {
      watched?.stop();
    }
    logSummary(summary, resolved.environment, summaryFormatter, forked);
    if (watched) {
      const ran = plan.featureFiles.map((file) => toRelative(projectRoot, file));
      await sendReport(reportOf({ ran, failed: watched.failed, failures: plan.failures, summary }));
    }

    // A run that was stopped with Ctrl-C reports what it ran, and exits 130.
    const result = summary.aborted ? { ...summary, exitCode: INTERRUPTED_EXIT_CODE } : summary;
    standaloneRoots.set(result, projectRoot);
    return result;
  } finally {
    // Spans from after the last feature ended (a run hook's requests).
    await flushTracing();
    late.close();
  }
}

/** The project root of each result a standalone run returned, for the command that owns its process. */
const standaloneRoots = new WeakMap<RunCommandResult, string>();

function logSummary(
  summary: RuntimeSummary,
  environment: string,
  formatter: SummaryFormatter,
  workers = 1
): void {
  // eslint-disable-next-line no-console -- CLI summary output
  console.log(formatter(summary, { environment, ...(workers > 1 ? { workers } : {}) }));
  // After the summary line, whatever formatter wrote it: a failed hook is not in the counts.
  for (const line of formatQuarantine(summary)) {
    // eslint-disable-next-line no-console -- CLI summary output
    console.log(line);
  }
  for (const line of formatHookFailures(summary)) {
    // eslint-disable-next-line no-console -- CLI summary output
    console.log(line);
  }
  for (const line of formatWorkerFailures(summary)) {
    // eslint-disable-next-line no-console -- CLI summary output
    console.log(line);
  }
  for (const line of formatLateFailures(summary)) {
    // eslint-disable-next-line no-console -- CLI summary output
    console.log(line);
  }
  if (summary.aborted) {
    // eslint-disable-next-line no-console -- CLI summary output
    console.log("Interrupted: the run was stopped with Ctrl-C; what had run is reported above.");
  }
}

/** The code of a worker count asked for under a runner that is not the standalone runtime. */
const WORKERS_IGNORED_CODE = "AM3504";

/** AM3504: a worker count was asked for, and the runner that runs the project is not the standalone runtime. */
function warnWorkersIgnored(runner: string, source: string): void {
  // eslint-disable-next-line no-console -- CLI warning
  console.warn(
    `${WORKERS_IGNORED_CODE} warning: ${source} sets the standalone runtime's workers, so it does nothing under the "${runner}" runner. ` +
      `Pass the runner's own option after --, or add --standalone to run with the built-in runtime.`
  );
}
