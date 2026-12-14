import { dirname, isAbsolute, resolve as resolvePath } from "node:path";

import { Command, InvalidArgumentError } from "commander";
import { loadEnvPool, registerEnvironmentSecrets, registerPoolSecrets } from "@autometa/env";
import type { LoggingConfig } from "@autometa/config";
import type { ViewLocation } from "@autometa/messages/view";
import { HTTP, createLoggingPlugin, type HTTPLogEvent } from "@autometa/http";
import {
  FEATURE_FALLBACK_GLOB,
  ProjectError,
  checkUnknownKeys,
  createTagMatcher,
  describeTagExpressionSource,
  formatDiagnostic,
  loadProject,
  resolveLoadedProject,
  resolveProjectCacheDir,
  resolveProjectRoot,
  toGlobPatterns,
  toRelative,
} from "@autometa/project";

import {
  createCliRuntime,
  type RuntimeOptions,
} from "../runtime/cli-runtime";
import { expandFilePatterns } from "../utils/glob";
import { registerFeatures } from "../runtime/standalone-features";
import { loadExecutorConfig } from "../loaders/config";
import { describeHookFailure, formatHookFailures, formatQuarantine, formatSummary } from "../utils/formatter";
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
import { orchestrate } from "../orchestrator";
import { PREFLIGHT_ENV_VAR, preflightEnabled, runPreflight } from "../preflight";
import { missingFeaturePaths, prepareRunManifest } from "../utils/project-manifest";
import { reportCommandError } from "../utils/report-command-error";
import { findRootShifts, rootShiftDiagnostic } from "../utils/root-transition";
import {
  buildCatalogue,
  parseFormatSpecs,
  startMessagesOutput,
  warnMessagesOutput,
} from "../utils/messages-output";

export { AM1109, LOAD_ERROR_EXIT_CODE, StepLoadError } from "../runtime/step-load-error";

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
   * How many times a scenario that fails is run again (`--retries`). Overrides `test.retries` and `AUTOMETA_RETRIES`. A scenario
   * that passes on a retry is flaky. Needs `test.timeout` (AM1022).
   */
  readonly retries?: number;
  /**
   * How many times each scenario is run (`--repeat`). Overrides `test.repeat` and `AUTOMETA_REPEAT`. Every repetition must
   * pass. Needs `test.timeout` when above 1 (AM1022).
   */
  readonly repeat?: number;
  readonly watch?: boolean;
  readonly verbose?: boolean;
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
   * - "native": Use vitest/jest if configured (default behavior)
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

function normalizeGlobLikePath(input: string): string {
  return input.replace(/\\/g, "/").replace(/^\.\//u, "");
}

function patternIsUnderRoot(pattern: string, root: string): boolean {
  const p = normalizeGlobLikePath(pattern);
  const r = normalizeGlobLikePath(root).replace(/\/+$/u, "");
  if (!r) {
    return false;
  }
  return p === r || p.startsWith(`${r}/`);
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

function collectRepeatedString(value: string, previous: string[]): string[] {
  return [...previous, value];
}

export function registerRunCommand(program: Command): Command {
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
      "-f, --format <format>",
      "Write an extra output: messages[:path] writes the run as Cucumber Messages (NDJSON), by default to reports/run.ndjson. Standalone runtime only",
      collectRepeatedString,
      [] as string[]
    )
    .option("--watch", "Run in watch mode (vitest/jest only)")
    .option("--verbose", "Show detailed output including runner detection")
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
        retries?: number;
        repeat?: number;
        watch?: boolean;
        verbose?: boolean;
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
          ...(typeof flags?.retries === "number" ? { retries: flags.retries } : {}),
          ...(typeof flags?.repeat === "number" ? { repeat: flags.repeat } : {}),
          ...(typeof flags?.watch === "boolean" ? { watch: flags.watch } : {}),
          ...(typeof flags?.verbose === "boolean" ? { verbose: flags.verbose } : {}),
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
      } catch (error) {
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
  const { resolved, config, filePath: loadedConfigPath } = await loadExecutorConfig(cwd, {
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
  });
  const executorConfig = resolved.config;
  // The variables the config lists in reporting.redact (D-96 item 3), read from the run's env pool: its .env layers and
  // the process environment. The names come from config, so they register here, once it is loaded.
  const redactNames = executorConfig.reporting?.redact ?? [];
  if (redactNames.length > 0) {
    registerPoolSecrets(redactNames, loadEnvPool({ root: dirname(loadedConfigPath), environment: resolved.environment }));
  }

  // AM1206: an expression that does not parse stops the run here, whatever runner follows, with
  // exit code 2. The source is `--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` or the config.
  const tagExpression = executorConfig.test?.tagFilter;
  if (typeof tagExpression === "string" && tagExpression.trim().length > 0) {
    createTagMatcher(
      tagExpression,
      describeTagExpressionSource(tagExpression, options.tags ? { explicit: options.tags } : {})
    );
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

  // AM1012: an unsupported or empty --format stops the run here, whatever runner follows.
  const formatSpecs = parseFormatSpecs(options.formats ?? []);

  // AM1004: keys the schema would silently drop. Warnings print and the run goes on; errors stop
  // it with exit code 2 (a likely misspelling, or any unknown key under --strict).
  const keyFindings = checkUnknownKeys(config, {
    strict: options.strict === true,
    configPath: loadedConfigPath,
  });
  for (const finding of keyFindings) {
    if (finding.severity === "warning") {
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
  if (rootShiftWarning) {
    // eslint-disable-next-line no-console -- CLI warning
    console.warn(formatDiagnostic(rootShiftWarning));
  }

  // The preflight (D-46): load the project with its step definitions, resolve and plan it in this
  // process, and print what is wrong before any service starts or runner spawns. A config, selection or
  // load error stops here (exit code 2, or 3); step findings print and the run continues; `--strict`
  // stops on any of them (exit code 4). A dry run is itself a check, so it skips this.
  // Its model, with every definition the files registered, is what the manifest below records (D-53).
  let preflightModel: Awaited<ReturnType<typeof runPreflight>>["model"];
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
      groups: options.groups,
      modules: options.modules,
      patterns: options.patterns,
      strict: options.strict,
      verbose: options.verbose,
    });
    preflightModel = preflight.model;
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
        durationMs: 0,
        scenarios: [],
      };
    }

    // Native runner not available or not configured - fall through to standalone
    if (options.verbose) {
      console.log("[autometa] Using standalone runtime");
    }
  }

  // =========================================================================
  // STANDALONE RUNTIME: Built-in CLI execution
  // =========================================================================
  // Where each step definition is, once the features are registered: the report names it when a failure has no frame of
  // the project's (a step that timed out).
  const definitionLocations = new Map<string, ViewLocation>();
  const terminalLogs = executorConfig.reporting?.terminal?.logs;
  const runtimeOptions: RuntimeOptions = {
    ...(typeof options.dryRun === "boolean" ? { dryRun: options.dryRun } : {}),
    ...(options.write ? { write: options.write } : {}),
    root: projectRoot,
    definitions: (id) => definitionLocations.get(id),
    terminal: {
      ...(terminalLogs ? { logs: terminalLogs } : {}),
      ...(retriesSetting.retries > 0 ? { attemptsAllowed: retriesSetting.retries + 1 } : {}),
    },
  };
  const { runtime, execute } = createCliRuntime(runtimeOptions);
  configureHttpLogging(executorConfig.logging);

  if (hasExplicitPatterns && hasModuleSelection) {
    const patterns = [...(options.patterns ?? [])];

    const shouldWarn = (() => {
      const groups = executorConfig.modules?.groups;
      if (!groups) {
        return true;
      }

      // If groups were explicitly selected and we can determine group roots, only warn
      // when the provided patterns clearly extend beyond the allowed group roots.
      if ((options.groups?.length ?? 0) > 0) {
        const allowedGroups = new Set(options.groups);
        const allowedRoots = Object.entries(groups)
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

  const patternSource = (() => {
    if (hasExplicitPatterns) {
      return [...(options.patterns ?? [])];
    }

    const roots = [...executorConfig.roots.features];

    // When the user opts into module selection (-g/-m), the expectation is typically
    // "run the selected modules" rather than "run everything including hoisted/root features".
    // So we narrow default feature discovery to module group roots.
    if (hasModuleSelection && executorConfig.modules?.groups) {
      const allowedGroups = (options.groups?.length ?? 0) > 0
        ? new Set(options.groups)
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
    selectedFeatureUris !== undefined
      ? selectedFeatureUris.map((uri) => resolvePath(projectRoot, uri))
      : (
          await expandFilePatterns(featurePatterns, hasExplicitPatterns ? cwd : projectRoot)
        ).filter((file) => file.toLowerCase().endsWith(".feature"));

  if (featureFiles.length === 0) {
    throw new Error(
      `No feature files found for patterns: ${patternSource.map((pattern) => `"${pattern}"`).join(", ")}`
    );
  }

  const { plans: featurePlans, failures: featureFailures } = await registerFeatures({
    cwd,
    projectRoot,
    cacheDir,
    config,
    configPath: loadedConfigPath,
    executorConfig,
    environment: resolved.environment,
    featureFiles,
    groups: options.groups,
    modules: options.modules,
    runtime,
    ...(options.dryRun !== undefined ? { dryRun: options.dryRun } : {}),
    ...(options.retries !== undefined ? { retries: options.retries } : {}),
    ...(options.repeat !== undefined ? { repeat: options.repeat } : {}),
    ...(options.strict ? { strict: true } : {}),
    ...(preflightModel ? { model: preflightModel } : {}),
  });

  for (const plan of featurePlans) {
    for (const step of plan.stepsById.values()) {
      if (step.source?.file !== undefined && step.source.line !== undefined) {
        definitionLocations.set(step.id, {
          file: step.source.file,
          line: step.source.line,
          ...(step.source.column !== undefined ? { column: step.source.column } : {}),
        });
      }
    }
  }

  // The stream starts after registration, when every definition and feature is known, and ends
  // after the run. A dry run runs no scenarios, so it writes none.
  const messagesSpec = formatSpecs[0];
  if (messagesSpec && options.dryRun) {
    warnMessagesOutput(`--format ${messagesSpec.format} writes nothing in a dry run, so "${messagesSpec.path}" was not written.`);
  }
  const messagesOutput =
    messagesSpec && !options.dryRun
      ? startMessagesOutput({
          spec: messagesSpec,
          cwd,
          projectRoot,
          features: featureFiles.map((file) => toRelative(projectRoot, file)),
          catalogue: buildCatalogue(featurePlans, (file) => toRelative(projectRoot, file)),
          ...(featureFailures && featureFailures.length > 0 ? { featureFailures } : {}),
        })
      : undefined;

  let executed: RuntimeSummary;
  try {
    executed = await execute();
  } catch (error) {
    messagesOutput?.finish({ success: false });
    throw error;
  }
  // The call sites of the hooks that failed are absolute where the executor wrote them; people read them from the project root.
  const summary = withProjectRelativeHooks(executed, projectRoot);
  // A run that fails only because an After hook did has no failed scenario to say so: the end of the stream says it.
  const hookFailureMessage = (summary.hookFailures ?? [])
    .map((failure) => `${describeHookFailure(failure)} failed: ${failure.error.message}`)
    .join("\n");
  messagesOutput?.finish({ success: summary.success, ...(hookFailureMessage ? { message: hookFailureMessage } : {}) });
  logSummary(summary, resolved.environment, summaryFormatter);

  return summary;
}

/** `file:line:column` of a hook as the executor reports it, as `file:line` from the project root, with forward slashes. */
function withProjectRelativeHooks(summary: RuntimeSummary, projectRoot: string): RuntimeSummary {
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

function logSummary(
  summary: RuntimeSummary,
  environment: string,
  formatter: SummaryFormatter
): void {
  // eslint-disable-next-line no-console -- CLI summary output
  console.log(formatter(summary, { environment }));
  // After the summary line, whatever formatter wrote it: a failed hook is not in the counts.
  for (const line of formatQuarantine(summary)) {
    // eslint-disable-next-line no-console -- CLI summary output
    console.log(line);
  }
  for (const line of formatHookFailures(summary)) {
    // eslint-disable-next-line no-console -- CLI summary output
    console.log(line);
  }
}

function configureHttpLogging(logging: LoggingConfig | undefined): void {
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
    return url;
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
