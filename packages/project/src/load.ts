import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { resolveEnvironmentOverride, type Config, type ExecutorConfig } from "@autometa/config";
import { parseGherkin, type SimpleFeature, type SimpleRule } from "@autometa/gherkin";
import jiti from "jiti";

import { ProjectError } from "./diagnostics";
import { requireConfig } from "./find-config";
import {
  resolveProject,
  type FeatureInput,
  type HookInput,
  type ProfileModel,
  type ProjectDiagnostic,
  type ProjectFiles,
  type ProjectInput,
  type ProjectModel,
  type ScenarioInput,
  type SelectionInput,
  type StepInput,
} from "./pure";
import { collectDefinitions, scopeIndexFor, type LiveDefinitions } from "./rc";
import { expandRoots, toRelative } from "./roots";
import { checkUnknownKeys } from "./unknown-keys";

export interface LoadProjectOptions {
  /** Where the config search starts, and what `config` is relative to. Defaults to `process.cwd()`. */
  readonly cwd?: string | undefined;
  /** An explicit config file (`-c`), relative to `cwd`. Else `AUTOMETA_CONFIG`, else the upward search. */
  readonly config?: string | undefined;
  /** The profile (`-e`). Else `AUTOMETA_ENVIRONMENT`, else the config's selector, else `default`. */
  readonly profile?: string | undefined;
  /** Environment the config and profile lookups read. Defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv | undefined;
  /**
   * Import the event, support and step files and collect the steps and hooks they register. Off
   * (the default) the load runs the config file and nothing else, which is what `list` and a
   * runner's fallback need.
   */
  readonly definitions?: boolean | undefined;
  /** Parse the feature files. Default `true`. */
  readonly features?: boolean | undefined;
  /** Hash the config and the loaded files, for `rev`. Default `true`. */
  readonly fingerprints?: boolean | undefined;
  /** Treat every unknown config key as an error (AM1004). */
  readonly strict?: boolean | undefined;
  /**
   * How a file is imported when `definitions` is on. It must return the module's exports. The
   * default is jiti, which runs TypeScript directly; the CLI passes its own bundler's loader.
   */
  readonly importFile?: ((absolutePath: string) => unknown) | undefined;
  /** A config the caller has already loaded, so nothing is searched for or imported. */
  readonly loaded?: { readonly config: Config; readonly path: string } | undefined;
}

export interface LoadedProject {
  /** The project root: the config's folder. */
  readonly root: string;
  readonly configPath: string;
  /** What `resolveProject` takes. */
  readonly input: ProjectInput;
  /** The config resolved under the profile. */
  readonly resolved: ExecutorConfig;
  /** The parsed feature files, by project-relative uri (empty when `features` is off). */
  readonly parsedFeatures: ReadonlyMap<string, SimpleFeature>;
  /** The live handlers, when `definitions` was on. They stay in this process. */
  readonly live?: LiveDefinitions | undefined;
}

const sha1 = (text: string): string => createHash("sha1").update(text).digest("hex");

const isConfig = (value: unknown): value is Config =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Config).resolve === "function" &&
  typeof (value as Config).current === "function";

const loadConfigFile = (configPath: string): Config => {
  const loader = jiti(dirname(configPath), { interopDefault: true });
  const loaded = loader(configPath) as { default?: unknown } | unknown;
  const candidate = (loaded as { default?: unknown })?.default ?? loaded;
  if (!isConfig(candidate)) {
    throw new Error(`Found config at ${configPath} but it does not export a Config instance.`);
  }
  return candidate;
};

const profileFor = (config: Config, name: string, flag: string | undefined, env: NodeJS.ProcessEnv): ProfileModel => {
  const defined = Object.keys(config.source?.environments ?? {}).filter((entry) => entry !== "default");
  const fromEnv = resolveEnvironmentOverride(env);
  const source: ProfileModel["source"] = flag
    ? "flag"
    : fromEnv
      ? "env-var"
      : name === "default"
        ? "default"
        : "selector";
  return { name, source, available: ["default", ...defined] };
};

const locationLine = (element: { readonly location?: { readonly line: number } }): number => element.location?.line ?? 0;

const scenarioInputs = (feature: SimpleFeature): ScenarioInput[] => {
  const inputs: ScenarioInput[] = [];
  const add = (element: SimpleFeature["elements"][number] | SimpleRule["elements"][number], rule?: SimpleRule): void => {
    if ("elements" in element) {
      return;
    }
    const outline = "exampleGroups" in element;
    inputs.push({
      id: element.id,
      name: element.name,
      line: locationLine(element),
      kind: outline ? "outline" : "scenario",
      ...(rule ? { rule: rule.name, ruleTags: rule.tags } : {}),
      tags: element.tags,
      ...(outline
        ? {
            examples: element.exampleGroups.reduce((total, group) => total + group.tableBody.length, 0),
          }
        : {}),
    });
  };
  for (const element of feature.elements) {
    if ("elements" in element) {
      for (const child of element.elements) {
        add(child, element);
      }
    } else {
      add(element);
    }
  }
  return inputs;
};

/** The model's input for one parsed feature file. `uri` is relative to the project root. */
export const featureInputFor = (uri: string, feature: SimpleFeature, hash?: string): FeatureInput => ({
  uri,
  name: feature.name,
  tags: feature.tags,
  ...(hash !== undefined ? { hash } : {}),
  scenarios: scenarioInputs(feature),
});

const readText = (file: string): string => readFileSync(file, "utf8");

/**
 * Loads the project: finds the config (once, the same way for every consumer), runs it, resolves
 * the profile, and lists the files its roots match. With `definitions: true` it also imports the
 * event, support and step files and records what they register.
 *
 * Nothing here applies a selection: the project is loaded whole, and `resolveProject` marks what
 * `-g`, `-m`, `--tags` and paths select. `loadProject` can be called many times in one process.
 */
export const loadProject = async (options: LoadProjectOptions = {}): Promise<LoadedProject> => {
  const env = options.env ?? process.env;
  const cwd = resolve(options.cwd ?? process.cwd());

  let config: Config;
  let configPath: string;
  if (options.loaded) {
    config = options.loaded.config;
    configPath = resolve(options.loaded.path);
  } else {
    const found = options.config?.trim()
      ? requireConfig({ cwd, configPath: options.config, env })
      : requireConfig({ cwd, env });
    configPath = found.path;
    config = loadConfigFile(found.path);
  }
  const root = dirname(configPath);

  const diagnostics: ProjectDiagnostic[] = [];
  const keyFindings = checkUnknownKeys(config, { strict: options.strict === true, configPath });
  const keyErrors = keyFindings.filter((finding) => finding.severity === "error");
  if (keyErrors.length > 0) {
    throw new ProjectError(keyErrors);
  }
  diagnostics.push(...keyFindings);

  // The flag wins, then AUTOMETA_ENVIRONMENT (read from `options.env`, which `Config.resolve` itself does
  // not take), then the config's selector.
  const environment = options.profile ?? resolveEnvironmentOverride(env);
  const resolved = config.resolve(environment ? { environment } : {});
  const configData: unknown = JSON.parse(JSON.stringify(resolved.config));
  const profile = profileFor(config, resolved.environment, options.profile, env);

  const fingerprints = options.fingerprints !== false;
  const roots = await expandRoots(resolved.config as Parameters<typeof expandRoots>[0], root);
  const files: ProjectFiles = {
    events: roots.events.map((file) => toRelative(root, file)),
    support: roots.support.map((file) => toRelative(root, file)),
    steps: roots.steps.map((file) => toRelative(root, file)),
  };

  const fileHashes: Record<string, string> = {};
  if (fingerprints) {
    for (const file of [...roots.events, ...roots.support, ...roots.steps]) {
      fileHashes[toRelative(root, file)] = sha1(readText(file));
    }
  }

  const parsedFeatures = new Map<string, SimpleFeature>();
  const features: FeatureInput[] = [];
  if (options.features !== false) {
    for (const file of roots.features) {
      const uri = toRelative(root, file);
      const text = readText(file);
      const feature = parseGherkin(text);
      if (!feature.uri) {
        feature.uri = uri;
      }
      parsedFeatures.set(uri, feature);
      features.push(featureInputFor(uri, feature, fingerprints ? sha1(text) : undefined));
    }
  }

  let steps: readonly StepInput[] = [];
  let hooks: readonly HookInput[] | undefined;
  let live: LiveDefinitions | undefined;
  if (options.definitions === true) {
    const importFile =
      options.importFile ??
      ((() => {
        const loader = jiti(root, { interopDefault: true });
        return (file: string): unknown => loader(file);
      })());
    const imported: unknown[] = [];
    for (const file of [...roots.events, ...roots.support, ...roots.steps]) {
      imported.push(await importFile(file));
    }
    live = collectDefinitions(imported, { root, index: scopeIndexFor(root, configData) });
    steps = live.steps;
    hooks = live.hooks;
  }

  const input: ProjectInput = {
    root,
    config: {
      roots: { features: (resolved.config.roots?.features as readonly string[] | undefined) ?? [] },
      ...(resolved.config.modules ? { modules: resolved.config.modules as ProjectInput["config"]["modules"] } : {}),
    },
    configFile: { path: configPath, ...(fingerprints ? { hash: sha1(readText(configPath)) } : {}) },
    features,
    steps,
    ...(hooks ? { hooks } : {}),
    configData,
    profile,
    definitions: options.definitions === true,
    files,
    ...(fingerprints ? { fileHashes } : {}),
    ...(diagnostics.length > 0 ? { diagnostics } : {}),
  };

  return { root, configPath, input, resolved: resolved.config, parsedFeatures, live };
};

/** Resolves a loaded project against a selection. Pure; it is `resolveProject` on the loaded input. */
export const resolveLoadedProject = (loaded: LoadedProject, selection?: SelectionInput): ProjectModel =>
  resolveProject(loaded.input, selection);

