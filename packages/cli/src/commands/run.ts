import { promises as fs } from "node:fs";
import { dirname, extname, relative, resolve as resolvePath } from "node:path";
import { pathToFileURL } from "node:url";

import { Command } from "commander";
import type { ExecutorConfig, LoggingConfig } from "@autometa/config";
import { HTTP, createLoggingPlugin, type HTTPLogEvent } from "@autometa/http";
import { CucumberRunner, STEPS_ENVIRONMENT_META } from "@autometa/runner";
import type { GlobalWorld, RunnerStepsSurface } from "@autometa/runner";
import { parseGherkin, type SimpleFeature, type SimpleRule } from "@autometa/gherkin";
import {
  ProjectError,
  checkUnknownKeys,
  formatDiagnostic,
  resolveProjectRoot,
} from "@autometa/project";
import { orderByRankThenRegistration } from "@autometa/scopes";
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
import { resolveCliCacheDir } from "../utils/cache-dir";
import { findRootShifts, rootShiftDiagnostic } from "../utils/root-transition";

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

// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface RunCommandResult extends RuntimeSummary {}

const STEP_FILE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"]);
const STEP_FALLBACK_GLOB = "**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}";
const FEATURE_FALLBACK_GLOB = "**/*.feature";
const ROOT_LOAD_ORDER = ["parameterTypes", "support", "hooks", "app"];
const GLOB_MAGIC_CHARACTERS = new Set(["*", "?", "[", "]", "{", "}", "(", ")", "!"]);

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

function inferGlobBaseDirectory(pattern: string): string {
  const normalized = normalizeGlobLikePath(pattern).replace(/^!/u, "");
  for (let i = 0; i < normalized.length; i += 1) {
    if (!GLOB_MAGIC_CHARACTERS.has(normalized[i] ?? "")) {
      continue;
    }

    const prefix = normalized.slice(0, i);
    const lastSlash = prefix.lastIndexOf("/");
    if (lastSlash <= 0) {
      return ".";
    }
    const base = prefix.slice(0, lastSlash);
    return base || ".";
  }

  if (extname(normalized)) {
    return dirname(normalized);
  }

  return normalized || ".";
}

function inferFeatureRootDirectories(
  patterns: readonly string[] | undefined,
  cwd: string
): readonly string[] {
  if (!patterns || patterns.length === 0) {
    return [];
  }

  const roots = new Set<string>();
  for (const entry of patterns) {
    const trimmed = entry.trim();
    if (!trimmed) {
      continue;
    }

    const base = hasGlobMagic(trimmed) ? inferGlobBaseDirectory(trimmed) : trimmed;
    const resolved = resolvePath(cwd, base);
    roots.add(resolved.replace(/\/+$/u, ""));
  }

  return Array.from(roots).sort((a, b) => b.length - a.length);
}

type ModuleDeclaration =
  | string
  | { readonly name: string; readonly submodules?: readonly ModuleDeclaration[] | undefined };

interface GroupIndexEntry {
  readonly group: string;
  readonly rootAbs: string;
  readonly modulePaths: readonly (readonly string[])[];
}

type FileScope =
  | { readonly kind: "root" }
  | { readonly kind: "group"; readonly group: string }
  | { readonly kind: "module"; readonly group: string; readonly modulePath: readonly string[] };

function flattenModuleDeclarations(
  declarations: readonly ModuleDeclaration[] | undefined,
  prefix: readonly string[] = []
): readonly (readonly string[])[] {
  if (!declarations || declarations.length === 0) {
    return [];
  }

  const results: string[][] = [];

  for (const entry of declarations) {
    if (typeof entry === "string") {
      const next = [...prefix, entry];
      results.push(next);
      continue;
    }

    const next = [...prefix, entry.name];
    results.push(next);

    const nested = flattenModuleDeclarations(entry.submodules ?? undefined, next);
    for (const path of nested) {
      results.push([...path]);
    }
  }

  // Dedupe + sort by deepest first for fast "deepest prefix" matching
  const unique = new Map<string, readonly string[]>();
  for (const path of results) {
    unique.set(path.join("/"), path);
  }

  return Array.from(unique.values()).sort((a, b) => b.length - a.length);
}

function buildGroupIndex(config: ExecutorConfig, cwd: string): readonly GroupIndexEntry[] {
  const groups = config.modules?.groups;
  if (!groups) {
    return [];
  }

  return Object.entries(groups).map(([group, groupConfig]) => {
    const rootAbs = resolvePath(cwd, groupConfig.root);
    const modulePaths = flattenModuleDeclarations(groupConfig.modules as unknown as ModuleDeclaration[]);
    return { group, rootAbs, modulePaths } satisfies GroupIndexEntry;
  });
}

function normalizePathSegments(input: string): string[] {
  const normalized = input.replace(/\\/g, "/");
  return normalized.split("/").filter(Boolean);
}

function isPathUnderRoot(fileAbs: string, rootAbs: string): boolean {
  const rel = relative(rootAbs, fileAbs);
  if (rel === "") {
    return true;
  }
  return !rel.startsWith("..") && !rel.startsWith("../") && !rel.startsWith("..\\");
}

function startsWithSegments(haystack: readonly string[], needle: readonly string[]): boolean {
  if (needle.length > haystack.length) {
    return false;
  }
  for (let i = 0; i < needle.length; i += 1) {
    if (haystack[i] !== needle[i]) {
      return false;
    }
  }
  return true;
}

function resolveFileScope(fileAbs: string, groupIndex: readonly GroupIndexEntry[]): FileScope {
  if (fileAbs.startsWith("node:")) {
    return { kind: "root" };
  }

  for (const entry of groupIndex) {
    if (!isPathUnderRoot(fileAbs, entry.rootAbs)) {
      continue;
    }

    const rel = relative(entry.rootAbs, fileAbs);
    const segments = normalizePathSegments(rel);

    for (const modulePath of entry.modulePaths) {
      if (startsWithSegments(segments, modulePath)) {
        return {
          kind: "module",
          group: entry.group,
          modulePath,
        };
      }
    }

    return {
      kind: "group",
      group: entry.group,
    };
  }

  return { kind: "root" };
}

function resolveHoistedDirectoryScope(options: {
  readonly featureAbsPath: string;
  readonly hoistedFeatureRootsAbs: readonly string[];
  readonly groupIndex: readonly GroupIndexEntry[];
  readonly strict: boolean;
}): FileScope {
  const rootAbs = options.hoistedFeatureRootsAbs.find((root) =>
    isPathUnderRoot(options.featureAbsPath, root)
  );
  if (!rootAbs) {
    return { kind: "root" };
  }

  const rel = relative(rootAbs, options.featureAbsPath);
  const segments = normalizePathSegments(rel);
  const dirSegments = segments.slice(0, -1);
  if (dirSegments.length === 0) {
    return { kind: "root" };
  }

  const group = dirSegments[0];
  if (!group) {
    return { kind: "root" };
  }

  const groupEntry = options.groupIndex.find((entry) => entry.group === group);
  if (!groupEntry) {
    if (options.strict) {
      throw new Error(
        `[autometa] Feature "${options.featureAbsPath}" is under "${rootAbs}" and implies group "${group}", but "${group}" is not declared in config.modules.groups.`
      );
    }
    return { kind: "root" };
  }

  const moduleSegments = dirSegments.slice(1);
  if (moduleSegments.length === 0) {
    return { kind: "group", group };
  }

  for (const modulePath of groupEntry.modulePaths) {
    if (startsWithSegments(moduleSegments, modulePath)) {
      return { kind: "module", group, modulePath };
    }
  }

  if (options.strict) {
    throw new Error(
      `[autometa] Feature "${options.featureAbsPath}" is under "${rootAbs}" and implies module "${group}:${moduleSegments.join(":")}", but no matching module is declared in config.modules.groups.${group}.modules.`
    );
  }

  return { kind: "group", group };
}

function parseScopeOverrideTag(tags: readonly string[] | undefined):
  | { readonly group: string; readonly modulePath?: readonly string[] }
  | undefined {
  if (!tags || tags.length === 0) {
    return undefined;
  }

  for (const tag of tags) {
    const match = tag.match(/^@scope(?::|=|\()(.+?)(?:\))?$/u);
    if (!match) {
      continue;
    }

    const raw = (match[1] ?? "").trim();
    if (!raw) {
      continue;
    }

    const normalized = raw.replace(/\//g, ":");
    const parts = normalized.split(":").filter(Boolean);
    const [group, ...rest] = parts;
    if (!group) {
      continue;
    }

    return rest.length > 0
      ? { group, modulePath: rest }
      : { group };
  }

  return undefined;
}

function resolveFeatureScope(
  options: {
    readonly featureAbsPath: string;
    readonly feature: SimpleFeature;
    readonly groupIndex: readonly GroupIndexEntry[];
    readonly hoistedFeatureRootsAbs: readonly string[];
    readonly hoistedFeatureScopingMode: "tag" | "directory";
    readonly hoistedFeatureScopingStrict: boolean;
  }
): FileScope {
  const override = parseScopeOverrideTag(options.feature.tags);
  const fileScope = resolveFileScope(options.featureAbsPath, options.groupIndex);
  const inferred = (() => {
    if (fileScope.kind !== "root") {
      return fileScope;
    }

    if (options.hoistedFeatureScopingMode !== "directory") {
      return fileScope;
    }

    return resolveHoistedDirectoryScope({
      featureAbsPath: options.featureAbsPath,
      hoistedFeatureRootsAbs: options.hoistedFeatureRootsAbs,
      groupIndex: options.groupIndex,
      strict: options.hoistedFeatureScopingStrict,
    });
  })();

  if (override) {
    if (override.modulePath && override.modulePath.length > 0) {
      return { kind: "module", group: override.group, modulePath: override.modulePath };
    }

    // Treat `@scope(<group>)` as "belongs to group", not an instruction to
    // downgrade a module-scoped feature (inferred from the file path).
    if (inferred.kind === "module" && inferred.group === override.group) {
      return inferred;
    }
    if (inferred.kind === "group" && inferred.group === override.group) {
      return inferred;
    }

    return { kind: "group", group: override.group };
  }

  return inferred;
}

function isVisibleStepScope(stepScope: FileScope, featureScope: FileScope): boolean {
  if (featureScope.kind === "root") {
    return stepScope.kind === "root";
  }

  if (featureScope.kind === "group") {
    if (stepScope.kind === "root") {
      return true;
    }
    return stepScope.kind === "group" && stepScope.group === featureScope.group;
  }

  // featureScope.kind === "module"
  if (stepScope.kind === "root") {
    return true;
  }
  if (stepScope.kind === "group") {
    return stepScope.group === featureScope.group;
  }
  if (stepScope.kind === "module") {
    return stepScope.group === featureScope.group
      && startsWithSegments(featureScope.modulePath, stepScope.modulePath);
  }

  return false;
}

function stepScopeRank(scope: FileScope): number {
  switch (scope.kind) {
    case "module":
      return 200 + scope.modulePath.length;
    case "group":
      return 100;
    default:
      return 0;
  }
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
          process.exitCode = 1;
        }
      } catch (error) {
        if (ProjectError.isProjectError(error)) {
          // A config problem (AM1001 and friends): print the diagnostics, not a stack trace.
          // eslint-disable-next-line no-console -- CLI error reporting
          console.error(error.message);
          process.exitCode = error.exitCode;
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

function createFeatureScopePlan<World>(
  feature: SimpleFeature,
  basePlan: ScopePlan<World>,
  options: {
    readonly featureAbsPath: string;
    readonly cwd: string;
    readonly config: ExecutorConfig;
    readonly groupIndex: readonly GroupIndexEntry[];
    readonly hoistedFeatureRootsAbs: readonly string[];
  }
): ScopePlan<World> {
  const scopingMode = options.config.modules?.stepScoping ?? "global";
  const useScopedSteps = scopingMode === "scoped" && options.groupIndex.length > 0;

  // Get all steps from base plan as an array for convenience
  const allSteps = Array.from(basePlan.stepsById.values());
  const featureFileScope = useScopedSteps
    ? resolveFeatureScope({
        featureAbsPath: options.featureAbsPath,
        feature,
        groupIndex: options.groupIndex,
        hoistedFeatureRootsAbs: options.hoistedFeatureRootsAbs,
        hoistedFeatureScopingMode: options.config.modules?.hoistedFeatures?.scope ?? "tag",
        hoistedFeatureScopingStrict: options.config.modules?.hoistedFeatures?.strict ?? true,
      })
    : ({ kind: "root" } as const);

  const stepRank = (definition: (typeof allSteps)[number]): number => {
    const file = definition.source?.file;
    const scope = file
      ? resolveFileScope(resolvePath(options.cwd, file), options.groupIndex)
      : ({ kind: "root" } as const);
    return stepScopeRank(scope);
  };

  // Equal-rank definitions keep registration order (the order of `stepsById`), so the
  // earlier-registered one wins. Ids are not comparable as strings: "step-10" < "step-9".
  const visibleSteps = useScopedSteps
    ? orderByRankThenRegistration(
        allSteps.filter((definition) => {
          const file = definition.source?.file;
          const stepScope = file
            ? resolveFileScope(resolvePath(options.cwd, file), options.groupIndex)
            : ({ kind: "root" } as const);
          return isVisibleStepScope(stepScope, featureFileScope);
        }),
        stepRank
      )
    : allSteps;

  const scopedStepsById = useScopedSteps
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

  // The cache lives under the nearest node_modules at or above the project root.
  const cacheDir = options.cacheDir ?? (await resolveCliCacheDir(projectRoot));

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
      return {
        success: orchestratorResult.success,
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
  const compileResult = await compileModules(modulePlan.orderedFiles, compileOptions);

  if (modulePlan.orderedFiles.length > 0) {
    const imported = await import(pathToFileURL(compileResult.bundlePath).href);
    const resolved = collectStepsEnvironments(imported);
    if (resolved.length > 0) {
      stepsEnvironments = resolved;
    }
  }

  const groupIndex = buildGroupIndex(executorConfig, projectRoot);
  const environmentIndex = indexStepsEnvironments(stepsEnvironments, projectRoot, groupIndex);
  const hoistedFeatureRootsAbs = inferFeatureRootDirectories(
    executorConfig.roots.features,
    projectRoot
  );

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
      const selectedStepsEnvironment = resolveFeatureStepsEnvironment(
        featureAbsPath,
        feature,
        environmentIndex,
        groupIndex,
        executorConfig,
        hoistedFeatureRootsAbs
      );

      // Keep legacy compatibility for any code that relies on CucumberRunner.steps().
      CucumberRunner.setSteps(selectedStepsEnvironment);

      const basePlan = selectedStepsEnvironment.getPlan();
      const scopePlan = createFeatureScopePlan(feature, basePlan, {
        featureAbsPath,
        cwd: projectRoot,
        config: executorConfig,
        groupIndex,
        hoistedFeatureRootsAbs,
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

  const summary = await execute();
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
  cwd: string,
  groupIndex: readonly GroupIndexEntry[]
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
    const scope = resolveFileScope(resolvePath(cwd, file), groupIndex);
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
  cwd: string,
  groupIndex: readonly GroupIndexEntry[]
): readonly StepsEnvironmentIndexEntry[] {
  const entries: StepsEnvironmentIndexEntry[] = [];
  for (const env of environments) {
    const inferred = inferEnvironmentGroup(env, cwd, groupIndex);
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
  featureAbsPath: string,
  feature: SimpleFeature,
  environments: readonly StepsEnvironmentIndexEntry[],
  groupIndex: readonly GroupIndexEntry[],
  config: ExecutorConfig,
  hoistedFeatureRootsAbs: readonly string[]
): RunnerStepsSurface<GlobalWorld> {
  const featureScope = resolveFeatureScope({
    featureAbsPath,
    feature,
    groupIndex,
    hoistedFeatureRootsAbs,
    hoistedFeatureScopingMode: config.modules?.hoistedFeatures?.scope ?? "tag",
    hoistedFeatureScopingStrict: config.modules?.hoistedFeatures?.strict ?? true,
  });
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

function hasGlobMagic(input: string): boolean {
  return /[*?{}()[\]!,@+]/.test(input);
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
