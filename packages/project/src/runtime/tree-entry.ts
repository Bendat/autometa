import { resolve } from "node:path";

import { AM2506, ProjectError } from "../diagnostics";
import { toPosix } from "../pure/paths";
import { holdsFor } from "../pure/quarantine";
import {
  isVisible,
  nodeIdOf,
  nodeRank,
  orderByRank,
  type NodeId,
  type NodeScope,
  type ProjectDiagnostic,
  type StepId,
} from "../pure/core";
import { createFeatureScopePlan, toProjectPath, withStableIds, type RunEnvironment, type RunHook, type RunSourceRef, type RunStep } from "../run";
import { collectTreeDefinitions, type TreeHook, type TreeLive, type TreeStep } from "../tree/collect";
import type { FeatureHost, TreeEnvContext, TreeRegistry } from "../tree/types";
import { bind, type LiveStep } from "./bind";
import type { FeatureEntry } from "./feature-entry";
import type { ProjectHandle } from "./get-project";

/** The scope of a node id: `root`, `group` or `group/module/...`. */
export const scopeOfNode = (id: NodeId): NodeScope => {
  if (id === "root") {
    return { kind: "root" };
  }
  const [group, ...modulePath] = id.split("/") as [string, ...string[]];
  return modulePath.length === 0 ? { kind: "group", group } : { kind: "module", group, modulePath };
};

/** How far down the tree a hook's node is: the root is 0, a group 1, and a module one more than its path is deep. */
const hookNodeRank = (node: NodeScope): number =>
  node.kind === "root" ? 0 : node.kind === "group" ? 1 : 1 + node.modulePath.length;

export interface TreeEntryInput {
  readonly project: ProjectHandle;
  readonly uri: string;
  readonly feature: FeatureEntry["feature"];
  readonly scope: NodeScope;
  readonly nodeOrigin: FeatureEntry["nodeOrigin"];
  readonly diagnostics: readonly ProjectDiagnostic[];
  readonly loadedFiles: readonly string[];
  readonly registry: TreeRegistry;
  readonly manifestPath?: string | undefined;
  /** The host the feature runs on, and whether its process is the whole run (D-109). Absent: the caller's process is the run. */
  readonly host?: FeatureHost | undefined;
}

/**
 * Under global scoping every step is visible to every feature. The runner picks the first match, so the steps of the
 * feature's own node come first, the nearest node before the ones above it, as the planner offers them; the rest keep
 * their registration order after them.
 */
const ownFirst = (steps: readonly TreeStep[], chainPaths: readonly string[]): TreeStep[] => {
  const rank = (step: TreeStep): number => {
    const at = chainPaths.indexOf(step.node);
    return at === -1 ? chainPaths.length : chainPaths.length - 1 - at;
  };
  return steps.map((step, position) => ({ step, position })).sort((a, b) => rank(a.step) - rank(b.step) || a.position - b.position).map((entry) => entry.step);
};

/** The env block of the resolved config, as far as the tree reads it. */
interface EnvBlock {
  readonly requirements?: Readonly<Record<string, unknown>>;
  readonly onMissing?: "skip" | "fail";
}

/** One context per project, so the tree resolves env once per process and not once per feature. */
const envContexts = new WeakMap<object, TreeEnvContext>();

const envContextOf = (project: ProjectHandle): TreeEnvContext => {
  let context = envContexts.get(project.model);
  if (context === undefined) {
    const block = (project.model.config.data as { env?: EnvBlock } | undefined)?.env;
    context = {
      root: project.root,
      environment: project.model.profile?.name ?? "default",
      requirements: block?.requirements ?? {},
      onMissing: block?.onMissing ?? "skip",
    };
    envContexts.set(project.model, context);
  }
  return context;
};

/** The id of a hook the tree executor registers for itself starts with this, followed by the hook's kind. */
const EXECUTOR_HOOK_PREFIX = "autometa-executor:";

/**
 * The entry for a feature of a project written as a suite tree: the steps and hooks the feature's node can see
 * are registered on a new environment by the tree's executor, and the plan is that environment's, with the
 * feature's scopes added. A tree with no node at all (a registry with no nodes and an executor) gives an entry
 * with no steps and no hooks.
 */
export const finishTreeEntry = (input: TreeEntryInput): FeatureEntry => {
  const { project, uri, feature, scope, registry, loadedFiles } = input;
  const { model, index, root } = project;

  // The tree resolves env from the project's files, the profile this run chose and the config's `env` block.
  registry.envContext = envContextOf(project);
  const live: TreeLive = collectTreeDefinitions(registry, {
    root,
    index,
    requirements: registry.envContext.requirements,
  });
  const errors = live.tree.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  if (errors.length > 0) {
    throw new ProjectError(errors);
  }
  const executor = registry.executor;
  if (!executor) {
    throw new ProjectError([
      {
        code: AM2506,
        severity: "error",
        message:
          `Feature "${uri}" is on a suite tree, but the tree in this process has no executor. ` +
          "Import @autometa/suite-tree (or @autometa/autometa) from the project's own files, so the same copy that declared the nodes runs them.",
        uri,
      },
    ]);
  }

  const stepLive: LiveStep<RunStep>[] = live.tree.stepDefinitions.map((definition) => ({
    id: definition.id,
    node: definition.node,
    ...(definition.source?.file ? { file: definition.source.file } : {}),
    definition,
  }));
  bind(model, stepLive, {
    loadedFiles: new Set(loadedFiles),
    root,
    ...(project.manifestPath ? { manifestPath: project.manifestPath } : {}),
  });

  const nodeId = nodeIdOf(scope);
  const chain = [...new Set(["root", ...nodeId.split("/").map((_, position, parts) => parts.slice(0, position + 1).join("/"))])]
    .flatMap((id) => {
      const meta = live.tree.nodes.get(id);
      return meta ? [meta] : [];
    });

  const steps: TreeStep[] = index.scoped
    ? orderByRank(
        live.tree.stepDefinitions.filter((step) => isVisible(scopeOfNode(step.node), scope)),
        (step) => nodeRank(scopeOfNode(step.node))
      )
    : ownFirst(live.tree.stepDefinitions, chain.map((meta) => meta.path));
  // Hooks follow the steps' rule (D-46 item 7): under scoped scoping a node's hook reaches that node's features and the
  // ones below; under global it reaches every feature, as every step does. A tag expression narrows either way.
  const hooks: TreeHook[] = index.scoped
    ? live.tree.hookDefinitions.filter((hook) => isVisible(scopeOfNode(hook.node), scope))
    : [...live.tree.hookDefinitions];

  const built = executor.createEnvironment({
    feature: { name: feature.name, tags: [...feature.tags], uri },
    node: nodeId,
    chain,
    steps: steps.map((step) => step.registration),
    hooks: hooks.map((hook) => hook.registration),
    // A hook's failure and its events name where the author wrote it: relative to the project, as `feature.uri` is.
    fileOf: (file) => toProjectPath(root, file),
    ...(input.host ? { host: input.host } : {}),
  });
  const environment = built.environment as unknown as RunEnvironment;

  const stepIds = new Map<object, StepId>(steps.map((step, position) => [built.steps[position] as object, step.id] as const));
  const hookIds = new Map<object, string>(hooks.map((hook, position) => [built.hooks[position] as object, hook.id] as const));
  // The runner recorded the executor's own call site for each definition; what a definition reports (an ambiguity, an
  // undefined-step hint, a stack frame) is where the author called `Given` or a hook.
  // The call site has the platform's separators; a path that is shown to people has forward slashes.
  const shown = (source: RunSourceRef | undefined): RunSourceRef | undefined =>
    source?.file ? { ...source, file: toPosix(source.file) } : source;
  const stepSources = new Map<object, RunSourceRef | undefined>(steps.map((step, position) => [built.steps[position] as object, shown(step.registration.source)] as const));
  const hookSources = new Map<object, RunSourceRef | undefined>(hooks.map((hook, position) => [built.hooks[position] as object, shown(hook.registration.source)] as const));
  const basePlan = withStableIds(environment.getPlan(), {
    step: (step) => stepIds.get(step),
    // A hook the author did not declare is one the executor registered for itself. It is the same hook in every feature's
    // environment, so it keeps one id of its kind instead of the builder's counter, which differs from feature to feature.
    hook: (hook) => hookIds.get(hook) ?? `${EXECUTOR_HOOK_PREFIX}${hook.type}`,
    stepSource: (step) => stepSources.get(step),
    hookSource: (hook) => hookSources.get(hook),
  });
  const visible = steps.map((step) => basePlan.stepsById.get(step.id) as RunStep);
  const hookNodes = new Map<string, NodeId>(hooks.map((hook) => [hook.id, hook.node] as const));

  const recorded = model.bindings;
  const manifestPath = input.manifestPath;
  const bindings = recorded?.[uri];
  const plan = createFeatureScopePlan(feature, basePlan, {
    visible,
    restrictSteps: index.scoped,
    hookRank: (hook: RunHook) => hookNodeRank(scopeOfNode(hookNodes.get(hook.id) ?? "root")),
    ...(bindings ? { bindings: { ...(manifestPath ? { source: manifestPath } : {}), lines: bindings } } : {}),
  });

  const definitions: TreeLive = {
    ...live,
    idOf: new Map(Array.from(basePlan.stepsById.values()).map((step) => [step, step.id] as const)),
    hookIdOf: new Map(Array.from(basePlan.hooksById.values()).map((hook) => [hook, hook.id] as const)),
  };

  return {
    uri,
    feature,
    project,
    scope,
    node: nodeId,
    nodeOrigin: input.nodeOrigin,
    config: model.config.data,
    files: loadedFiles.map((file) => resolve(root, file)),
    environment,
    plan,
    visibleSteps: visible,
    visibleStepIds: visible.map((step) => step.id),
    definitions,
    diagnostics: input.diagnostics,
    quarantine: holdsFor(model.quarantine, uri),
  };
};
