import { existsSync } from "node:fs";
import { relative, resolve as resolvePath, sep } from "node:path";

import type { Config } from "@autometa/config";
import {
  AM1207,
  MANIFEST_ENV_VAR,
  loadProject,
  resolveLoadedProject,
  writeManifest,
  type ProjectDiagnostic,
  type ProjectModel,
  type SelectionInput,
} from "@autometa/project";
import { hasGlobMagic } from "@autometa/project/pure";

import { expandFilePatterns } from "./glob";
import { isGlobPattern } from "./glob-pattern";

/** The diagnostic code for a manifest the CLI could not write. See the error-code registry. */
export const AM1013 = "AM1013";

export interface RunManifestOptions {
  /** The working folder: where the runner starts and what command-line patterns are relative to. */
  readonly cwd: string;
  /** The config file's folder. */
  readonly projectRoot: string;
  /** The config instance the CLI already loaded, so the config file is not run a second time. */
  readonly config: Config;
  /** Absolute path of the config file. */
  readonly configPath: string;
  /** `-e`: the profile. The resolved profile is also in `AUTOMETA_ENVIRONMENT` for the runner. */
  readonly environment?: string | undefined;
  /** `--tags`. Else `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, then `test.tagFilter`. */
  readonly tags?: string | undefined;
  /** `--no-exclude`: the manifest's config leaves `test.exclude` out. */
  readonly noExclude?: boolean | undefined;
  /** `-g`. */
  readonly groups?: readonly string[] | undefined;
  /** `-m`. */
  readonly modules?: readonly string[] | undefined;
  /** Feature files, folders or globs typed on the command line, relative to `cwd`. */
  readonly patterns?: readonly string[] | undefined;
  /** The tag expression the run resolved (flag, environment, then config) with `test.exclude` joined as `not (...)`. Recorded as the selection's tags. */
  readonly effectiveTags?: string | undefined;
  /** The cache folder, when `--cache-dir` was given. Else the project package's rule. */
  readonly cacheDir?: string | undefined;
  /** `--strict`: unknown config keys are errors. */
  readonly strict?: boolean | undefined;
  /**
   * The model the run's preflight already resolved, with every step and hook definition (`runPreflight`'s
   * `model`). It is written as it is, so the step files are not imported again (D-53). Without it a static
   * manifest is written: `--no-preflight`, `--dry-run`, and a preflight that could not finish.
   */
  readonly model?: ProjectModel | undefined;
  /** Environment to read `AUTOMETA_MANIFEST` and the cache variables from. Defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv | undefined;
  /** Where a warning goes. Defaults to `console.warn`. */
  readonly warn?: ((message: string) => void) | undefined;
}

export interface RunManifest {
  /**
   * `written`: the CLI wrote a static manifest and sets `AUTOMETA_MANIFEST` for the runner.
   * `user`: `AUTOMETA_MANIFEST` was already set, so nothing was written and the value is passed on as it is.
   * `failed`: the manifest could not be written (AM1013); the runner resolves the project itself.
   */
  readonly status: "written" | "user" | "failed";
  /** The manifest the runner reads, absolute. Absent when `status` is `failed`. */
  readonly path?: string;
  /** True when the manifest lists the step and hook definitions; false for a static manifest. */
  readonly definitions?: boolean;
  /** The profile the manifest records. */
  readonly profile?: string;
  /** The model's revision: the manifest's file name without `.json`. */
  readonly rev?: string;
}

const nonEmpty = (value: string | undefined): value is string => typeof value === "string" && value.trim().length > 0;

/** `path` relative to the project root with forward slashes, as the model's selection records it. */
const toProjectPath = (projectRoot: string, path: string): string =>
  relative(projectRoot, path).split("\\").join("/");

/**
 * The feature paths a selection records. The model wants files and folders relative to the project
 * root, with globs already expanded, while the command line gives them relative to the working folder.
 */
export const selectionPaths = async (options: {
  readonly cwd: string;
  readonly projectRoot: string;
  /** Feature files, folders or globs typed on the command line, relative to `cwd`. */
  readonly patterns?: readonly string[] | undefined;
}): Promise<string[]> => {
  const patterns = (options.patterns ?? []).filter(nonEmpty);
  const paths: string[] = [];
  const globs: string[] = [];
  for (const pattern of patterns) {
    if (hasGlobMagic(pattern)) {
      globs.push(pattern);
    } else {
      paths.push(toProjectPath(options.projectRoot, resolvePath(options.cwd, pattern)));
    }
  }
  for (const glob of globs) {
    // fast-glob wants forward slashes, so give it an absolute pattern written that way (Windows).
    const full = resolvePath(options.cwd, glob);
    const absolute = sep === "\\" ? full.split("\\").join("/") : full;
    const matched = (await expandFilePatterns([absolute], options.cwd)).filter((file) =>
      file.toLowerCase().endsWith(".feature")
    );
    if (matched.length === 0) {
      // A glob that matches nothing selects nothing. Dropping it would leave no path at all, which the
      // model reads as "no restriction" and so as the whole project. Keep the pattern as a path no
      // feature is under, so the selection stays empty (AM1205 says so).
      paths.push(toProjectPath(options.projectRoot, full));
    }
    for (const file of matched) {
      paths.push(toProjectPath(options.projectRoot, file));
    }
  }
  return Array.from(new Set(paths));
};

/**
 * AM1207: a feature path typed on the command line that does not exist. `run`, `steps` and `verify` check
 * it before anything loads, so every runner gets the same answer and a typo is an error, not a run or a
 * check with no tests in it. A glob is a pattern, not a path, so a glob that matches nothing is left to the
 * selection (AM1205, or AM1019 under Playwright). Paths are relative to the working folder, as the command
 * line gives them.
 */
const isLiteralPath = (pattern: string): boolean => pattern.trim().length > 0 && !isGlobPattern(pattern);

const doesNotExistUnder =
  (cwd: string) =>
  (pattern: string): boolean =>
    !existsSync(resolvePath(cwd, pattern));

const missingPathDiagnostic = (pattern: string): ProjectDiagnostic => ({
  code: AM1207,
  severity: "error",
  message:
    `Feature path "${pattern.split("\\").join("/")}" does not exist. ` +
    "Check the spelling; paths are relative to the folder you run from.",
});

/** The AM1207 diagnostics for the literal paths in `patterns` that `cwd` does not hold, one per path, in order. */
export const missingFeaturePaths = (cwd: string, patterns: readonly string[]): ProjectDiagnostic[] =>
  patterns.filter(isLiteralPath).filter(doesNotExistUnder(cwd)).map(missingPathDiagnostic);

/**
 * The step `autometa run` takes before it starts a Vitest, Jest or Playwright process: write the
 * project as a manifest (`autometa.project/v1`), and give the path back so the
 * runner is started with `AUTOMETA_MANIFEST` set. Every worker then reads the same project instead
 * of finding the config and listing the roots again.
 *
 * The manifest records what this run resolved, not what a worker would find on its own: the profile
 * (`-e`), the tag filter (`--tags` over the environment over the config) and the selection (`-g`,
 * `-m`, `--tags` and paths). Its `rev` includes the profile and the resolved config, so two profiles
 * never share a file.
 *
 * No step file is imported here. When the run's preflight ran, its model (`options.model`) carries every
 * definition and is written as it is: a definitions manifest, which a worker checks against what it
 * registers and against the step roots' globs (AM1010). Otherwise a static manifest is written, which lists
 * no steps and so is not checked. An `AUTOMETA_MANIFEST` the user already set is respected: nothing is
 * loaded or written, and the runner inherits it. Older manifests of the project are pruned as this one is
 * written (the newest ten stay).
 *
 * @returns what the runner should be given; never throws for a failure to write (AM1013 is a warning).
 */
export const prepareRunManifest = async (options: RunManifestOptions): Promise<RunManifest> => {
  const env = options.env ?? process.env;
  const own = env[MANIFEST_ENV_VAR]?.trim();
  if (own) {
    return { status: "user", path: resolvePath(options.cwd, own) };
  }

  const warn = options.warn ?? ((message: string) => console.warn(message));
  const model = options.model ?? (await loadStaticModel(options, env));
  try {
    const path = writeManifest(model, {
      ...(options.cacheDir ? { cacheDir: options.cacheDir } : {}),
      env,
    });
    return {
      status: "written",
      path,
      definitions: model.definitions === true,
      ...(model.profile ? { profile: model.profile.name } : {}),
      rev: model.rev,
    };
  } catch (error) {
    warn(
      `${AM1013} warning: Could not write the project manifest (${error instanceof Error ? error.message : String(error)}). ` +
        "The runner will resolve the project itself from the config, as it does without `autometa run`."
    );
    return { status: "failed" };
  }
};

/** The model of a static load: the config and the file lists, with no step file imported. */
const loadStaticModel = async (options: RunManifestOptions, env: NodeJS.ProcessEnv): Promise<ProjectModel> => {
  const selection: SelectionInput = {
    ...(options.groups && options.groups.length > 0 ? { groups: options.groups } : {}),
    ...(options.modules && options.modules.length > 0 ? { modules: options.modules } : {}),
    ...(nonEmpty(options.effectiveTags) ? { tags: options.effectiveTags.trim() } : {}),
    paths: await selectionPaths(options),
  };

  const loaded = await loadProject({
    cwd: options.cwd,
    loaded: { config: options.config, path: options.configPath },
    ...(nonEmpty(options.environment) ? { profile: options.environment.trim() } : {}),
    ...(nonEmpty(options.tags) ? { tags: options.tags.trim() } : {}),
    ...(options.noExclude ? { noExclude: true } : {}),
    env,
    // Static: the step files are not imported here, and a feature that does not parse is the runner's
    // to report, file by file, not a reason to stop every file.
    definitions: false,
    features: false,
    strict: options.strict === true,
  });
  return resolveLoadedProject(loaded, selection);
};
