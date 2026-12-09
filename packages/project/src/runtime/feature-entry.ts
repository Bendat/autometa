import { readFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";

import { loadEnvPool, registerEnvironmentSecrets, registerPoolSecrets } from "@autometa/env";
import { parseGherkin, type SimpleFeature } from "@autometa/gherkin";

import { AM1015, AM2108, AM2112, ProjectError } from "../diagnostics";
import {
  isVisible,
  nodeForFeature,
  nodeForFile,
  nodeIdOf,
  toPosix,
  visibleSteps,
  type NodeId,
  type NodeOrigin,
  type NodeScope,
  type ProjectDiagnostic,
  type StepId,
} from "../pure/core";
import {
  collectDefinitions,
  createFeatureScopePlan,
  selectEnvironment,
  toProjectPath,
  withStableIds,
  type LiveDefinitions,
  type RcEnvironment,
  type RcPlan,
  type RcStep,
} from "../rc";
import { isTreeProject, readTreeRegistry } from "../tree/collect";
import { bind, type LiveStep } from "./bind";
import { getProject, getProjectSync, type GetProjectOptions, type ProjectHandle } from "./get-project";
import { finishTreeEntry } from "./tree-entry";

/** The groups of files a feature's node loads before it runs. */
export type RootKind = "events" | "support" | "steps";

export interface FeatureEntryOptions extends GetProjectOptions {
  /** The feature file's text. Read from the project when omitted. */
  readonly source?: string | undefined;
  /**
   * Which roots to import, in this order: `events`, then `support` (the `parameterTypes`, `support`,
   * `hooks` and `app` roots and any other), then the feature's node's `steps`. Defaults to all three.
   * Every host loads all three; narrowing is for tools that only need some of the files.
   */
  readonly roots?: readonly RootKind[] | undefined;
  /**
   * A project the caller already read with `getProject`, so each feature does not look it up again
   * (a manifest is read from disk on every lookup). The options that choose a project are then ignored.
   */
  readonly project?: ProjectHandle | undefined;
  /**
   * The environment to use when the imported files export no steps environment at all, so a project
   * with features and no step files can still run and report undefined steps. Without it that is an
   * error. It does not apply when some environment was exported but none fits the feature's group.
   */
  readonly fallbackEnvironment?: (() => RcEnvironment) | undefined;
}

/** Everything a host needs to register one feature file. */
export interface FeatureEntry {
  /** The feature's uri: relative to the project root, forward slashes. */
  readonly uri: string;
  /** The parsed feature, with `uri` set. */
  readonly feature: SimpleFeature;
  readonly project: ProjectHandle;
  /** The node the feature runs on, as the scope rules name it. */
  readonly scope: NodeScope;
  readonly node: NodeId;
  /** The rule that decided the node. */
  readonly nodeOrigin: NodeOrigin;
  /** The resolved config as the manifest carries it: JSON, with no functions. */
  readonly config: unknown;
  /** The files imported for this feature, absolute, in load order. */
  readonly files: readonly string[];
  /** The steps environment the feature runs in. */
  readonly environment: RcEnvironment;
  /** The environment's plan with this feature, its rules and its scenarios added, each seeing `visibleSteps`. */
  readonly plan: RcPlan;
  /** The step definitions the feature can use, in the order they are tried. */
  readonly visibleSteps: readonly RcStep[];
  /** The model's id for each visible step, in the same order. */
  readonly visibleStepIds: readonly StepId[];
  readonly definitions: LiveDefinitions;
  readonly diagnostics: readonly ProjectDiagnostic[];
}

/**
 * A feature whose node has no steps environment (under `stepScoping: "scoped"`, a group feature whose
 * group exports none). It fails that feature only; a host carries on with the others (D-63).
 */
export class NoStepsEnvironmentError extends Error {
  /** `AM2112`. */
  readonly code = AM2112;
  /** The feature's uri, relative to the project root. */
  readonly uri: string;
  /** The node the feature runs on. */
  readonly node: NodeId;

  constructor(message: string, uri: string, node: NodeId) {
    super(message);
    this.name = "NoStepsEnvironmentError";
    this.uri = uri;
    this.node = node;
  }
}

const noEnvironment = (node: NodeId, groups: readonly string[]): string =>
  `${AM2112}: Autometa could not find a steps environment for this feature (node "${node}"). ` +
  `Groups with an environment: ${groups.length > 0 ? groups.join(", ") : "none"}. ` +
  'If you are using per-group environments, ensure each group exports a steps environment ("stepsEnvironment" or default export) under the configured step roots.';

/** What is known about a feature before any of its step files are imported. */
interface Placement {
  readonly uri: string;
  readonly feature: SimpleFeature;
  readonly scope: NodeScope;
  readonly nodeOrigin: NodeOrigin;
  readonly diagnostics: readonly ProjectDiagnostic[];
  /** The files to import, relative to the project root, in load order. */
  readonly loadedFiles: readonly string[];
}

/** Places the feature on its node and lists the files that node loads. Pure, given the project. */
const placeFeature = (project: ProjectHandle, uriOrPath: string, options: FeatureEntryOptions): Placement => {
  const { model, index, root } = project;

  const absolute = isAbsolute(uriOrPath) ? uriOrPath : resolve(root, uriOrPath);
  const uri = toProjectPath(root, isAbsolute(uriOrPath) ? relative(root, absolute) : uriOrPath);

  const feature = parseGherkin(options.source ?? readFileSync(absolute, "utf8"));
  if (!feature.uri) {
    feature.uri = uri;
  }

  const placed = nodeForFeature(index, { uri, tags: feature.tags });
  const failures = placed.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  if (failures.length > 0) {
    throw new ProjectError(failures);
  }
  const scope = placed.node;
  // Only a @scope tag can name a group that is not declared; the file rules only produce declared ones.
  if (scope.kind !== "root" && !index.groups.some((entry) => entry.group === scope.group)) {
    const wanted = nodeIdOf(scope);
    throw new ProjectError([
      {
        code: AM2108,
        severity: "error",
        message: `Feature "${uri}" is placed on "${wanted}" by its @scope tag, but group "${scope.group}" is not declared in config.modules.groups.`,
        uri,
        node: wanted,
      },
    ]);
  }

  const kinds = options.roots ?? (["events", "support", "steps"] as const);
  const stepFiles = model.files?.steps ?? model.nodes.flatMap((node) => node.files.steps);
  const wanted: string[] = [];
  for (const kind of kinds) {
    if (kind === "events") {
      wanted.push(...(model.files?.events ?? []));
    } else if (kind === "support") {
      wanted.push(...(model.files?.support ?? []));
    } else {
      wanted.push(...stepFiles.filter((file) => !index.scoped || isVisible(nodeForFile(index, file), scope)));
    }
  }
  return {
    uri,
    feature,
    scope,
    nodeOrigin: placed.origin,
    diagnostics: placed.diagnostics,
    loadedFiles: Array.from(new Set(wanted)),
  };
};

/**
 * How far down the node tree a hook's file sits: the root is 0, a group 1, and a module one more
 * than the depth of its module path. Hooks of equal `order` run in this order, then in the order
 * they were registered (D-53 item 5, which extends D-49 from steps to hooks).
 */
const hookNodeRank = (node: NodeScope): number =>
  node.kind === "root" ? 0 : node.kind === "group" ? 1 : 1 + node.modulePath.length;

/** Collects what the imported modules registered, checks it against the model, and builds the entry. */
const finishEntry = (
  project: ProjectHandle,
  placement: Placement,
  modules: readonly unknown[],
  options: FeatureEntryOptions
): FeatureEntry => {
  const { model, index, root } = project;
  const { uri, feature, scope, loadedFiles } = placement;

  const definitions = collectDefinitions(modules, { root, index });

  // A project written as a suite tree leaves its steps in the tree's registry, not in builder environments.
  const tree = readTreeRegistry();
  if (definitions.allEnvironments.length === 0 && isTreeProject(tree)) {
    return finishTreeEntry({
      project,
      uri,
      feature,
      scope,
      nodeOrigin: placement.nodeOrigin,
      diagnostics: placement.diagnostics,
      loadedFiles,
      registry: tree,
      ...(project.manifestPath ? { manifestPath: toPosix(project.manifestPath) } : {}),
    });
  }

  const live: LiveStep<RcStep>[] = definitions.definitions.map((definition) => {
    const id = definitions.idOf.get(definition) as StepId;
    const file = definition.source?.file;
    return {
      id,
      node: definitions.nodeOf.get(id) as NodeId,
      ...(file ? { file: toProjectPath(root, file) } : {}),
      definition,
    };
  });
  bind(model, live, {
    loadedFiles: new Set(loadedFiles),
    root,
    ...(project.manifestPath ? { manifestPath: project.manifestPath } : {}),
  });

  const environment =
    selectEnvironment(definitions, scope) ??
    (definitions.allEnvironments.length === 0 ? options.fallbackEnvironment?.() : undefined);
  if (!environment) {
    const groups = definitions.environments.flatMap((entry) => (entry.kind === "group" && entry.group ? [entry.group] : []));
    throw new NoStepsEnvironmentError(noEnvironment(nodeIdOf(scope), Array.from(new Set(groups)).sort()), uri, nodeIdOf(scope));
  }
  // Every step and hook leaves here under the id the model gives it, not the builder's per-process counter,
  // so the executor, the Messages stream and the plan name a definition the same way in every worker.
  const basePlan = withStableIds(environment.getPlan(), {
    step: (step) => definitions.idOf.get(step),
    hook: (hook) => definitions.hookIdOf.get(hook),
  });
  const visible = visibleSteps(index, Array.from(basePlan.stepsById.values()), scope, (step) =>
    step.source?.file ? toProjectPath(root, step.source.file) : undefined
  );
  const recorded = project.model.bindings;
  // Shown to people, so with forward slashes on every platform.
  const manifestPath = project.manifestPath ? toPosix(project.manifestPath) : undefined;
  // A feature the manifest does not list (added since, or one the roots never listed, such as a file run by an
  // explicit path under a dot folder) has no recorded bindings, and its steps are matched as a worker always has.
  const bindings = recorded?.[uri];
  const plan = createFeatureScopePlan(feature, basePlan, {
    visible,
    restrictSteps: index.scoped,
    hookRank: (hook) => (hook.source?.file ? hookNodeRank(nodeForFile(index, toProjectPath(root, hook.source.file))) : 0),
    ...(bindings ? { bindings: { ...(manifestPath ? { source: manifestPath } : {}), lines: bindings } } : {}),
  });

  return {
    uri,
    feature,
    project,
    scope,
    node: nodeIdOf(scope),
    nodeOrigin: placement.nodeOrigin,
    config: model.config.data,
    files: loadedFiles.map((file) => resolve(root, file)),
    environment,
    plan,
    visibleSteps: visible,
    visibleStepIds: visible.map((step) => step.id),
    definitions,
    diagnostics: placement.diagnostics,
  };
};

/**
 * Registers the variables the resolved config lists in `reporting.redact` (D-96 item 3), from the run's environment pool:
 * the `.env` layers of the project and the process environment, read the way the tree reads them. The names come from
 * the project's resolved config, so a worker has them without a second channel. A config that lists none reads no file.
 */
const registerRedactedNames = (project: ProjectHandle): void => {
  const config = project.model.config.data as { reporting?: { redact?: readonly string[] } } | undefined;
  const names = config?.reporting?.redact ?? [];
  if (names.length === 0) {
    return;
  }
  // The same root and profile the suite tree's env pool is built from, so both read the same values.
  registerPoolSecrets(names, loadEnvPool({ root: project.root, environment: project.model.profile?.name ?? "default" }));
};

/**
 * Everything between a feature file and the host: reads the project (`getProject`), places the
 * feature on its node, imports the files that node can see with the host's own `load` (so the host's
 * transforms, caches and watch mode apply), collects what they registered, checks it against the
 * manifest (`bind`), picks the steps environment for the node, and builds the plan the feature runs
 * against.
 *
 * The visibility rules are the ones in `@autometa/project/pure`; nothing here decides them. Under
 * `stepScoping: "scoped"` a feature on `admin-api` imports the root's step files and that group's
 * (and, for a module, the files on its path), and no other group's.
 *
 * @param uriOrPath the feature, relative to the project root or absolute.
 * @param load imports one absolute file path and returns its exports; called once per file, in order.
 * @throws ProjectError AM1010 when the manifest is stale, AM1011 when it is unreadable, AM2108 when the
 *   feature cannot be placed.
 */
export const featureEntry = async (
  uriOrPath: string,
  load: (absoluteFile: string) => unknown,
  options: FeatureEntryOptions = {}
): Promise<FeatureEntry> => {
  // Every host builds its feature entries in its own worker, so this is where each worker's run starts (D-96 item 1).
  registerEnvironmentSecrets();
  const project = options.project ?? (await getProject(options));
  registerRedactedNames(project);
  const placement = placeFeature(project, uriOrPath, options);
  const modules: unknown[] = [];
  for (const file of placement.loadedFiles) {
    modules.push(await load(resolve(project.root, file)));
  }
  return finishEntry(project, placement, modules, options);
};

/**
 * `featureEntry` for a host that loads synchronously: Jest's transform output and Playwright's
 * CommonJS mode collect a file's tests without being able to wait. It is the same function in the
 * same order: `getProjectSync` for the project, then placement, then `load` once per file, then
 * collection, `bind`, environment and plan. `load` must return each module's exports directly (pass
 * `require`); a promise there is a mistake, so it throws rather than collect nothing.
 *
 * @throws ProjectError as `featureEntry` does, and AM1015 when `load` returns a promise.
 */
export const featureEntrySync = (
  uriOrPath: string,
  load: (absoluteFile: string) => unknown,
  options: FeatureEntryOptions = {}
): FeatureEntry => {
  registerEnvironmentSecrets();
  const project = options.project ?? getProjectSync(options);
  registerRedactedNames(project);
  const placement = placeFeature(project, uriOrPath, options);
  const modules: unknown[] = [];
  for (const file of placement.loadedFiles) {
    const loaded = load(resolve(project.root, file));
    if (typeof (loaded as { then?: unknown } | null | undefined)?.then === "function") {
      throw new ProjectError([
        {
          code: AM1015,
          severity: "error",
          message: `featureEntrySync: loading "${file}" returned a promise. A synchronous host must pass a loader that returns the module's exports (require); use featureEntry where the host can wait.`,
          file,
        },
      ]);
    }
    modules.push(loaded);
  }
  return finishEntry(project, placement, modules, options);
};
