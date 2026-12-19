import { spawn, type SpawnOptions } from "node:child_process";
import { isAbsolute, join, parse, posix as pathPosix, resolve, sep } from "node:path";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";

import { NO_EXCLUDE_ENV_VAR, type ExecutorConfig } from "@autometa/config";
import { RUN_ID_ENV, runIdentity } from "@autometa/env";
import { DiagnosticError } from "@autometa/errors";
import { toPosix } from "@autometa/project/pure";
import { escapeGlob, expandFilePatterns } from "../utils/glob";
import { runnerExitCode } from "./runner-exit-code";

/** The variable `@autometa/playwright-loader` reads the selected feature files from. */
export const PLAYWRIGHT_FEATURES_ENV = "AUTOMETA_FEATURES";

export type RunnerType = "vitest" | "jest" | "playwright" | "default";

export interface OrchestratorOptions {
  /** Working folder: where the native runner starts and what command-line patterns are relative to. */
  readonly cwd: string;
  /**
   * The config file's folder. Feature patterns taken from the config are relative to it. Defaults
   * to `cwd`.
   */
  readonly projectRoot?: string;
  readonly config: ExecutorConfig;
  readonly patterns?: readonly string[];
  /**
   * Extra args to pass directly to the detected native runner.
   * Intended for runner-specific flags like Jest `-t` or Vitest `--testNamePattern`.
   */
  readonly runnerArgs?: readonly string[];
  /**
   * Resolve steps without executing them. Propagated to the native runner as `AUTOMETA_DRY_RUN=1`
   * so the executor skips step handlers, hooks and lifecycle events.
   */
  readonly dryRun?: boolean;
  /**
   * Tag expression override. Propagated to the native runner as `AUTOMETA_TAGS`, which
   * `@autometa/config` applies over `test.tagFilter` where config is resolved.
   */
  readonly tags?: string;
  /**
   * How many times a scenario that fails is run again (`--retries`). Propagated to the native runner as `AUTOMETA_RETRIES`,
   * which the executor reads over `test.retries`, so every worker sees the same number.
   */
  readonly retries?: number;
  /** How many times each scenario is run (`--repeat`). Propagated as `AUTOMETA_REPEAT`, which the executor reads over `test.repeat`. */
  readonly repeat?: number;
  /**
   * `--strict`: a quarantined scenario that passes fails the run (AM7005). Propagated as `AUTOMETA_STRICT`, which the executor
   * reads, so every worker sees it.
   */
  readonly strict?: boolean;
  /**
   * `--no-exclude`: leave `test.exclude` out of the run. Propagated to the native runner as `AUTOMETA_NO_EXCLUDE=1`, which
   * `@autometa/config` reads where the runner resolves config, so every host drops the exclusion the same way.
   */
  readonly noExclude?: boolean;
  /**
   * Config environment (profile) selected with `-e/--environment`. Propagated to the native runner
   * as `AUTOMETA_ENVIRONMENT`, which `@autometa/config` applies where the runner resolves config.
   */
  readonly environment?: string;
  /**
   * Absolute path of the config file the CLI loaded (from `-c/--config`, `AUTOMETA_CONFIG` or the
   * upward search). Propagated to the native runner as `AUTOMETA_CONFIG` so the Vitest plugin, Jest
   * transformer and Playwright loader use the same config, whatever folder the runner starts in.
   */
  readonly configPath?: string;
  /**
   * Called once, after the runner is known to be a native one (never for the standalone runtime, and
   * never in watch mode), and before it starts. It returns the absolute path of the project manifest to hand to the
   * runner as `AUTOMETA_MANIFEST`, or `undefined` to hand it none (the runner then resolves the
   * project itself, or inherits an `AUTOMETA_MANIFEST` the user set).
   */
  readonly prepareManifest?: () => Promise<string | undefined>;
  readonly watch?: boolean;
  readonly verbose?: boolean;
  readonly groups: readonly string[] | undefined;
  readonly modules: readonly string[] | undefined;
  /**
   * Project-relative feature paths resolved from `-g` / `-m` by `@autometa/project`.
   * When provided (and no explicit CLI patterns were passed), bypasses `relativeRoots` heuristics.
   */
  readonly selectedFeatures?: readonly string[];
}

/**
 * Environment variables forwarded to the spawned native runner so that the vitest plugin,
 * jest transformer and playwright loader (which resolve config themselves) see CLI overrides.
 */
export function buildRunnerEnv(options: {
  readonly dryRun?: boolean;
  readonly tags?: string;
  /** Set as `AUTOMETA_RETRIES`. */
  readonly retries?: number;
  /** How many times each scenario is run (`--repeat`). Propagated as `AUTOMETA_REPEAT`, which the executor reads over `test.repeat`. */
  readonly repeat?: number;
  /** Set as `AUTOMETA_STRICT`. */
  readonly strict?: boolean;
  /** Set as `AUTOMETA_NO_EXCLUDE`. */
  readonly noExclude?: boolean;
  readonly environment?: string;
  readonly configPath?: string;
  /** The project manifest the runner should read. Set as `AUTOMETA_MANIFEST`. */
  readonly manifestPath?: string;
  /**
   * A JSON file listing the feature files this run selected. Set as `AUTOMETA_FEATURES` for Playwright,
   * which cannot be handed feature files: its loader leaves the others out.
   */
  readonly featuresFile?: string;
}): NodeJS.ProcessEnv {
  return {
    ...(options.featuresFile ? { [PLAYWRIGHT_FEATURES_ENV]: options.featuresFile } : {}),
    ...(options.configPath && options.configPath.trim().length > 0
      ? { AUTOMETA_CONFIG: resolve(options.configPath.trim()) }
      : {}),
    ...(options.manifestPath && options.manifestPath.trim().length > 0
      ? { AUTOMETA_MANIFEST: resolve(options.manifestPath.trim()) }
      : {}),
    ...(options.dryRun ? { AUTOMETA_DRY_RUN: "1" } : {}),
    ...(options.retries !== undefined ? { AUTOMETA_RETRIES: String(options.retries) } : {}),
    ...(options.repeat !== undefined ? { AUTOMETA_REPEAT: String(options.repeat) } : {}),
    ...(options.strict ? { AUTOMETA_STRICT: "1" } : {}),
    ...(options.noExclude ? { [NO_EXCLUDE_ENV_VAR]: "1" } : {}),
    ...(options.tags && options.tags.trim().length > 0
      ? { AUTOMETA_TAGS: options.tags.trim() }
      : {}),
    ...(options.environment && options.environment.trim().length > 0
      ? { AUTOMETA_ENVIRONMENT: options.environment.trim() }
      : {}),
  };
}

export interface OrchestratorResult {
  readonly success: boolean;
  readonly exitCode: number;
  readonly runner: RunnerType;
}

/**
 * Which runtime the config asks for: the host it names, or the built-in (standalone) runtime when it names
 * `"standalone"` or no runner. The project's other files (`vitest.config.*` and the like) do not choose: a project
 * that wants a host says so in its config.
 */
export function detectRunner(config: ExecutorConfig): RunnerType {
  if (config.runner === "vitest" || config.runner === "jest" || config.runner === "playwright") {
    return config.runner;
  }
  return "default";
}

interface FilterPatternsOptions {
  readonly patterns: readonly string[];
  readonly projectRoot: string;
  readonly groups: readonly string[] | undefined;
  readonly modules: readonly string[] | undefined;
  readonly selectedFeatures?: readonly string[];
  readonly config: ExecutorConfig;
  readonly cwd: string;
  readonly verbose: boolean;
}

function normalizeGlobLikePath(input: string): string {
  return input.replace(/\\/g, "/").replace(/^\.\//u, "");
}

function trimLeadingSlashes(value: string): string {
  let start = 0;
  while (start < value.length && value[start] === "/") {
    start += 1;
  }
  return value.slice(start);
}

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }
  return value.slice(0, end);
}

function trimSlashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === "/") {
    start += 1;
  }
  while (end > start && value[end - 1] === "/") {
    end -= 1;
  }
  return value.slice(start, end);
}

function patternIsUnderRoot(pattern: string, root: string): boolean {
  const p = normalizeGlobLikePath(pattern);
  const r = trimTrailingSlashes(normalizeGlobLikePath(root));
  if (!r) {
    return false;
  }
  return p === r || p.startsWith(`${r}/`);
}

function flattenGroupModulePaths(
  declarations: readonly unknown[],
  prefix = ""
): readonly string[] {
  const paths: string[] = [];
  for (const item of declarations) {
    if (typeof item === "string") {
      const cleaned = trimSlashes(normalizeGlobLikePath(item.trim()));
      if (cleaned) {
        paths.push(prefix ? pathPosix.join(prefix, cleaned) : cleaned);
      }
      continue;
    }
    if (item && typeof item === "object" && "name" in item && typeof item.name === "string") {
      const cleaned = trimSlashes(normalizeGlobLikePath(item.name.trim()));
      if (!cleaned) {
        continue;
      }
      const next = prefix ? pathPosix.join(prefix, cleaned) : cleaned;
      paths.push(next);
      const submodules = (item as { submodules?: unknown }).submodules;
      if (Array.isArray(submodules) && submodules.length > 0) {
        paths.push(...flattenGroupModulePaths(submodules, next));
      }
    }
  }
  return Array.from(new Set(paths));
}

/**
 * Filters feature patterns based on group and module selection.
 * This ensures that -g and -m flags work with native runners (vitest/jest).
 */
function filterPatternsByGroupsAndModules(options: FilterPatternsOptions): readonly string[] {
  const { patterns, groups, modules, selectedFeatures, config, verbose, cwd, projectRoot } = options;

  // Patterns taken from the config are relative to the project root, but the native runner starts
  // in the working folder. When the two differ, hand the runner absolute patterns.
  const fromConfig = (derived: readonly string[]): readonly string[] =>
    resolve(cwd) === resolve(projectRoot)
      ? derived
      : derived.map((pattern) => (isAbsolute(pattern) ? pattern : resolve(projectRoot, pattern)));

  const hasGroupSelection = (groups?.length ?? 0) > 0;
  const hasModuleSelection = (modules?.length ?? 0) > 0;
  const hasAnySelection = hasGroupSelection || hasModuleSelection;
  const hasExplicitPatterns = patterns.length > 0;

  // If explicit patterns are provided, use them (with optional warning)
  if (hasExplicitPatterns) {
    if (hasAnySelection && verbose) {
      const shouldWarn = (() => {
        const configGroups = config.modules?.groups;
        if (!configGroups) {
          return true;
        }

        // If groups were explicitly selected, only warn if patterns extend beyond group roots
        if (hasGroupSelection) {
          const allowedGroups = new Set(groups);
          const allowedRoots = Object.entries(configGroups)
            .filter(([group]) => allowedGroups.has(group))
            .map(([, groupConfig]) => groupConfig.root);

          if (allowedRoots.length > 0) {
            return patterns.some((pattern) =>
              !allowedRoots.some((root) =>
                // Command-line patterns are relative to cwd, group roots to the project root.
                patternIsUnderRoot(resolve(cwd, pattern), resolve(projectRoot, root))
              )
            );
          }
        }

        return true;
      })();

      if (shouldWarn) {
        console.warn(
          "[autometa] Note: when you pass explicit feature patterns, they are used as-is. " +
            "Group/module filters (-g/-m) affect module/step loading, but do not automatically filter your feature patterns."
        );
      }
    }
    return patterns;
  }

  // If the project model already resolved which features belong to selected -g/-m nodes, use them directly.
  if (selectedFeatures !== undefined) {
    return fromConfig(selectedFeatures);
  }

  // No explicit patterns - derive from config roots
  const roots = [...config.roots.features];

  // If group/module selection is active, filter to only those group/module paths
  if (hasAnySelection && config.modules?.groups) {
    const allowedGroups = hasGroupSelection
      ? new Set(groups)
      : new Set(Object.keys(config.modules.groups));

    // Build module-specific patterns if modules are specified
    if (hasModuleSelection && modules && modules.length > 0) {
      const modulePatterns: string[] = [];
      const relativeRoots = config.modules.relativeRoots?.features ?? ["**/*.feature"];

      for (const [groupName, groupConfig] of Object.entries(config.modules.groups)) {
        if (!allowedGroups.has(groupName)) {
          continue;
        }

        const groupRoot = trimTrailingSlashes(normalizeGlobLikePath(groupConfig.root));
        const declaredModules = flattenGroupModulePaths(groupConfig.modules ?? []);

        for (const moduleName of modules) {
          const normalizedFilter = trimSlashes(normalizeGlobLikePath(moduleName.trim()).split(":").join("/"));
          if (!normalizedFilter) {
            continue;
          }
          const matchedModules = declaredModules.filter((declared) => {
            const fullId = `${groupName}/${declared}`;
            return (
              declared === normalizedFilter ||
              fullId === normalizedFilter ||
              declared.endsWith(`/${normalizedFilter}`)
            );
          });

          for (const matchedModule of matchedModules) {
            for (const relativeRoot of relativeRoots) {
              const normalizedRelative = trimLeadingSlashes(normalizeGlobLikePath(relativeRoot));
              const modulePath = pathPosix.join(groupRoot, matchedModule, normalizedRelative);
              modulePatterns.push(modulePath);
            }
          }
        }
      }

      if (modulePatterns.length > 0) {
        return fromConfig(modulePatterns);
      }
    }

    // No module-specific filtering - just filter by group roots
    const allowedRoots = Object.entries(config.modules.groups)
      .filter(([group]) => allowedGroups.has(group))
      .map(([, groupConfig]) => groupConfig.root);

    const filtered = roots.filter((pattern) =>
      allowedRoots.some((root) => patternIsUnderRoot(pattern, root))
    );

    // If filtering worked, use filtered patterns
    if (filtered.length > 0) {
      return fromConfig(filtered);
    }

    if (allowedRoots.length > 0) {
      return fromConfig(
        allowedRoots.map((root) =>
          pathPosix.join(trimTrailingSlashes(normalizeGlobLikePath(root)) || ".", "**/*.feature")
        )
      );
    }
  }

  return fromConfig(roots);
}

/**
 * Smart Orchestrator that delegates to native test runners.
 *
 * This is the "One Command to Rule Them All" - users run `autometa run`
 * and we intelligently delegate to Vitest, Jest, or our standalone runtime.
 */
export async function orchestrate(options: OrchestratorOptions): Promise<OrchestratorResult> {
  const { cwd, projectRoot = cwd, config, patterns = [], runnerArgs = [], dryRun = false, tags, retries, repeat, strict, noExclude, environment, configPath, prepareManifest, watch = false, verbose = false, groups, modules, selectedFeatures } = options;
  const runner = detectRunner(config);

  if (verbose) {
    console.log(`[autometa] Detected runner: ${runner}`);
  }

  // Apply group/module filtering to patterns
  const filteredPatterns = filterPatternsByGroupsAndModules({
    patterns,
    projectRoot,
    groups,
    modules,
    ...(selectedFeatures !== undefined ? { selectedFeatures } : {}),
    config,
    cwd,
    verbose,
  });

  // The standalone runtime loads the project itself; a native runner's workers read the manifest. Not
  // in watch mode: a manifest is fixed when it is written, and a watching worker must see files that
  // are added or removed, so it resolves the project itself.
  const manifestPath = runner !== "default" && !watch && prepareManifest ? await prepareManifest() : undefined;

  switch (runner) {
    case "vitest":
      return spawnVitest({ cwd, patterns: filteredPatterns, runnerArgs, dryRun, ...(tags ? { tags } : {}), ...(retries !== undefined ? { retries } : {}), ...(repeat !== undefined ? { repeat } : {}), ...(strict ? { strict } : {}), ...(noExclude ? { noExclude } : {}), ...(environment ? { environment } : {}), ...(configPath ? { configPath } : {}), ...(manifestPath ? { manifestPath } : {}), watch, verbose });
    case "jest":
      return spawnJest({ cwd, patterns: filteredPatterns, runnerArgs, dryRun, ...(tags ? { tags } : {}), ...(retries !== undefined ? { retries } : {}), ...(repeat !== undefined ? { repeat } : {}), ...(strict ? { strict } : {}), ...(noExclude ? { noExclude } : {}), ...(environment ? { environment } : {}), ...(configPath ? { configPath } : {}), ...(manifestPath ? { manifestPath } : {}), watch, verbose });
    case "playwright":
      return spawnPlaywright({ cwd, patterns: filteredPatterns, runnerArgs, dryRun, ...(tags ? { tags } : {}), ...(retries !== undefined ? { retries } : {}), ...(repeat !== undefined ? { repeat } : {}), ...(strict ? { strict } : {}), ...(noExclude ? { noExclude } : {}), ...(environment ? { environment } : {}), ...(configPath ? { configPath } : {}), ...(manifestPath ? { manifestPath } : {}), watch, verbose, selectFeatures: patterns.length > 0 || selectedFeatures !== undefined || (groups?.length ?? 0) > 0 || (modules?.length ?? 0) > 0 });
    case "default":
      // Return indicator that we should use the standalone runtime
      return { success: true, exitCode: 0, runner: "default" };
  }
}

interface SpawnRunnerOptions {
  readonly cwd: string;
  readonly patterns: readonly string[];
  readonly runnerArgs: readonly string[];
  readonly dryRun: boolean;
  readonly tags?: string;
  readonly retries?: number;
  /** How many times each scenario is run (`--repeat`). Propagated as `AUTOMETA_REPEAT`, which the executor reads over `test.repeat`. */
  readonly repeat?: number;
  readonly strict?: boolean;
  readonly noExclude?: boolean;
  readonly environment?: string;
  readonly configPath?: string;
  readonly manifestPath?: string;
  readonly watch: boolean;
  readonly verbose: boolean;
  /** Playwright only: the run names features (paths, globs, groups or modules) rather than the whole project. */
  readonly selectFeatures?: boolean;
}

/**
 * Spawns Vitest with the autometa plugin.
 */
async function spawnVitest(options: SpawnRunnerOptions): Promise<OrchestratorResult> {
  const { cwd, patterns, runnerArgs, dryRun, tags, retries, repeat, strict, noExclude, environment, configPath, manifestPath, watch, verbose } = options;

  const args: string[] = [];
  
  // Use run mode unless watch is requested
  if (!watch) {
    args.push("run");
  }

  // Add pattern filters if provided
  if (patterns.length > 0) {
    // Vitest CLI filters are regex-like; glob patterns (e.g. **/*.feature) won't match.
    // Expand globs to concrete file paths so -g/-m selection works reliably.
    const expanded = await expandFilePatterns(patterns, cwd);
    args.push(...(expanded.length > 0 ? expanded : patterns));
  }

  if (runnerArgs.length > 0) {
    args.push(...runnerArgs);
  }

  if (verbose) {
    console.log(`[autometa] Running: vitest ${args.join(" ")}`);
  }

  // Dry run is implemented by the executor (AUTOMETA_DRY_RUN): scenarios are registered and
  // every step is resolved, but no step handler or hook runs.
  const result = await spawnRunner("vitest", args, { cwd, env: buildRunnerEnv({ dryRun, ...(tags ? { tags } : {}), ...(retries !== undefined ? { retries } : {}), ...(repeat !== undefined ? { repeat } : {}), ...(strict ? { strict } : {}), ...(noExclude ? { noExclude } : {}), ...(environment ? { environment } : {}), ...(configPath ? { configPath } : {}), ...(manifestPath ? { manifestPath } : {}) }) });
  return { ...result, runner: "vitest" };
}

/**
 * Spawns Jest with the autometa transformer.
 */
async function spawnJest(options: SpawnRunnerOptions): Promise<OrchestratorResult> {
  const { cwd, patterns, runnerArgs, dryRun, tags, retries, repeat, strict, noExclude, environment, configPath, manifestPath, watch, verbose } = options;

  const args: string[] = [];

  // Watch mode
  if (watch) {
    args.push("--watch");
  }

  // Add pattern filters if provided. Jest reads them as regular expressions.
  if (patterns.length > 0) {
    args.push(...(await nativeRunnerFilters(patterns, cwd)));
  }

  if (runnerArgs.length > 0) {
    args.push(...runnerArgs);
  }

  if (verbose) {
    console.log(`[autometa] Running: jest ${args.join(" ")}`);
  }

  const result = await spawnRunner("jest", args, { cwd, env: buildRunnerEnv({ dryRun, ...(tags ? { tags } : {}), ...(retries !== undefined ? { retries } : {}), ...(repeat !== undefined ? { repeat } : {}), ...(strict ? { strict } : {}), ...(noExclude ? { noExclude } : {}), ...(environment ? { environment } : {}), ...(configPath ? { configPath } : {}), ...(manifestPath ? { manifestPath } : {}) }) });
  return { ...result, runner: "jest" };
}

/**
 * What Jest and Playwright are given for the feature arguments. Both read a filter as a regular
 * expression matched against the file's path, so `features/case+1.feature` would not match itself, and
 * neither expands a glob such as the `case[[]1[]].feature` that `autometa list` writes for a file named
 * `case[1].feature`. Each argument is expanded the way `autometa run` expands it everywhere else (glob,
 * relative to the working folder), and every file it names is passed as a regular expression for exactly
 * that file (see {@link anchoredFilter}). An argument that matches no file passes unchanged, so a folder
 * or a filter the user meant as a pattern still works. Vitest and the standalone runtime expand globs
 * themselves and are left alone.
 */
export async function nativeRunnerFilters(patterns: readonly string[], cwd: string): Promise<string[]> {
  const filters: string[] = [];
  const isFile = (file: string): boolean => {
    try {
      return statSync(resolve(cwd, file)).isFile();
    } catch {
      return false;
    }
  };
  for (const pattern of patterns) {
    // A name that is a file as written wins over a glob reading: `a (b).feature` is a file, not a group.
    const files = isFile(pattern) ? [pattern] : (await expandFilePatterns([pattern], cwd)).filter(isFile);
    if (files.length === 0) {
      filters.push(pattern);
      continue;
    }
    for (const file of files) {
      filters.push(anchoredFilter(resolve(cwd, file)));
    }
  }
  return Array.from(new Set(filters));
}

/**
 * A regular expression for exactly one existing file: its whole absolute path, every
 * regular-expression character escaped, either separator accepted, anchored at both ends (a suffix would
 * also select `nested/features/case.feature`). When the real path differs (a symlinked folder, `/var` and
 * `/private/var` on macOS), either form matches.
 */
export function anchoredFilter(absolute: string): string {
  let real = absolute;
  try {
    real = realpathSync(absolute);
  } catch {
    real = absolute;
  }
  const forms = [...new Set([fileFilter(absolute), fileFilter(real)])];
  return forms.length === 1 ? (forms[0] as string) : `(?:${forms.join("|")})`;
}

/**
 * The anchored Playwright filter for one absolute file path. A Windows drive letter matches in either
 * case. `pathApi` is `node:path` except in tests, which pass `path.win32` or `path.posix`.
 */
export function fileFilter(absolute: string, pathApi: Pick<typeof import("node:path"), "parse" | "sep"> = { parse, sep }): string {
  const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const separator = "[\\\\/]";
  const { root } = pathApi.parse(absolute);
  const rootPattern = Array.from(root)
    .map((char, index) => {
      if (char === "/" || char === "\\") {
        return separator;
      }
      if (index === 0 && /^[A-Za-z]$/u.test(char) && root[1] === ":") {
        return `[${char.toUpperCase()}${char.toLowerCase()}]`;
      }
      return escape(char);
    })
    .join("");
  const segments = absolute
    .slice(root.length)
    .split(pathApi.sep)
    .filter((segment) => segment.length > 0);
  return `^${rootPattern}${segments.map(escape).join(separator)}$`;
}

/** No feature file matches the paths or globs given to a Playwright run. */
export const AM1019 = "AM1019";

/**
 * The feature files a run names, absolute: a file as written, a folder (every `.feature` under it) or a
 * glob. Throws when they name no file, so a typo is an error and not a run with no tests.
 */
export async function selectedFeatureFiles(patterns: readonly string[], cwd: string): Promise<string[]> {
  const kind = (path: string): "file" | "folder" | undefined => {
    try {
      const stat = statSync(resolve(cwd, path));
      return stat.isFile() ? "file" : stat.isDirectory() ? "folder" : undefined;
    } catch {
      return undefined;
    }
  };
  const files = new Set<string>();
  for (const pattern of patterns) {
    const found = kind(pattern);
    const expanded =
      found === "file"
        ? [pattern]
        : await expandFilePatterns([found === "folder" ? folderGlob(pattern) : pattern], cwd);
    for (const file of expanded) {
      files.add(resolve(cwd, file));
    }
  }
  if (files.size === 0) {
    // A usage error, as for an invalid tag expression: the message is printed, not a stack trace.
    throw new DiagnosticError(
      AM1019,
      `No feature files match ${patterns.map((pattern) => `"${toPosix(pattern)}"`).join(", ")}. ` +
        "With the Playwright runner, `autometa run` selects among the features your Playwright spec files import.",
      { exitCode: 2 }
    );
  }
  return [...files].sort();
}

/**
 * Every `.feature` under a folder that exists. Its name is a literal path, so glob characters in it
 * (`features/[api]`) are escaped, and only the part added after it is a glob.
 */
function folderGlob(folder: string): string {
  return pathPosix.join(escapeGlob(toPosix(folder)), "**/*.feature");
}

/**
 * Spawns Playwright with the autometa loader.
 * 
 * Playwright requires Node.js module hooks to transform .feature files.
 * We use `npx playwright test` with appropriate flags.
 */
async function spawnPlaywright(options: SpawnRunnerOptions): Promise<OrchestratorResult> {
  const { cwd, patterns, runnerArgs, dryRun, tags, retries, repeat, strict, noExclude, environment, configPath, manifestPath, watch, verbose, selectFeatures } = options;

  // Playwright is given no feature files. It only knows the project's spec files, which import the
  // features (the loader turns each import into tests), so a feature path as a filter matches nothing.
  // A selection travels to the loader instead, in a file AUTOMETA_FEATURES names (a large selection
  // would pass the size limit of one environment variable); the loader leaves the other features out. No selection runs everything the spec files import. Arguments after `--` reach
  // Playwright as they are (`--grep`, `--project`).
  const args: string[] = ["test"];
  const features = selectFeatures ? await selectedFeatureFiles(patterns, cwd) : undefined;

  // Watch mode - Playwright uses --ui for interactive mode
  // Note: --ui opens a browser UI, which may not be ideal for all use cases
  // For headless watch-like behavior, we'd need a different approach
  if (watch) {
    args.push("--ui");
  }

  if (runnerArgs.length > 0) {
    args.push(...runnerArgs);
  }

  if (verbose) {
    console.log(`[autometa] Running: playwright ${args.join(" ")}`);
  }

  const loaderImportFlag = "--import @autometa/playwright-loader/register";
  const existingNodeOptions = process.env.NODE_OPTIONS ?? "";
  const hasLoaderFlag = existingNodeOptions.includes(loaderImportFlag);
  const nodeOptions = hasLoaderFlag
    ? existingNodeOptions
    : [existingNodeOptions, loaderImportFlag].filter(Boolean).join(" ").trim();

  const selection = features ? writeSelection(features) : undefined;
  try {
    const result = await spawnRunner("playwright", args, {
      cwd,
      env: {
        NODE_OPTIONS: nodeOptions,
        ...buildRunnerEnv({ dryRun, ...(tags ? { tags } : {}), ...(retries !== undefined ? { retries } : {}), ...(repeat !== undefined ? { repeat } : {}), ...(strict ? { strict } : {}), ...(noExclude ? { noExclude } : {}), ...(environment ? { environment } : {}), ...(configPath ? { configPath } : {}), ...(manifestPath ? { manifestPath } : {}), ...(selection ? { featuresFile: selection.file } : {}) }),
      },
    });
    return { ...result, runner: "playwright" };
  } finally {
    selection?.remove();
  }
}

/** Writes the selected feature files to a JSON file of their own, for this run only. */
function writeSelection(features: readonly string[]): { readonly file: string; readonly remove: () => void } {
  const folder = mkdtempSync(join(tmpdir(), "autometa-features-"));
  const file = join(folder, "features.json");
  writeFileSync(file, JSON.stringify(features));
  return { file, remove: () => rmSync(folder, { recursive: true, force: true }) };
}

/**
 * Generic runner spawner with promise-based completion.
 */
/** The npm packages whose `bin` is each native runner's command line, tried in order. */
const RUNNER_PACKAGES: Readonly<Record<string, readonly { readonly name: string; readonly bin: string }[]>> = {
  vitest: [{ name: "vitest", bin: "vitest" }],
  jest: [{ name: "jest", bin: "jest" }],
  playwright: [
    { name: "@playwright/test", bin: "playwright" },
    { name: "playwright", bin: "playwright" },
  ],
};

/**
 * The JavaScript file a native runner starts from, found the way the project would resolve the package
 * (so a pnpm or workspace layout works), or `undefined` when it cannot be found. Running this file with
 * `process.execPath` needs no shell, so no shell rewrites the arguments (the anchored filters hold `\`,
 * `(`, `|` and `$`), and no `.cmd` shim is needed on Windows.
 */
export function resolveRunnerEntry(runner: string, cwd: string): string | undefined {
  const require = createRequire(join(cwd, "package.json"));
  for (const candidate of RUNNER_PACKAGES[runner] ?? []) {
    try {
      const manifestPath = require.resolve(`${candidate.name}/package.json`);
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { bin?: string | Record<string, string> };
      const bin = typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.[candidate.bin];
      if (bin) {
        const entry = resolve(manifestPath, "..", bin);
        if (existsSync(entry)) {
          return entry;
        }
      }
    } catch {
      // Not installed here; try the next one.
    }
  }
  return undefined;
}

/**
 * How a native runner is launched: its JavaScript entry under Node, with the arguments as an array and
 * no shell. Only when the entry cannot be found does it fall back to the `.bin` shim (or the bare command
 * on the PATH), and only on Windows, where a `.cmd` shim cannot be started without a shell, does that
 * fallback use one. Arguments there pass through the shell's quoting, so the fallback is a last resort.
 */
export function runnerLaunch(
  runner: string,
  args: readonly string[],
  cwd: string
): { readonly command: string; readonly args: string[]; readonly shell: boolean } {
  const entry = resolveRunnerEntry(runner, cwd);
  if (entry) {
    return { command: process.execPath, args: [entry, ...args], shell: false };
  }
  const binPath = join(cwd, "node_modules", ".bin", runner);
  return { command: existsSync(binPath) ? binPath : runner, args: [...args], shell: process.platform === "win32" };
}

function spawnRunner(
  command: string,
  args: string[],
  options: { cwd: string; env?: NodeJS.ProcessEnv }
): Promise<{ success: boolean; exitCode: number }> {
  return new Promise((resolve) => {
    const launch = runnerLaunch(command, args, options.cwd);
    const spawnOptions: SpawnOptions = {
      cwd: options.cwd,
      stdio: "inherit",
      shell: launch.shell,
      env: {
        ...process.env,
        FORCE_COLOR: process.env.FORCE_COLOR ?? "1",
        // The run's id (U1): every worker of the host reads it as `run.id`, and the host's own numbers become `run.worker`.
        [RUN_ID_ENV]: runIdentity().id,
        ...(options.env ?? {}),
      },
    };

    const child = spawn(launch.command, launch.args, spawnOptions);

    child.on("close", (code, signal) => {
      const exitCode = runnerExitCode(code, signal);
      resolve({
        success: exitCode === 0,
        exitCode,
      });
    });

    child.on("error", (error) => {
      console.error(`[autometa] Failed to spawn ${command}:`, error.message);
      resolve({
        success: false,
        exitCode: 1,
      });
    });
  });
}

/**
 * Checks if a native runner is available for the project.
 */
export function isNativeRunnerAvailable(runner: RunnerType, cwd: string): boolean {
  if (runner === "default") {
    return true;
  }

  const binPath = join(cwd, "node_modules", ".bin", runner);
  return existsSync(binPath);
}
