import { relative, resolve } from "node:path";

import type { Metafile } from "esbuild";
import type { Config, ExecutorConfig } from "@autometa/config";
import { registerFeaturePlan, type ExecuteFeatureOptions } from "@autometa/executor";
import type { FeatureFailure } from "@autometa/messages";
import { AM2108, type ProjectDiagnostic } from "@autometa/project";
import { toPosix } from "@autometa/project/pure";
import { resetTreeRegistry } from "@autometa/project/tree";
import {
  getProject,
  featureEntry,
  type FeatureEntry,
  type FeatureHost,
  type ProjectHandle,
  type ProjectModel,
  type RunHook,
  type RunStep,
} from "@autometa/project/runtime";
import { createTreeEnvironment } from "@autometa/suite-tree";

import { ModuleCacheLinkError } from "../compiler/module-cache-link";
import { compileModules } from "../compiler/module-compiler";
import { importFresh } from "../loaders/import-fresh";
import { quarantinedPickles } from "./quarantined-pickles";
import { createCliRuntime } from "./cli-runtime";
import { StepLoadError, loadFailure } from "./step-load-error";
import { SERIAL_TAG, carriesTag } from "./workers/serial";

/** Everything the standalone runtime needs to put the discovered features into the runtime. */
export interface RegisterFeaturesOptions {
  /** The working folder. */
  readonly cwd: string;
  /** The config file's folder: the project root. */
  readonly projectRoot: string;
  /** Where compiled step bundles go. */
  readonly cacheDir: string;
  /** The config instance the CLI already loaded, so the project package does not run the file again. */
  readonly config?: Config | undefined;
  /** The config file, absolute. */
  readonly configPath?: string | undefined;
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
  readonly dryRun?: boolean;
  /** `--retries`: how many times a scenario that fails is run again. Set as `AUTOMETA_RETRIES` while the features register. */
  readonly retries?: number;
  /** `--repeat`: how many times each scenario is run. Set as `AUTOMETA_REPEAT` while the features register. */
  readonly repeat?: number;
  /** `--strict`: a quarantined scenario that passes fails the run (AM7005). Set as `AUTOMETA_STRICT` while the features register. */
  readonly strict?: boolean;
  /**
   * The quarantine file holds no scenario: each runs, and fails, as any other (a load, performance-mode PF10). The
   * pickles its entries would have held are named in the result.
   */
  readonly ignoreQuarantine?: boolean;
  /**
   * The model the run's preflight resolved, with every definition and the plan's recorded bindings. The
   * project is taken from it as it is, so nothing is resolved twice and each step runs the definition
   * the plan bound it to. Without it the project is resolved here, as it was before the preflight.
   */
  readonly model?: ProjectModel | undefined;
  /**
   * The host the features run on. Absent: the standalone runtime, one process, which is the whole run (D-109), as the
   * command's process is in a run with workers. A worker passes its own, which reads the run from that process (D-147).
   */
  readonly host?: FeatureHost | undefined;
  /**
   * The bundle another process already compiled. It is imported and nothing is compiled, so a worker process
   * registers a feature without esbuild (D-144 item 3).
   */
  readonly bundle?: RunBundle | undefined;
  /**
   * Called after each feature file is registered, or has failed alone (with why), so the caller can mark what the file registered.
   * `serial` is whether a `@serial` tag is written anywhere in the file (D-146); a feature that failed alone has none.
   */
  readonly onFeature?: ((featureFile: string, registered: RegisteredFile) => void) | undefined;
}

export interface RegisteredFeatures {
  /**
   * The plan of each feature. The tree's executor builds one environment per feature node, and the project hands the
   * run a copy of its plan whose steps and hooks carry the model's ids and the author's call sites (`withStableIds`).
   * Those copies are what the executor runs and reports, so the catalogue the Messages stream starts with reads them.
   */
  readonly plans: readonly CataloguePlan[];
  /**
   * The features that failed before any scenario ran (the feature cannot be placed, AM2108, D-63). Each is already
   * registered with the runtime as a failed scenario, so the console report and the exit code show it; the Messages
   * stream has no pickle for it, so `autometa run` hands these to it.
   */
  readonly failures?: readonly FeatureFailure[];
  /**
   * The project model this run resolved: the profile, the file lists, the selection and, when the run has them, every
   * definition and the plan's recorded bindings. It is what a process that runs part of this run has to be handed to
   * see what this run resolved.
   */
  readonly model: ProjectModel;
  /**
   * The bundle this run compiled and imported, or `undefined` when the project lists no event, support or step file.
   * Its folder belongs to this process and is removed when it exits.
   */
  readonly bundle?: RunBundle;
  /** With `ignoreQuarantine`: what the quarantine file would have held, each as `quarantinedKey` names it. */
  readonly quarantined: ReadonlySet<string>;
}

/** A scenario's pickle among a project's: its feature's uri and its id. */
export const quarantinedKey = (uri: string | undefined, pickleId: string | undefined): string => `${uri}#${pickleId}`;

/** The compiled bundle of a run's event, support and step files. */
export interface RunBundle {
  /** The bundle file, absolute. Another process imports this file instead of compiling the project again. */
  readonly path: string;
  /** The run's own folder under the cache folder, which holds the bundle. */
  readonly outDir: string;
  /** esbuild's account of the bundle: its inputs and what each imports. */
  readonly metafile?: Metafile;
}

/** The steps and hooks of one plan, as the Messages catalogue reads them. */
export interface CataloguePlan {
  readonly stepsById: ReadonlyMap<string, RunStep>;
  readonly hooksById: ReadonlyMap<string, RunHook>;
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
  // A feature that cannot be placed (AM2108) is thrown before any file is imported, so it says
  // nothing about the other features. Any other project error (a stale manifest, say) stops the run.
  const diagnostics = diagnosticsOf(error);
  // A feature that a run declaration reaches on a host that is not the whole run (AM2534, D-147 item 2) fails alone too.
  if (error instanceof Error && (error as { code?: unknown }).code === AM2534) {
    return { uri: toPosix(relative(projectRoot, featureFile)), error, code: AM2534 };
  }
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

/** The code of a feature that a run declaration reaches on a process that is not the whole run. */
const AM2534 = "AM2534";

/** What the Messages stream calls each hook the tree executor registers for itself, by the kind of hook it is. */
const EXECUTOR_HOOK_NAMES: Readonly<Record<string, string>> = {
  afterScenario: "Autometa: scenario cleanups",
  beforeFeature: "Autometa: feature store",
  afterFeature: "Autometa: feature cleanups",
  afterRule: "Autometa: rule cleanups",
};

/** The hook as the catalogue lists it: named, and with no source, since the executor's own file is not the project's. */
const executorHook = (hook: RunHook): RunHook => {
  const { source: _source, ...rest } = hook;
  return { ...rest, description: EXECUTOR_HOOK_NAMES[hook.type] ?? `Autometa: ${hook.type}` };
};

/** The model as a static one: no definitions to check against, and so no recorded bindings. */
const withoutDefinitions = (model: ProjectModel): ProjectModel => {
  const { bindings: _bindings, ...rest } = model;
  return { ...rest, definitions: false };
};

/**
 * The executor reads AUTOMETA_DRY_RUN, AUTOMETA_RETRIES, AUTOMETA_REPEAT and AUTOMETA_STRICT while it registers a feature's plan. They are
 * set for that registration only, so a standalone dry run, `--retries` or `--repeat` does not leak into the calling process.
 */
const withRunEnv = <T>(
  settings: {
    readonly dryRun: boolean | undefined;
    readonly retries: number | undefined;
    readonly repeat: number | undefined;
    readonly strict?: boolean | undefined;
  },
  register: () => T
): T => {
  const changes: Array<readonly [string, string]> = [
    ...(settings.dryRun ? ([["AUTOMETA_DRY_RUN", "1"]] as const) : []),
    ...(settings.retries !== undefined ? ([["AUTOMETA_RETRIES", String(settings.retries)]] as const) : []),
    ...(settings.repeat !== undefined ? ([["AUTOMETA_REPEAT", String(settings.repeat)]] as const) : []),
    ...(settings.strict ? ([["AUTOMETA_STRICT", "1"]] as const) : []),
  ];
  if (changes.length === 0) {
    return register();
  }
  const previous = changes.map(([name]) => [name, process.env[name]] as const);
  for (const [name, value] of changes) {
    process.env[name] = value;
  }
  try {
    return register();
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
};

type Loaders = Readonly<Record<string, () => unknown>>;

interface CompiledLoaders {
  readonly loaders: Loaders;
  /** The compiled bundle; `undefined` when there was nothing to compile. */
  readonly bundle?: RunBundle;
  /** True when a step's call site in the bundle maps back to the file it was written in. */
  readonly mapsToSource: boolean;
}

/**
 * Bundles every event, support and step file the project lists, without running any of them, and
 * returns one loader per file. The bundle is built once; `featureEntry` then runs only the files a
 * feature's node can see, in the order it lists them, so the same steps environments and the same
 * definitions are shared by every feature in the run.
 *
 * A file that fails to compile is a load error (AM1109, exit 3) naming every file in the bundle; a diagnostic it throws is reported as itself.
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
    // A bundle another process compiled is imported as it is.
    const compiled = options.bundle
      ? { bundlePath: options.bundle.path, outDir: options.bundle.outDir, metafile: options.bundle.metafile }
      : await compileModules(files, {
          cwd: projectRoot,
          cacheDir,
          lazy: true,
          ...(executorConfig.builder ? { builder: executorConfig.builder } : {}),
        });
    // The suite tree's registry is reset for every run, so a bundle another run in this process already
    // evaluated would register nothing: the bundle is imported afresh, in either format.
    const imported = (await importFresh(compiled.bundlePath)) as { loaders?: Loaders; default?: Loaders };
    // Call-site capture maps a bundle frame back through the bundle's inline source map, in any
    // cache folder. Another source map setting reports the bundle's own path as the file of every step.
    const sourcemap = executorConfig.builder?.sourcemap;
    return {
      loaders: imported.loaders ?? imported.default ?? {},
      bundle: {
        path: compiled.bundlePath,
        outDir: compiled.outDir,
        ...(compiled.metafile ? { metafile: compiled.metafile } : {}),
      },
      mapsToSource: sourcemap === undefined || sourcemap === "inline",
    };
  } catch (error) {
    if (error instanceof ModuleCacheLinkError) {
      throw error;
    }
    throw loadFailure(error, files.map((file) => relative(projectRoot, file) || file));
  }
};

/** What the standalone runtime calls on a feature's environment: the one the tree's executor built for it. */
interface FeatureEnvironment {
  coordinateFeature(options: {
    readonly feature: FeatureEntry["feature"];
    readonly plan: never;
    readonly config: ExecutorConfig;
    readonly runtime: RegisterFeaturesOptions["runtime"];
    /** Registers the plan with the runtime, in place of the coordinator's own, to hand it the feature's quarantine entries. */
    readonly registerPlan: (options: ExecuteFeatureOptions<unknown>) => void;
  }): { register(runtime: RegisterFeaturesOptions["runtime"]): void };
}

/**
 * Places every feature on its node and registers it with the runtime. This is the standalone
 * runtime's half of the project model: the node, the step files and the environment of a
 * feature come from `featureEntry` in `@autometa/project/runtime`, the function the Vitest, Jest and
 * Playwright adapters call, so the same project gives the same answer under every runner. What stays
 * here is what only this runtime does: bundling the files with esbuild, running them lazily, and
 * handing each feature's plan to the CLI's own executor runtime.
 *
 * `AUTOMETA_MANIFEST` is read exactly as the adapters read it: when it names a manifest, the project
 * (profile, file lists) comes from that file instead of the config.
 *
 * A feature that cannot be placed on a node (AM2108) fails that feature, and the run goes on (D-63), as
 * under Vitest, Jest and Playwright. A project whose files make no suite tree still runs, and reports
 * every step undefined.
 *
 * @throws StepLoadError (AM1109) when a step or support file fails to compile or throws something that is not a diagnostic while it loads.
 * @throws ProjectError (the diagnostic's own code, `loading`, exit code 3) when a file throws a diagnostic while it loads.
 * @throws ProjectError (AM1010, AM1011) for a bad manifest.
 */
export async function registerFeatures(options: RegisterFeaturesOptions): Promise<RegisteredFeatures> {
  const registrar = await prepareFeatureRegistration(options);
  const plans: CataloguePlan[] = [];
  const failures: FeatureFailure[] = [];
  const quarantined = new Set<string>();
  for (const featureFile of options.featureFiles) {
    const registered = await registrar.register(featureFile);
    registered.quarantined?.forEach((key) => quarantined.add(key));
    if (registered.plan) {
      plans.push(registered.plan);
    }
    if (registered.failure) {
      failures.push(registered.failure);
    }
    options.onFeature?.(featureFile, registered);
  }

  return { failures, plans, quarantined, model: registrar.model, ...(registrar.bundle ? { bundle: registrar.bundle } : {}) };
}

/** What registering one feature file came to. */
export interface RegisteredFile {
  /** The feature's plan, as the catalogue reads it. Absent when the feature failed alone. */
  readonly plan?: CataloguePlan;
  /** Why the feature failed before any scenario ran; it is registered as a failed scenario. */
  readonly failure?: FeatureFailure;
  /** Whether a `@serial` tag is written anywhere in the feature file: on the feature, a rule, a scenario, an outline or an Examples block. */
  readonly serial?: boolean;
  /**
   * What the runtime was given to register the feature, which its hooks can be run from without its scenarios: the
   * command's process of a run with workers runs `BeforeRun` this way. Absent when the feature failed alone.
   */
  readonly runHooks?: ExecuteFeatureOptions<unknown> | undefined;
  /** With `ignoreQuarantine`: the feature's scenarios that the quarantine file would have held. */
  readonly quarantined?: readonly string[] | undefined;
}

/**
 * The project resolved, the files bundled and the registry reset, ready to register feature files one at a time: the
 * first half of {@link registerFeatures}, and what a worker process uses to register the files it is handed (D-144).
 */
export interface FeatureRegistrar {
  /** The project model this run resolved. */
  readonly model: ProjectModel;
  /** The bundle this process compiled or imported, or `undefined` when the project lists no event, support or step file. */
  readonly bundle?: RunBundle;
  /**
   * Registers one feature file with the runtime. A feature that fails alone (AM2108, AM2534) is registered as a load failure
   * and returned as `failure`; any other error stops the run and is thrown.
   */
  register(featureFile: string): Promise<RegisteredFile>;
}

/** Resolves the project, bundles its files and resets the suite tree's registry. See {@link registerFeatures}. */
export async function prepareFeatureRegistration(
  options: Omit<RegisterFeaturesOptions, "featureFiles"> & { readonly featureFiles?: readonly string[] }
): Promise<FeatureRegistrar> {
  const { cwd, projectRoot, executorConfig, runtime } = options;
  const resolved = await getProject({
    cwd,
    // A worker process is handed the model and never reads the config: there is nothing to resolve.
    ...(options.config && options.configPath ? { loaded: { config: options.config, path: options.configPath } } : {}),
    profile: options.environment,
    groups: options.groups,
    modules: options.modules,
    model: options.model,
  });
  // The suite tree's registry is process-wide, and the run's own preflight may have filled it from the config's file
  // lists. What a feature runs on is what the files this run loads registered, the manifest's list when it names one.
  resetTreeRegistry();
  // The support roots load too, as they always have in this runtime (the adapters skip them).
  const { events = [], support = [], steps = [] } = resolved.model.files ?? {};
  const { loaders, bundle, mapsToSource } = await compileLoaders(
    [...events, ...support, ...steps].map((file) => resolve(resolved.root, file)),
    options as RegisterFeaturesOptions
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
      throw error instanceof StepLoadError ? error : loadFailure(error, [relative(projectRoot, file) || file]);
    });
  };

  const host: FeatureHost = options.host ?? {
    // One process runs every feature file of the command, so it is the whole run (D-109): the run's fixtures and hooks load.
    name: "the standalone runtime",
    wholeRun: true,
  };

  return {
    model: project.model,
    ...(bundle ? { bundle } : {}),
    async register(featureFile) {
      let entry: FeatureEntry;
      try {
        entry = await featureEntry(featureFile, load, {
          project,
          // A project with features and no step files still runs, and reports every step undefined: its
          // environments are built by the suite tree's own executor, as a tree's are.
          executor: { createEnvironment: createTreeEnvironment },
          host,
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
        return { failure };
      }
      // The tree's environment is rebuilt for each feature and holds the executor's own counter ids and
      // call sites; the entry's plan is the one the run executes, so that is what the catalogue lists.
      const declared = new Set(entry.definitions.hookDefinitions.map((hook) => hook.id));
      const hooksById = new Map<string, RunHook>();
      for (const [id, hook] of entry.plan.hooksById) {
        // A hook the author did not declare is the executor's own (it ends a scenario's cleanups, say). It has no file of
        // the project's, so it is listed by name, and its events are written like any hook's: a failing cleanup shows.
        hooksById.set(id, declared.has(hook.id) ? hook : executorHook(hook));
      }

      const environment = entry.environment as unknown as FeatureEnvironment;
      let runHooks: ExecuteFeatureOptions<unknown> | undefined;
      withRunEnv({ dryRun: options.dryRun, retries: options.retries, repeat: options.repeat, strict: options.strict }, () => {
        const coordinated = environment.coordinateFeature({
          feature: entry.feature,
          // The plan is the environment's, with this feature's scopes added: the same shape the runner expects.
          plan: entry.plan as never,
          config: executorConfig,
          runtime,
          // The quarantine file's entries that hold in this feature: a scenario one names is held when it fails (D-129).
          registerPlan: (registration) => {
            runHooks = registration;
            registerFeaturePlan({ ...registration, quarantine: options.ignoreQuarantine ? [] : entry.quarantine });
          },
        });
        coordinated.register(runtime);
      });
      const quarantined = options.ignoreQuarantine
        ? quarantinedPickles(entry.feature, entry.quarantine).map((id) => quarantinedKey(entry.feature.uri, id))
        : undefined;
      return {
        plan: { stepsById: entry.plan.stepsById, hooksById },
        serial: carriesTag(entry.feature, SERIAL_TAG),
        runHooks,
        ...(quarantined ? { quarantined } : {}),
      };
    },
  };
}
