import { relative, resolve } from "node:path";

import type { Config, ExecutorConfig } from "@autometa/config";
import type { FeatureFailure } from "@autometa/messages";
import { CucumberRunner } from "@autometa/runner";
import type { GlobalWorld, RunnerStepsSurface } from "@autometa/runner";
import { AM2108, type ProjectDiagnostic } from "@autometa/project";
import { toPosix } from "@autometa/project/pure";
import {
  getProject,
  featureEntry,
  NoStepsEnvironmentError,
  type FeatureEntry,
  type ProjectHandle,
  type ProjectModel,
} from "@autometa/project/runtime";
import type { RcHook, RcStep } from "@autometa/project/rc";

import { compileModules } from "../compiler/module-compiler";
import { importUrl } from "../loaders/import-url";
import { createCliRuntime } from "./cli-runtime";
import { registerFeaturesLegacy } from "./legacy-standalone";
import { StepLoadError } from "./step-load-error";

/** Everything the standalone runtime needs to put the discovered features into the runtime. */
export interface RegisterFeaturesOptions {
  /** The working folder. */
  readonly cwd: string;
  /** The config file's folder: the project root. */
  readonly projectRoot: string;
  /** Where compiled step bundles go. */
  readonly cacheDir: string;
  /** The config instance the CLI already loaded, so the project package does not run the file again. */
  readonly config: Config;
  /** The config file, absolute. */
  readonly configPath: string;
  /** The config resolved under the profile, with the run's tag filter and module selection. */
  readonly executorConfig: ExecutorConfig;
  /** The profile the CLI resolved (`-e`, `AUTOMETA_ENVIRONMENT` or the config's selector). */
  readonly environment: string;
  /** The feature files to run, absolute. */
  readonly featureFiles: readonly string[];
  /** `-g`: narrows the step roots when the config has `modules.relativeRoots`, as it always has here. */
  readonly groups?: readonly string[] | undefined;
  /** `-m`: as `groups`. */
  readonly modules?: readonly string[] | undefined;
  readonly runtime: ReturnType<typeof createCliRuntime>["runtime"];
  readonly hookLogger: ReturnType<typeof createCliRuntime>["hookLogger"];
  readonly dryRun?: boolean;
  /**
   * The model the run's preflight resolved, with every definition and the plan's recorded bindings. The
   * project is taken from it as it is, so nothing is resolved twice and each step runs the definition
   * the plan bound it to. Without it the project is resolved here, as it was before the preflight.
   */
  readonly model?: ProjectModel | undefined;
}

export interface RegisteredFeatures {
  /** Every steps environment the step and support files exported, for the definitions catalogue. */
  readonly environments: readonly RunnerStepsSurface<GlobalWorld>[];
  /**
   * The id the project model gives each step and hook definition the run registered, by the builder's own
   * definition object. The executor reports these ids, so the catalogue the Messages stream starts with
   * must use them too (`buildCatalogue`), not the builder's per-process counter.
   */
  readonly ids?: ReadonlyMap<object, string>;
  /**
   * The plan of each feature on a suite tree. A tree registers no builder environments of its own: the
   * executor builds one per feature node, and the project hands the run a copy of its plan whose steps and
   * hooks carry the model's ids and the author's call sites (`withStableIds`). Those copies are what the
   * executor runs and reports, so the catalogue reads them. A builder project leaves this empty.
   */
  readonly plans?: readonly CataloguePlan[];
  /**
   * The features that failed before any scenario ran (no steps environment for the node, D-63). Each is
   * already registered with the runtime as a failed scenario, so the console report and the exit code
   * show it; the Messages stream has no pickle for it, so `autometa run` hands these to it.
   */
  readonly failures?: readonly FeatureFailure[];
}

/** The steps and hooks of one plan, as the Messages catalogue reads them. */
export interface CataloguePlan {
  readonly stepsById: ReadonlyMap<string, RcStep>;
  readonly hooksById: ReadonlyMap<string, RcHook>;
}

/**
 * The diagnostics of a `ProjectError`. `featureEntry` comes from the runtime entry of `@autometa/project`,
 * a separate bundle from the main entry this file imports `ProjectDiagnostic` from, so the class is not the
 * same one and `instanceof` cannot tell: the name and the diagnostics can.
 */
const diagnosticsOf = (error: unknown): readonly ProjectDiagnostic[] => {
  const diagnostics = (error as { diagnostics?: unknown } | null)?.diagnostics;
  return error instanceof Error && error.name === "ProjectError" && Array.isArray(diagnostics)
    ? (diagnostics as ProjectDiagnostic[])
    : [];
};

/**
 * What failed, when the error is about this one feature and not the project: the feature fails and the run
 * goes on. `undefined` for any other error, which stops the run.
 */
const featureFailureOf = (error: unknown, featureFile: string, projectRoot: string): FeatureFailure | undefined => {
  if (error instanceof NoStepsEnvironmentError) {
    return { uri: error.uri, error, code: error.code, node: error.node };
  }
  // A feature that cannot be placed (AM2108) is thrown before any file is imported, so it says
  // nothing about the other features. Any other project error (a stale manifest, say) stops the run.
  const diagnostics = diagnosticsOf(error);
  if (diagnostics.length > 0 && diagnostics.every((diagnostic) => diagnostic.code === AM2108)) {
    const [first] = diagnostics;
    return {
      uri: first?.uri ?? toPosix(relative(projectRoot, featureFile)),
      error,
      code: AM2108,
      ...(first?.node !== undefined ? { node: first.node } : {}),
    };
  }
  return undefined;
};

/** What the Messages stream calls each hook the tree executor registers for itself, by the kind of hook it is. */
const EXECUTOR_HOOK_NAMES: Readonly<Record<string, string>> = {
  afterScenario: "Autometa: scenario cleanups",
  beforeFeature: "Autometa: feature store",
  afterFeature: "Autometa: feature cleanups",
  afterRule: "Autometa: rule cleanups",
};

/** The hook as the catalogue lists it: named, and with no source, since the executor's own file is not the project's. */
const executorHook = (hook: RcHook): RcHook => {
  const { source: _source, ...rest } = hook;
  return { ...rest, description: EXECUTOR_HOOK_NAMES[hook.type] ?? `Autometa: ${hook.type}` };
};

/** True for a feature placed on a suite tree: its definitions come with the tree the project collected. */
const isTreeEntry = (entry: FeatureEntry): boolean => "tree" in entry.definitions;

/** The model as a static one: no definitions to check against, and so no recorded bindings. */
const withoutDefinitions = (model: ProjectModel): ProjectModel => {
  const { bindings: _bindings, ...rest } = model;
  return { ...rest, definitions: false };
};

/** `AUTOMETA_STANDALONE_LEGACY=1` (or `true`, `yes`, `on`) selects the earlier loading and scoping code. */
export const standaloneLegacyRequested = (env: NodeJS.ProcessEnv = process.env): boolean =>
  /^(1|true|yes|on)$/iu.test(env.AUTOMETA_STANDALONE_LEGACY?.trim() ?? "");

/**
 * The executor reads AUTOMETA_DRY_RUN while it registers a feature's plan. The flag is set for that
 * registration only, so a standalone dry run does not leak it into the calling process.
 */
const withDryRun = <T>(dryRun: boolean | undefined, register: () => T): T => {
  if (!dryRun) {
    return register();
  }
  const previous = process.env.AUTOMETA_DRY_RUN;
  process.env.AUTOMETA_DRY_RUN = "1";
  try {
    return register();
  } finally {
    if (previous === undefined) {
      delete process.env.AUTOMETA_DRY_RUN;
    } else {
      process.env.AUTOMETA_DRY_RUN = previous;
    }
  }
};

type Loaders = Readonly<Record<string, () => unknown>>;

interface CompiledLoaders {
  readonly loaders: Loaders;
  /** True when a step's call site in the bundle maps back to the file it was written in. */
  readonly mapsToSource: boolean;
}

/**
 * Bundles every event, support and step file the project lists, without running any of them, and
 * returns one loader per file. The bundle is built once; `featureEntry` then runs only the files a
 * feature's node can see, in the order it lists them, so the same steps environments and the same
 * definitions are shared by every feature in the run.
 *
 * A file that fails to compile is a load error (AM1109, exit 3) naming every file in the bundle.
 */
const compileLoaders = async (
  files: readonly string[],
  options: RegisterFeaturesOptions
): Promise<CompiledLoaders> => {
  if (files.length === 0) {
    return { loaders: {}, mapsToSource: true };
  }
  const { projectRoot, cacheDir, executorConfig } = options;
  try {
    const compiled = await compileModules(files, {
      cwd: projectRoot,
      cacheDir,
      lazy: true,
      ...(executorConfig.builder ? { builder: executorConfig.builder } : {}),
    });
    const bundle = (await import(importUrl(compiled.bundlePath))) as { loaders?: Loaders; default?: Loaders };
    // Call-site capture maps a bundle frame back through the bundle's inline source map, in any
    // cache folder. Another source map setting reports the bundle's own path as the file of every step.
    const sourcemap = executorConfig.builder?.sourcemap;
    return {
      loaders: bundle.loaders ?? bundle.default ?? {},
      mapsToSource: sourcemap === undefined || sourcemap === "inline",
    };
  } catch (error) {
    throw new StepLoadError(error, files.map((file) => relative(projectRoot, file) || file));
  }
};

/**
 * Places every feature on its node and registers it with the runtime. This is the standalone
 * runtime's half of the project model: the node, the step files and the steps environment of a
 * feature come from `featureEntry` in `@autometa/project/runtime`, the function the Vitest, Jest and
 * Playwright adapters call, so the same project gives the same answer under every runner. What stays
 * here is what only this runtime does: bundling the files with esbuild, running them lazily, and
 * handing each feature's plan to the CLI's own executor runtime.
 *
 * `AUTOMETA_MANIFEST` is read exactly as the adapters read it: when it names a manifest, the project
 * (profile, file lists) comes from that file instead of the config. `AUTOMETA_STANDALONE_LEGACY=1`
 * goes back to the earlier code for one minor release.
 *
 * A feature whose node has no steps environment (AM2112), or that cannot be placed on a node (AM2108),
 * fails that feature, and the run goes on (D-63), as under Vitest, Jest and Playwright.
 *
 * @throws StepLoadError (AM1109) when a step or support file fails to compile or throws while it loads.
 * @throws ProjectError (AM1010, AM1011) for a bad manifest.
 */
export async function registerFeatures(options: RegisterFeaturesOptions): Promise<RegisteredFeatures> {
  if (standaloneLegacyRequested()) {
    return registerFeaturesLegacy(options);
  }

  const { cwd, projectRoot, executorConfig, featureFiles, runtime, hookLogger } = options;
  const resolved = await getProject({
    cwd,
    loaded: { config: options.config, path: options.configPath },
    profile: options.environment,
    groups: options.groups,
    modules: options.modules,
    model: options.model,
  });
  // The support roots load too, as they always have in this runtime (the adapters skip them).
  const { events = [], support = [], steps = [] } = resolved.model.files ?? {};
  const { loaders, mapsToSource } = await compileLoaders(
    [...events, ...support, ...steps].map((file) => resolve(resolved.root, file)),
    options
  );

  // A manifest that lists every step is checked against the steps a run registers (AM1010), by the
  // file each was registered in. The bundle carries an inline source map and call-site capture maps a
  // step back to the user's own file, so the check holds here as it does in the adapters. When it
  // cannot (a custom cache folder, a different source map setting), every step would report the
  // bundle as its file and a current manifest would read as stale: the check is skipped, and the file
  // lists, profile and scope rules are still the manifest's.
  // The recorded bindings go with it: they name definitions by the same ids, which the bundle's file
  // names would change, so each step is matched here as it was.
  const project: ProjectHandle =
    resolved.model.definitions === true && !mapsToSource
      ? { ...resolved, model: withoutDefinitions(resolved.model) }
      : resolved;

  const load = (file: string): unknown => {
    const loader = loaders[file.replace(/\\/gu, "/")];
    if (!loader) {
      throw new StepLoadError(`"${file}" was listed by the project but not bundled`, [file]);
    }
    return Promise.resolve(loader()).catch((error: unknown) => {
      throw error instanceof StepLoadError ? error : new StepLoadError(error, [relative(projectRoot, file) || file]);
    });
  };

  // A project with features and no step files still runs, and reports every step undefined.
  let empty: RunnerStepsSurface<GlobalWorld> | undefined;
  const fallbackEnvironment = (): never => {
    empty ??= CucumberRunner.builder<GlobalWorld>().steps() as unknown as RunnerStepsSurface<GlobalWorld>;
    return empty as never;
  };

  const environments = new Set<RunnerStepsSurface<GlobalWorld>>();
  const plans: CataloguePlan[] = [];
  const ids = new Map<object, string>();
  const failures: FeatureFailure[] = [];
  for (const featureFile of featureFiles) {
    let entry: FeatureEntry;
    try {
      entry = await featureEntry(featureFile, load, {
        project,
        fallbackEnvironment,
      });
    } catch (error) {
      const failure = featureFailureOf(error, featureFile, projectRoot);
      // A feature that fails alone (D-63) fails that feature, as the Vitest, Jest and Playwright adapters
      // do; the other features still run. Registered as a load failure, so another feature's focus, a
      // skip or a mode cannot hide it.
      if (!failure || !runtime.loadFailure) {
        throw error;
      }
      runtime.loadFailure(failure.uri, error as Error);
      failures.push(failure);
      continue;
    }
    const environment = entry.environment as unknown as RunnerStepsSurface<GlobalWorld>;
    if (isTreeEntry(entry)) {
      // The tree's environment is rebuilt for each feature and holds the executor's own counter ids and
      // call sites; the entry's plan is the one the run executes, so that is what the catalogue lists.
      const declared = new Set(entry.definitions.hookDefinitions.map((hook) => hook.id));
      const hooksById = new Map<string, RcHook>();
      for (const [id, hook] of entry.plan.hooksById) {
        // A hook the author did not declare is the executor's own (it ends a scenario's cleanups, say). It has no file of
        // the project's, so it is listed by name, and its events are written like any hook's: a failing cleanup shows.
        hooksById.set(id, declared.has(hook.id) ? hook : executorHook(hook));
      }
      plans.push({ stepsById: entry.plan.stepsById, hooksById });
    } else {
      for (const exported of entry.definitions.allEnvironments) {
        environments.add(exported as unknown as RunnerStepsSurface<GlobalWorld>);
      }
      environments.add(environment);
    }
    for (const [definition, id] of entry.definitions.idOf) {
      ids.set(definition, id);
    }
    for (const [hook, id] of entry.definitions.hookIdOf) {
      ids.set(hook, id);
    }

    // Legacy compatibility for any code that relies on CucumberRunner.steps().
    CucumberRunner.setSteps(environment);
    withDryRun(options.dryRun, () => {
      const coordinated = environment.coordinateFeature({
        feature: entry.feature,
        // The plan is the environment's, with this feature's scopes added: the same shape the runner expects.
        plan: entry.plan as never,
        config: executorConfig,
        runtime,
        hookLogger,
      });
      coordinated.register(runtime);
    });
  }

  return { environments: Array.from(environments), ids, failures, plans };
}
