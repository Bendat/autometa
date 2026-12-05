import { promises as fs } from "node:fs";
import { extname, relative, resolve as resolvePath } from "node:path";
import { pathToFileURL } from "node:url";

import { Command } from "commander";
import type { ExecutorConfig, LoggingConfig } from "@autometa/config";
import { AutomationError } from "@autometa/errors";
import { HTTP, createLoggingPlugin, type HTTPLogEvent } from "@autometa/http";
import { CucumberRunner, STEPS_ENVIRONMENT_META } from "@autometa/runner";
import type { GlobalWorld, RunnerStepsSurface } from "@autometa/runner";
import { parseGherkin, type SimpleFeature, type SimpleRule } from "@autometa/gherkin";
import {
  AM1002,
  ProjectError,
  checkUnknownKeys,
  createTagMatcher,
  describeTagExpressionSource,
  formatDiagnostic,
  resolveProjectCacheDir,
  resolveProjectRoot,
} from "@autometa/project";
import {
  createScopeIndex,
  hasGlobMagic,
  nodeForFeature,
  nodeForFile,
  visibleSteps as scopeVisibleSteps,
  type NodeScope,
  type ScopeIndex,
} from "@autometa/project/pure";
import type { ScopePlan, ScopeNode } from "@autometa/scopes";

import { compileModules } from "../compiler/module-compiler";
import {
  createCliRuntime,
  type RuntimeOptions,
} from "../runtime/cli-runtime";
import { expandFilePatterns } from "../utils/glob";
import { loadExecutorConfig } from "../loaders/config";
import { formatSummary } from "../utils/formatter";
import { splitPatternsAndRunnerArgs } from "../utils/handover";
import type { SummaryFormatter } from "../runtime/types";
import type { RuntimeReporter } from "../utils/reporter";
import type { RuntimeSummary } from "../runtime/types";
import { orchestrate } from "../orchestrator";
import { prepareRunManifest } from "../utils/project-manifest";
import { findRootShifts, rootShiftDiagnostic } from "../utils/root-transition";
import {
  buildCatalogue,
  parseFormatSpecs,
  startMessagesOutput,
  warnMessagesOutput,
} from "../utils/messages-output";

/** Exit code for a step or support file that throws (or fails to compile) while loading. */
export const LOAD_ERROR_EXIT_CODE = 3;

/** The diagnostic code for a step or support file that fails to load. See the error-code registry. */
export const AM1109 = "AM1109";

/**
 * Thrown when the standalone runtime cannot load the step and support files. It carries `AM1109`
 * and exit code 3. The message names the files being loaded, because the failure can come from a
 * bundle and a thrown string has no stack to say which file it was.
 */
export class StepLoadError extends AutomationError {
  readonly code = AM1109;
  readonly exitCode = LOAD_ERROR_EXIT_CODE;
  readonly files: readonly string[];

  constructor(cause: unknown, files: readonly string[] = []) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    const shown = files.slice(0, 5).map((file) => `"${file}"`).join(", ");
    const where =
      files.length === 0
        ? ""
        : ` while loading ${shown}${files.length > 5 ? ` and ${files.length - 5} more` : ""}`;
    super(`${AM1109} error: A step or support file failed to load${where}: ${reason}`, { cause });
    this.name = "StepLoadError";
    this.files = files;
  }
}

const exitCodeOf = (error: unknown): number | undefined => {
  if (error && typeof error === "object" && "exitCode" in error) {
    const code = (error as { exitCode: unknown }).exitCode;
    return typeof code === "number" && Number.isInteger(code) ? code : undefined;
  }
  return undefined;
};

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
   */
  readonly strict?: boolean;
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
  readonly watch?: boolean;
  readonly verbose?: boolean;
  readonly reporters?: readonly RuntimeReporter[];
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

const STEP_FILE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"]);
const STEP_FALLBACK_GLOB = "**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}";
const FEATURE_FALLBACK_GLOB = "**/*.feature";
const ROOT_LOAD_ORDER = ["parameterTypes", "support", "hooks", "app"];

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

function collectRepeatedString(value: string, previous: string[]): string[] {
  return [...previous, value];
}

export function registerRunCommand(program: Command): Command {
  return program
    .command("run")
    .description("Execute Autometa feature files")
    .argument("[patterns...]", "Feature files or glob patterns")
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
      "Treat every unknown config key as an error (AM1004); without it only likely misspellings are errors"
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
        watch?: boolean;
        verbose?: boolean;
        standalone?: boolean;
        strict?: boolean;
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
          ...(typeof flags?.watch === "boolean" ? { watch: flags.watch } : {}),
          ...(typeof flags?.verbose === "boolean" ? { verbose: flags.verbose } : {}),
          ...(flags?.standalone ? { mode: "standalone" as const } : {}),
          ...(flags?.strict ? { strict: true } : {}),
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
        if (ProjectError.isProjectError(error)) {
          // A config problem (AM1001 and friends): print the diagnostics, not a stack trace.
          // eslint-disable-next-line no-console -- CLI error reporting
          console.error(
            error.code === AM1002 && error.cause instanceof Error && error.cause.stack
              ? `${error.message}\n${error.cause.stack}`
              : error.message
          );
          process.exitCode = error.exitCode;
          return;
        }
        const coded = exitCodeOf(error);
        if (coded !== undefined && error instanceof Error) {
          // A coded diagnostic (AM1206) or a load error: the message, not a stack trace.
          // eslint-disable-next-line no-console -- CLI error reporting
          console.error(
            error instanceof StepLoadError && error.cause instanceof Error && error.cause.stack
              ? `${error.message}\n${error.cause.stack}`
              : error.message
          );
          process.exitCode = coded;
          return;
        }
        const output =
          error instanceof Error ? error.stack ?? error.message : String(error);
        // eslint-disable-next-line no-console -- CLI error reporting
        console.error(output);
        process.exitCode = 1;
      }
    });
}

function isScenario(element: SimpleFeature["elements"][number]): boolean {
  return "steps" in element && !("exampleGroups" in element) && !("elements" in element);
}

function isScenarioOutline(element: SimpleFeature["elements"][number]): boolean {
  return "steps" in element && "exampleGroups" in element;
}

function isRule(element: SimpleFeature["elements"][number]): element is SimpleRule {
  return "elements" in element && Array.isArray(element.elements);
}

/**
 * Paths reach the pure scope rules relative to the project root, with forward slashes, so the rules
 * need no file system and give the same answer on every platform.
 */
function toProjectPath(projectRoot: string, path: string): string {
  const relativePath = relative(projectRoot, resolvePath(projectRoot, path));
  return relativePath.replace(/\\/g, "/");
}

/**
 * The scope rules' view of the config. The project root goes in too, so a group root that leaves
 * the project (`..`, `../shared`, an absolute path) is compared with the files inside it correctly.
 */
function createCliScopeIndex(config: ExecutorConfig, projectRoot: string): ScopeIndex {
  return createScopeIndex({
    root: projectRoot,
    roots: { features: config.roots.features },
    ...(config.modules ? { modules: config.modules } : {}),
  });
}

/**
 * Places a feature on its node with the shared rules (file path, hoisted directory, `@scope` tag).
 * A problem the rules report as an error (AM2108), such as a directory that implies an undeclared
 * group while `hoistedFeatures.strict` is on, stops the run with exit code 2.
 */
function placeFeature(
  scopeIndex: ScopeIndex,
  projectRoot: string,
  featureAbsPath: string,
  feature: SimpleFeature
): NodeScope {
  const placed = nodeForFeature(scopeIndex, {
    uri: toProjectPath(projectRoot, featureAbsPath),
    tags: feature.tags,
  });
  const failures = placed.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  if (failures.length > 0) {
    throw new ProjectError(failures);
  }
  return placed.node;
}

function createFeatureScopePlan<World>(
  feature: SimpleFeature,
  basePlan: ScopePlan<World>,
  options: {
    readonly projectRoot: string;
    readonly scopeIndex: ScopeIndex;
    readonly featureNode: NodeScope;
  }
): ScopePlan<World> {
  // Get all steps from base plan as an array for convenience
  const allSteps = Array.from(basePlan.stepsById.values());

  // Under `stepScoping: scoped` the shared rules filter by node and rank by specificity. Equal-rank
  // definitions keep registration order (the order of `stepsById`), so the earlier-registered one
  // wins. Ids are not comparable as strings: "step-10" < "step-9".
  const visibleSteps = scopeVisibleSteps(options.scopeIndex, allSteps, options.featureNode, (definition) => {
    const file = definition.source?.file;
    return file ? toProjectPath(options.projectRoot, file) : undefined;
  });

  const scopedStepsById = options.scopeIndex.scoped
    ? (() => {
        const allowed = new Set(visibleSteps.map((step) => step.id));
        const next = new Map<string, (typeof visibleSteps)[number]>();
        for (const [id, def] of basePlan.stepsById.entries()) {
          if (allowed.has(id)) {
            next.set(id, def);
          }
        }
        return next;
      })()
    : basePlan.stepsById;

  // Create scenario and rule scope nodes
  const featureChildren: ScopeNode<World>[] = [];
  const scopesById = new Map<string, ScopeNode<World>>(basePlan.scopesById);

  for (const element of feature.elements ?? []) {
    if (isScenario(element) || isScenarioOutline(element)) {
      // Direct scenario under feature
      const scenarioScope: ScopeNode<World> = {
        id: element.id ?? element.name,
        kind: isScenarioOutline(element) ? "scenarioOutline" : "scenario",
        name: element.name,
        mode: "default",
        tags: element.tags ?? [],
        steps: visibleSteps,
        hooks: [],
        children: [],
        pending: false,
      };
      featureChildren.push(scenarioScope);
      scopesById.set(scenarioScope.id, scenarioScope);
    } else if (isRule(element)) {
      // Rule with child scenarios
      const ruleChildren: ScopeNode<World>[] = [];
      
      for (const ruleElement of element.elements ?? []) {
        if (isScenario(ruleElement) || isScenarioOutline(ruleElement)) {
          const scenarioScope: ScopeNode<World> = {
            id: ruleElement.id ?? ruleElement.name,
            kind: isScenarioOutline(ruleElement) ? "scenarioOutline" : "scenario",
            name: ruleElement.name,
            mode: "default",
            tags: ruleElement.tags ?? [],
            steps: visibleSteps,
            hooks: [],
            children: [],
            pending: false,
          };
          ruleChildren.push(scenarioScope);
          scopesById.set(scenarioScope.id, scenarioScope);
        }
      }
      
      const ruleScope: ScopeNode<World> = {
        id: element.id ?? element.name,
        kind: "rule",
        name: element.name,
        mode: "default",
        tags: element.tags ?? [],
        steps: visibleSteps,
        hooks: [],
        children: ruleChildren,
        pending: false,
      };
      featureChildren.push(ruleScope);
      scopesById.set(ruleScope.id, ruleScope);
    }
  }

  // Create a feature scope node with scenario and rule children
  const featureScope: ScopeNode<World> = {
    id: feature.uri ?? feature.name,
    kind: "feature",
    name: feature.name,
    mode: "default",
    tags: feature.tags ?? [],
    steps: visibleSteps,
    hooks: [],
    children: featureChildren,
    pending: false,
  };

  // Add feature scope as a child of the existing root scope
  const existingRoot = basePlan.root;
  const updatedRoot: ScopeNode<World> = {
    ...existingRoot,
    children: [...existingRoot.children, featureScope],
  };

  // Add feature to the scopes map
  scopesById.set(featureScope.id, featureScope);
  scopesById.set(updatedRoot.id, updatedRoot);

  // Return a new scope plan with the updated hierarchy
  const scopePlan: ScopePlan<World> = {
    root: updatedRoot,
    stepsById: scopedStepsById,
    hooksById: basePlan.hooksById,
    scopesById,
  };

  if (basePlan.worldFactory) {
    (scopePlan as { worldFactory?: typeof basePlan.worldFactory }).worldFactory = basePlan.worldFactory;
  }

  if (basePlan.parameterRegistry) {
    (scopePlan as { parameterRegistry?: typeof basePlan.parameterRegistry }).parameterRegistry = basePlan.parameterRegistry;
  }

  return scopePlan;
}

export async function runFeatures(options: RunCommandOptions = {}): Promise<RunCommandResult> {
  const cwd = options.cwd ?? process.cwd();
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

  // AM1206: an expression that does not parse stops the run here, whatever runner follows, with
  // exit code 2. The source is `--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` or the config.
  const tagExpression = executorConfig.test?.tagFilter;
  if (typeof tagExpression === "string" && tagExpression.trim().length > 0) {
    createTagMatcher(
      tagExpression,
      describeTagExpressionSource(tagExpression, options.tags ? { explicit: options.tags } : {})
    );
  }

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
      // A native runner reads the project from a static manifest written here, once, so every worker
      // sees the profile, tag filter and selection this run resolved. See `prepareRunManifest`.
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
        });
        if (options.verbose && manifest.path) {
          console.log(
            manifest.status === "user"
              ? `[autometa] Using the manifest named by AUTOMETA_MANIFEST: ${manifest.path}`
              : `[autometa] Wrote project manifest: ${manifest.path}`
          );
        }
        return manifest.status === "written" ? manifest.path : undefined;
      },
      ...(options.patterns ? { patterns: options.patterns } : {}),
      ...(options.runnerArgs ? { runnerArgs: options.runnerArgs } : {}),
      ...(options.dryRun !== undefined ? { dryRun: options.dryRun } : {}),
      ...(options.tags ? { tags: options.tags } : {}),
      ...(typeof options.environment === "string" && options.environment.trim().length > 0
        ? { environment: options.environment }
        : {}),
      ...(options.watch !== undefined ? { watch: options.watch } : {}),
      ...(options.verbose !== undefined ? { verbose: options.verbose } : {}),
      groups: options.groups,
      modules: options.modules,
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
  const hierarchicalBufferOutput = executorConfig.reporting?.hierarchical?.bufferOutput;
  const reporterOptions: RuntimeOptions["reporter"] | undefined =
    hierarchicalBufferOutput !== undefined
      ? { hierarchical: { bufferOutput: hierarchicalBufferOutput } }
      : undefined;
  const runtimeOptions: RuntimeOptions = {
    ...(typeof options.dryRun === "boolean" ? { dryRun: options.dryRun } : {}),
    ...(options.reporters ? { reporters: options.reporters } : {}),
    ...(reporterOptions ? { reporter: reporterOptions } : {}),
  };
  const { runtime, hookLogger, execute } = createCliRuntime(runtimeOptions);
  configureHttpLogging(executorConfig.logging);

  const hasModuleSelection = (options.groups?.length ?? 0) > 0 || (options.modules?.length ?? 0) > 0;
  const hasExplicitPatterns = (options.patterns?.length ?? 0) > 0;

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

  const featurePatterns = buildPatterns(patternSource, FEATURE_FALLBACK_GLOB);
  // Patterns typed on the command line are relative to the working folder; patterns from the
  // config are relative to the project root.
  const featureFiles = (
    await expandFilePatterns(featurePatterns, hasExplicitPatterns ? cwd : projectRoot)
  ).filter((file) =>
    file.toLowerCase().endsWith(".feature")
  );

  if (featureFiles.length === 0) {
    throw new Error(
      `No feature files found for patterns: ${patternSource.map((pattern) => `"${pattern}"`).join(", ")}`
    );
  }

  const builder = CucumberRunner.builder<GlobalWorld>();
  let stepsEnvironments: readonly RunnerStepsSurface<GlobalWorld>[] = [builder.steps()];

  const modulePlan = await createModulePlan(executorConfig, projectRoot);
  const compileOptions: Parameters<typeof compileModules>[1] = executorConfig.builder
    ? { cwd: projectRoot, cacheDir, builder: executorConfig.builder }
    : { cwd: projectRoot, cacheDir };
  // A step or support file that fails to compile or throws while it loads is a load error (3).
  try {
    const compileResult = await compileModules(modulePlan.orderedFiles, compileOptions);

    if (modulePlan.orderedFiles.length > 0) {
      const imported = await import(pathToFileURL(compileResult.bundlePath).href);
      const loaded = collectStepsEnvironments(imported);
      if (loaded.length > 0) {
        stepsEnvironments = loaded;
      }
    }
  } catch (error) {
    throw new StepLoadError(
      error,
      modulePlan.orderedFiles.map((file) => relative(projectRoot, file) || file)
    );
  }

  const scopeIndex = createCliScopeIndex(executorConfig, projectRoot);
  const environmentIndex = indexStepsEnvironments(stepsEnvironments, projectRoot, scopeIndex);

  // The executor reads AUTOMETA_DRY_RUN while registering feature plans. Scope it to registration
  // so a standalone dry run does not leak the flag into the caller's process.
  const previousDryRun = process.env.AUTOMETA_DRY_RUN;
  if (options.dryRun) {
    process.env.AUTOMETA_DRY_RUN = "1";
  }
  try {
    for (const featurePath of featureFiles) {
      const feature = await readFeatureFile(featurePath, projectRoot);
      const featureAbsPath = resolvePath(projectRoot, featurePath);
      const featureNode = placeFeature(scopeIndex, projectRoot, featureAbsPath, feature);
      const selectedStepsEnvironment = resolveFeatureStepsEnvironment(featureNode, environmentIndex);

      // Keep legacy compatibility for any code that relies on CucumberRunner.steps().
      CucumberRunner.setSteps(selectedStepsEnvironment);

      const basePlan = selectedStepsEnvironment.getPlan();
      const scopePlan = createFeatureScopePlan(feature, basePlan, {
        projectRoot,
        scopeIndex,
        featureNode,
      });
      const coordinated = selectedStepsEnvironment.coordinateFeature({
        feature,
        plan: scopePlan,
        config: executorConfig,
        runtime,
        hookLogger,
      });
      coordinated.register(runtime);
    }
  } finally {
    if (previousDryRun === undefined) {
      delete process.env.AUTOMETA_DRY_RUN;
    } else {
      process.env.AUTOMETA_DRY_RUN = previousDryRun;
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
          features: featureFiles.map((file) => toProjectPath(projectRoot, file)),
          catalogue: buildCatalogue(stepsEnvironments, (file) => toProjectPath(projectRoot, file)),
        })
      : undefined;

  let summary: RuntimeSummary;
  try {
    summary = await execute();
  } catch (error) {
    messagesOutput?.finish({ success: false });
    throw error;
  }
  messagesOutput?.finish({ success: summary.success });
  logSummary(summary, resolved.environment, summaryFormatter);

  return summary;
}

type ModuleLike = Record<string, unknown>;

function collectStepsEnvironments(imported: unknown): readonly RunnerStepsSurface<GlobalWorld>[] {
  const candidates = collectCandidateModules(imported);
  const environments = new Set<RunnerStepsSurface<GlobalWorld>>();
  for (const candidate of candidates) {
    const extracted = extractStepsEnvironments(candidate);
    for (const env of extracted) {
      environments.add(env);
    }
  }
  return Array.from(environments);
}

function collectCandidateModules(imported: unknown): readonly ModuleLike[] {
  if (!imported || typeof imported !== "object") {
    return [];
  }

  const record = imported as ModuleLike;
  const modules = new Set<ModuleLike>();
  modules.add(record);

  const exportedModules = record.modules;
  if (Array.isArray(exportedModules)) {
    for (const entry of exportedModules) {
      if (entry && typeof entry === "object") {
        modules.add(entry as ModuleLike);
      }
    }
  }

  const defaultExport = record.default;
  if (Array.isArray(defaultExport)) {
    for (const entry of defaultExport) {
      if (entry && typeof entry === "object") {
        modules.add(entry as ModuleLike);
      }
    }
  } else if (defaultExport && typeof defaultExport === "object") {
    modules.add(defaultExport as ModuleLike);
  }

  return Array.from(modules);
}

function extractStepsEnvironments(candidate: ModuleLike): readonly RunnerStepsSurface<GlobalWorld>[] {
  const environments: RunnerStepsSurface<GlobalWorld>[] = [];

  if (isStepsEnvironment(candidate)) {
    environments.push(candidate);
  }

  const steps = candidate.stepsEnvironment;
  if (isStepsEnvironment(steps)) {
    environments.push(steps);
  }

  const defaultExport = candidate.default;
  if (isStepsEnvironment(defaultExport)) {
    environments.push(defaultExport);
  }

  return environments;
}

type StepsEnvironmentIndexEntry =
  | { readonly kind: "root"; readonly environment: RunnerStepsSurface<GlobalWorld> }
  | { readonly kind: "group"; readonly group: string; readonly environment: RunnerStepsSurface<GlobalWorld> };

function inferEnvironmentGroup(
  environment: RunnerStepsSurface<GlobalWorld>,
  projectRoot: string,
  scopeIndex: ScopeIndex
): { readonly kind: "root" } | { readonly kind: "group"; readonly group: string } | { readonly kind: "ambiguous" } {
  const meta = (environment as unknown as Record<PropertyKey, unknown>)[STEPS_ENVIRONMENT_META] as
    | { readonly kind?: unknown; readonly group?: unknown }
    | undefined;
  if (meta?.kind === "group" && typeof meta.group === "string" && meta.group.trim().length > 0) {
    return { kind: "group", group: meta.group };
  }
  if (meta?.kind === "root") {
    return { kind: "root" };
  }

  const plan = environment.getPlan();
  const groups = new Set<string>();

  for (const step of plan.stepsById.values()) {
    const file = step.source?.file;
    if (!file) {
      continue;
    }
    const scope = nodeForFile(scopeIndex, toProjectPath(projectRoot, file));
    if (scope.kind === "group" || scope.kind === "module") {
      groups.add(scope.group);
    }
    if (groups.size > 1) {
      return { kind: "ambiguous" };
    }
  }

  const only = Array.from(groups.values())[0];
  return only ? { kind: "group", group: only } : { kind: "root" };
}

function indexStepsEnvironments(
  environments: readonly RunnerStepsSurface<GlobalWorld>[],
  projectRoot: string,
  scopeIndex: ScopeIndex
): readonly StepsEnvironmentIndexEntry[] {
  const entries: StepsEnvironmentIndexEntry[] = [];
  for (const env of environments) {
    const inferred = inferEnvironmentGroup(env, projectRoot, scopeIndex);
    if (inferred.kind === "ambiguous") {
      continue;
    }
    entries.push(
      inferred.kind === "group"
        ? { kind: "group", group: inferred.group, environment: env }
        : { kind: "root", environment: env }
    );
  }
  return entries;
}

function resolveFeatureStepsEnvironment(
  featureScope: NodeScope,
  environments: readonly StepsEnvironmentIndexEntry[]
): RunnerStepsSurface<GlobalWorld> {
  if (featureScope.kind === "root") {
    const root = environments.find((entry) => entry.kind === "root");
    return root?.environment ?? environments[0]?.environment ?? CucumberRunner.steps<GlobalWorld>();
  }

  const group = featureScope.group;
  const match = environments.find((entry) => entry.kind === "group" && entry.group === group);
  if (match) {
    return match.environment;
  }

  const available = environments
    .filter((entry) => entry.kind === "group")
    .map((entry) => (entry as { kind: "group"; group: string }).group)
    .sort();

  throw new Error(
    `No steps environment found for group "${group}". Available groups: ${available.length > 0 ? available.join(", ") : "<none>"}`
  );
}

function isStepsEnvironment(value: unknown): value is RunnerStepsSurface<GlobalWorld> {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as ModuleLike;
  return typeof candidate.coordinateFeature === "function"
    && typeof candidate.Given === "function"
    && typeof candidate.When === "function"
    && typeof candidate.Then === "function";
}

interface ModulePlan {
  readonly orderedFiles: readonly string[];
}

async function createModulePlan(config: ExecutorConfig, cwd: string): Promise<ModulePlan> {
  const orderedFiles: string[] = [];
  const seenFiles = new Set<string>();
  const processed = new Set<string>(["features", "steps"]);
  const rootsRecord = config.roots as Record<string, readonly string[] | undefined>;

  const pushFiles = (files: readonly string[]): void => {
    for (const file of files) {
      if (seenFiles.has(file)) {
        continue;
      }
      seenFiles.add(file);
      orderedFiles.push(file);
    }
  };

  const eventFiles = await resolveRootFiles(config.events ?? [], cwd);
  if (eventFiles.length > 0) {
    pushFiles(eventFiles);
  }

  for (const key of ROOT_LOAD_ORDER) {
    const entries = rootsRecord[key];
    if (!entries || entries.length === 0) {
      processed.add(key);
      continue;
    }
    const files = await resolveRootFiles(entries, cwd);
    if (files.length > 0) {
      pushFiles(files);
    }
    processed.add(key);
  }

  for (const [key, entries] of Object.entries(rootsRecord)) {
    if (processed.has(key)) {
      continue;
    }
    if (!entries || entries.length === 0) {
      continue;
    }
    const files = await resolveRootFiles(entries, cwd);
    if (files.length > 0) {
      pushFiles(files);
    }
  }

  const stepFiles = await resolveRootFiles(config.roots.steps, cwd);
  pushFiles(stepFiles);

  return {
    orderedFiles,
  };
}

async function resolveRootFiles(entries: readonly string[], cwd: string): Promise<string[]> {
  const patterns = buildPatterns(entries, STEP_FALLBACK_GLOB);
  if (patterns.length === 0) {
    return [];
  }
  const matches = await expandFilePatterns(patterns, cwd);
  return filterCodeFiles(matches);
}
function buildPatterns(entries: readonly string[], fallbackGlob: string): string[] {
  const patterns = new Set<string>();
  for (const entry of entries) {
    const normalized = entry.trim();
    if (!normalized) {
      continue;
    }
    for (const pattern of toPatterns(normalized, fallbackGlob)) {
      patterns.add(pattern);
    }
  }
  return Array.from(patterns);
}

function toPatterns(entry: string, fallbackGlob: string): string[] {
  if (hasGlobMagic(entry) || hasFileExtension(entry)) {
    return [entry];
  }

  return [appendGlob(entry, fallbackGlob)];
}

function hasFileExtension(input: string): boolean {
  const normalized = input.replace(/\\/g, "/");
  const trimmed = normalized === "/" ? "/" : normalized.replace(/\/+$/u, "");
  if (!trimmed || trimmed === "." || trimmed === "..") {
    return false;
  }
  return Boolean(extname(trimmed));
}

function appendGlob(entry: string, glob: string): string {
  const normalized = entry.replace(/\\/g, "/");
  const trimmed = normalized === "/" ? "/" : normalized.replace(/\/+$/u, "");
  if (!trimmed || trimmed === ".") {
    return glob;
  }
  if (trimmed === "/") {
    return `/${glob}`;
  }
  return `${trimmed}/${glob}`;
}

function filterCodeFiles(files: readonly string[]): string[] {
  return files.filter((file) => {
    const lower = file.toLowerCase();
    if (lower.endsWith(".d.ts")) {
      return false;
    }
    const dotIndex = lower.lastIndexOf(".");
    if (dotIndex === -1) {
      return false;
    }
    const extension = lower.slice(dotIndex);
    return STEP_FILE_EXTENSIONS.has(extension);
  });
}

async function readFeatureFile(path: string, cwd: string): Promise<SimpleFeature> {
  const source = await fs.readFile(path, "utf8");
  const feature = parseGherkin(source);
  if (!feature.uri) {
    const relativePath = relative(cwd, path);
    const candidate = relativePath.startsWith("..") ? path : relativePath;
    // Normalize for cross-platform consistency (Windows paths may contain backslashes)
    feature.uri = candidate.replace(/\\/g, "/");
  }
  return feature;
}

function logSummary(
  summary: RuntimeSummary,
  environment: string,
  formatter: SummaryFormatter
): void {
  // eslint-disable-next-line no-console -- CLI summary output
  console.log(formatter(summary, { environment }));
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
