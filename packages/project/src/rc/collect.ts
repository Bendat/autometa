import {
  createScopeIndex,
  deriveHookIds,
  deriveStepIds,
  nodeForFile,
  type HookInput,
  type NodeId,
  type NodeScope,
  type ScopeIndex,
  type StepId,
  type StepInput,
  type StepKeyword,
} from "../pure/core";
import type { RcEnvironment, RcHook, RcPlan, RcSourceRef, RcStep } from "./types";

/**
 * Where the RC builder keeps a steps environment's identity. The runner defines this symbol with
 * `Symbol.for`, so reading it here needs no import of the runner.
 */
export const STEPS_ENVIRONMENT_META: symbol = Symbol.for("autometa.runner.steps.environment.meta");

type ModuleLike = Record<string, unknown>;

/** What kind of environment it is: the root's, or one group's. */
export type EnvironmentKind = { readonly kind: "root" } | { readonly kind: "group"; readonly group: string };

export interface EnvironmentEntry<Env extends RcEnvironment = RcEnvironment> {
  readonly environment: Env;
  readonly kind: EnvironmentKind["kind"];
  /** Set when `kind` is `group`. */
  readonly group?: string;
}

const isModuleLike = (value: unknown): value is ModuleLike => typeof value === "object" && value !== null;

/** True for what `CucumberRunner.steps()` and `runner.group(...).steps()` return. */
export const isStepsEnvironment = (value: unknown): value is RcEnvironment =>
  isModuleLike(value) &&
  typeof value.coordinateFeature === "function" &&
  typeof value.getPlan === "function" &&
  typeof value.Given === "function" &&
  typeof value.When === "function" &&
  typeof value.Then === "function";

const candidateModules = (imported: unknown): ModuleLike[] => {
  if (!isModuleLike(imported)) {
    return [];
  }
  const modules = new Set<ModuleLike>([imported]);
  const exported = imported.modules;
  if (Array.isArray(exported)) {
    for (const entry of exported) {
      if (isModuleLike(entry)) {
        modules.add(entry);
      }
    }
  }
  const defaultExport = imported.default;
  if (Array.isArray(defaultExport)) {
    for (const entry of defaultExport) {
      if (isModuleLike(entry)) {
        modules.add(entry);
      }
    }
  } else if (isModuleLike(defaultExport)) {
    modules.add(defaultExport);
  }
  return Array.from(modules);
};

/**
 * Finds the steps environments a set of imported modules export, in the order they are found: the
 * module itself, its `stepsEnvironment` export, and its default export. This is the rule the CLI
 * and the Vitest template have always used.
 */
export const collectStepsEnvironments = (imported: readonly unknown[]): RcEnvironment[] => {
  const found = new Set<RcEnvironment>();
  for (const moduleExports of imported) {
    for (const candidate of candidateModules(moduleExports)) {
      if (isStepsEnvironment(candidate)) {
        found.add(candidate);
      }
      if (isStepsEnvironment(candidate.stepsEnvironment)) {
        found.add(candidate.stepsEnvironment);
      }
      if (isStepsEnvironment(candidate.default)) {
        found.add(candidate.default);
      }
    }
  }
  return Array.from(found);
};

const trimTrailingSlashes = (input: string): string => {
  let end = input.length;
  while (end > 0 && input[end - 1] === "/") {
    end -= 1;
  }
  return input.slice(0, end);
};

/** A file path as the model keeps it: relative to the project root, forward slashes. */
export const toProjectPath = (root: string, file: string): string => {
  const withoutScheme = file.replace(/^file:\/\//u, "");
  const query = withoutScheme.indexOf("?");
  const stripped = query === -1 ? withoutScheme : withoutScheme.slice(0, query);
  const unix = stripped.replace(/\\/g, "/");
  const base = trimTrailingSlashes(root.replace(/\\/g, "/"));
  const sameCase = (a: string, b: string): boolean => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
  if (base && unix.length > base.length && sameCase(unix.slice(0, base.length), base) && unix[base.length] === "/") {
    return unix.slice(base.length + 1);
  }
  return unix;
};

/**
 * Which node's steps an environment holds: the one its metadata names, or else the one its
 * steps' files imply. An environment whose steps sit in more than one group is `ambiguous` and
 * is never chosen for a feature.
 */
export const classifyEnvironment = (
  environment: RcEnvironment,
  root: string,
  index: ScopeIndex
): EnvironmentKind | { readonly kind: "ambiguous" } => {
  const meta = (environment as unknown as Record<PropertyKey, unknown>)[STEPS_ENVIRONMENT_META] as
    | { readonly kind?: unknown; readonly group?: unknown }
    | undefined;
  if (meta && meta.kind === "group" && typeof meta.group === "string" && meta.group.trim().length > 0) {
    return { kind: "group", group: meta.group };
  }
  if (meta && meta.kind === "root") {
    return { kind: "root" };
  }

  const groups = new Set<string>();
  for (const step of environment.getPlan().stepsById.values()) {
    const file = step.source?.file;
    if (!file) {
      continue;
    }
    const scope = nodeForFile(index, toProjectPath(root, file));
    if (scope.kind === "group" || scope.kind === "module") {
      groups.add(scope.group);
    }
    if (groups.size > 1) {
      return { kind: "ambiguous" };
    }
  }
  const [only] = Array.from(groups);
  return only !== undefined ? { kind: "group", group: only } : { kind: "root" };
};

/** The environments that can be chosen for a feature, each with the node it serves. */
export const indexEnvironments = (
  environments: readonly RcEnvironment[],
  root: string,
  index: ScopeIndex
): EnvironmentEntry[] => {
  const entries: EnvironmentEntry[] = [];
  for (const environment of environments) {
    const kind = classifyEnvironment(environment, root, index);
    if (kind.kind === "ambiguous") {
      continue;
    }
    entries.push(
      kind.kind === "group" ? { environment, kind: "group", group: kind.group } : { environment, kind: "root" }
    );
  }
  return entries;
};

const sourceKey = (source: RcSourceRef | undefined): string | undefined =>
  source?.file ? `${source.file}:${source.line ?? ""}:${source.column ?? ""}` : undefined;

const stepKey = (step: RcStep): string | undefined => {
  const source = sourceKey(step.source);
  return source ? `step|${step.keyword}|${String(step.expression)}|${source}` : undefined;
};

const hookKey = (hook: RcHook): string | undefined => {
  const source = sourceKey(hook.source);
  return source ? `hook|${hook.type}|${hook.description ?? ""}|${source}` : undefined;
};

const toKeyword = (keyword: string): StepKeyword =>
  keyword === "Given" || keyword === "When" || keyword === "Then" ? keyword : "Step";

/** The D-27 name for each RC hook type; the RC's `BeforeScenario` is `Before`, and so on. */
const HOOK_KINDS: Readonly<Record<string, { readonly kind: string; readonly declaredAs?: string }>> = {
  beforeFeature: { kind: "BeforeFeature" },
  afterFeature: { kind: "AfterFeature" },
  beforeRule: { kind: "BeforeRule" },
  afterRule: { kind: "AfterRule" },
  beforeScenario: { kind: "Before", declaredAs: "BeforeScenario" },
  afterScenario: { kind: "After", declaredAs: "AfterScenario" },
  beforeScenarioOutline: { kind: "BeforeScenarioOutline" },
  afterScenarioOutline: { kind: "AfterScenarioOutline" },
  beforeStep: { kind: "BeforeStep" },
  afterStep: { kind: "AfterStep" },
};

/** What a set of imported modules registered, as the model's inputs and the live handlers. */
export interface LiveDefinitions {
  readonly root: string;
  readonly index: ScopeIndex;
  /** The environments that can be chosen for a feature (an ambiguous one is left out). */
  readonly environments: readonly EnvironmentEntry[];
  /** Every environment the modules exported, ambiguous ones included. */
  readonly allEnvironments: readonly RcEnvironment[];
  /** Every distinct step, in registration order, ready for `resolveProject`. */
  readonly steps: readonly StepInput[];
  readonly hooks: readonly HookInput[];
  /** The live step definitions, in the same order as `steps`. */
  readonly definitions: readonly RcStep[];
  /** The derived id of a definition (every object that duplicates another gets the first one's id). */
  readonly idOf: ReadonlyMap<RcStep, StepId>;
  /** The node a step id belongs to. */
  readonly nodeOf: ReadonlyMap<StepId, NodeId>;
  /** The live hooks, in the same order as `hooks`. */
  readonly hookDefinitions: readonly RcHook[];
  /** The derived id of a hook (every object that duplicates another gets the first one's id). */
  readonly hookIdOf: ReadonlyMap<RcHook, string>;
}

/**
 * Reads what the imported modules registered. Environments are visited in the order they were
 * found; a step an environment inherits from its parent is the same object (or comes from the same
 * call site) and is listed once. A step's file is made relative to the project root, and its id is
 * the one `resolveProject` derives.
 */
export const collectDefinitions = (
  imported: readonly unknown[],
  options: { readonly root: string; readonly index: ScopeIndex }
): LiveDefinitions => {
  const allEnvironments = collectStepsEnvironments(imported);
  const environments = indexEnvironments(allEnvironments, options.root, options.index);

  const objects = new Set<RcStep>();
  const keys = new Map<string, RcStep>();
  const canonical = new Map<RcStep, RcStep>();
  const ordered: RcStep[] = [];
  const hookObjects = new Set<RcHook>();
  const hookKeys = new Map<string, RcHook>();
  const hookCanonical = new Map<RcHook, RcHook>();
  const hooks: RcHook[] = [];

  for (const entry of environments) {
    const plan: RcPlan = entry.environment.getPlan();
    for (const step of plan.stepsById.values()) {
      if (objects.has(step)) {
        continue;
      }
      objects.add(step);
      const key = stepKey(step);
      const first = key ? keys.get(key) : undefined;
      if (first) {
        canonical.set(step, first);
        continue;
      }
      if (key) {
        keys.set(key, step);
      }
      canonical.set(step, step);
      ordered.push(step);
    }
    for (const hook of plan.hooksById.values()) {
      if (hookObjects.has(hook)) {
        continue;
      }
      hookObjects.add(hook);
      const key = hookKey(hook);
      if (key) {
        const first = hookKeys.get(key);
        if (first) {
          hookCanonical.set(hook, first);
          continue;
        }
        hookKeys.set(key, hook);
      }
      hookCanonical.set(hook, hook);
      hooks.push(hook);
    }
  }

  const stepInputs: StepInput[] = ordered.map((step) => ({
    keyword: toKeyword(step.keyword),
    expression:
      typeof step.expression === "string"
        ? { kind: "cucumber", source: step.expression }
        : { kind: "regexp", source: step.expression.source, flags: step.expression.flags },
    source: sourceRef(step.source, options.root),
  }));

  const derived = deriveStepIds(options.index, stepInputs);
  const idOf = new Map<RcStep, StepId>();
  const nodeOf = new Map<StepId, NodeId>();
  ordered.forEach((step, position) => {
    const { id, node } = derived[position] as { id: StepId; node: NodeId };
    idOf.set(step, id);
    nodeOf.set(id, node);
  });
  for (const [step, first] of canonical) {
    const id = idOf.get(first);
    if (id !== undefined) {
      idOf.set(step, id);
    }
  }

  const hookInputs: HookInput[] = hooks.map((hook) => {
    const mapped = HOOK_KINDS[hook.type] ?? { kind: hook.type };
    return {
      kind: mapped.kind,
      ...(mapped.declaredAs !== undefined ? { declaredAs: mapped.declaredAs } : {}),
      ...(hook.description !== undefined ? { description: hook.description } : {}),
      tags: hook.options?.tags ?? [],
      ...(hook.options?.order !== undefined ? { order: hook.options.order } : {}),
      source: sourceRef(hook.source, options.root),
    };
  });

  const derivedHooks = deriveHookIds(options.index, hookInputs);
  const hookIdOf = new Map<RcHook, string>();
  hooks.forEach((hook, position) => {
    hookIdOf.set(hook, (derivedHooks[position] as { id: string }).id);
  });
  for (const [hook, first] of hookCanonical) {
    const id = hookIdOf.get(first);
    if (id !== undefined) {
      hookIdOf.set(hook, id);
    }
  }

  return {
    root: options.root,
    index: options.index,
    environments,
    allEnvironments,
    steps: stepInputs,
    hooks: hookInputs,
    definitions: ordered,
    idOf,
    nodeOf,
    hookDefinitions: hooks,
    hookIdOf,
  };
};

const sourceRef = (source: RcSourceRef | undefined, root: string) => ({
  ...(source?.file ? { file: toProjectPath(root, source.file) } : {}),
  ...(source?.line !== undefined ? { line: source.line } : {}),
  ...(source?.column !== undefined ? { column: source.column } : {}),
});

/** The scope index the collector and the runtime build from a resolved config's data. */
export const scopeIndexFor = (root: string, configData: unknown): ScopeIndex => {
  const data = (isModuleLike(configData) ? configData : {}) as {
    roots?: { features?: readonly string[] };
    modules?: Parameters<typeof createScopeIndex>[0]["modules"];
  };
  return createScopeIndex({
    root,
    roots: { features: data.roots?.features ?? [] },
    ...(data.modules ? { modules: data.modules } : {}),
  });
};

/**
 * The environment a feature on `node` runs in. A root feature uses the root environment (or the
 * first, or the only one exported even when it is ambiguous); a group or module feature uses its
 * group's environment, and `undefined` when the group has none. A project with one environment
 * resolves the same way as one with many: under `stepScoping: scoped` the node decides, so a
 * group's feature does not run in the root's only environment. Without scoping every file loads, so
 * the one environment serves every node.
 */
export const selectEnvironment = (live: LiveDefinitions, node: NodeScope): RcEnvironment | undefined => {
  if (live.allEnvironments.length === 0) {
    return undefined;
  }
  if (live.allEnvironments.length === 1 && !live.index.scoped) {
    return live.allEnvironments[0];
  }
  if (node.kind === "root") {
    const root = live.environments.find((entry) => entry.kind === "root");
    return (root ?? live.environments[0])?.environment ?? live.allEnvironments[0];
  }
  return live.environments.find((entry) => entry.kind === "group" && entry.group === node.group)?.environment;
};
