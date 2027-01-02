import { posix } from "node:path";

import { applyCucumberExtensions, rememberPatterns } from "@autometa/cucumber-expressions";
import { sharedState } from "@autometa/errors";
import { ParameterType, ParameterTypeRegistry } from "@cucumber/cucumber-expressions";

import { AM2504, AM2519, AM2523, AM2526, AM2531, type ProjectDiagnostic } from "../pure/diagnostics";
import {
  deriveHookIds,
  deriveStepIds,
  type HookInput,
  type NodeId,
  type ScopeIndex,
  type StepId,
  type StepInput,
} from "../pure/core";
import { toProjectPath, type LiveDefinitions } from "../run/live";
import type { RunHook, RunStep } from "../run/types";
import type {
  TreeHookRegistration,
  TreeNarrowerRead,
  TreeNodeMeta,
  TreeRegistry,
  TreeSourceRef,
  TreeStepDataPresence,
  TreeStepDataProblem,
  TreeStepRegistration,
} from "./types";

/**
 * Where the suite tree keeps what its nodes declared and registered. `@autometa/suite-tree` keeps it as shared state
 * (D-114), so reading it needs no import of that package. When the suite tree in this process keeps another version of
 * it than this package expects, the read is AM1021 (exit code 3).
 */
interface KeptTreeRegistry extends TreeRegistry {
  readonly nodes: Map<string, TreeNodeMeta>;
  registrations: (TreeStepRegistration | TreeHookRegistration)[];
}

const treeRegistry = sharedState<KeptTreeRegistry>("@autometa/suite-tree/registry", 2, "@autometa/project");

/** The registry the loaded files filled, or `undefined` when no suite-tree package ran in this process. */
export const readTreeRegistry = (): TreeRegistry | undefined => treeRegistry.read();

/**
 * Forgets the nodes and registrations a previous load left. The registry is process-wide, and a load that
 * imports the files again must see only what they register this time. A no-op when no suite-tree package ran.
 *
 * Not supported: it may change or go in any release.
 */
export const resetTreeRegistry = (): void => {
  const registry = treeRegistry.read();
  if (registry !== undefined) {
    registry.nodes.clear();
    registry.registrations = [];
  }
};

let tail: Promise<unknown> = Promise.resolve();

/**
 * Runs `work` when every earlier call has finished. The registry is process-wide, so a load that clears it,
 * imports files and reads it back must not overlap another one: two loads in one process queue here.
 */
export const withTreeRegistry = <T>(work: () => Promise<T>): Promise<T> => {
  const run = tail.then(work, work);
  tail = run.catch(() => undefined);
  return run;
};

/**
 * True when the loaded files declared a suite tree: some node was created with `defineSuite`, `group` or
 * `module`. A project with none has no steps and no hooks.
 */
export const isTreeProject = (registry: TreeRegistry | undefined): registry is TreeRegistry =>
  registry !== undefined && registry.nodes.size > 0;

/** A step definition as the plan and the hosts read it (a `RunStep`), made from a tree registration. */
export interface TreeStep extends RunStep {
  readonly registration: TreeStepRegistration;
  readonly node: NodeId;
}

export interface TreeHook extends RunHook {
  readonly registration: TreeHookRegistration;
  readonly node: NodeId;
}

/** The environment of one node, as `planProject` reads one: the parameter types its expressions compile against. */
export interface TreeNodeEnvironment {
  getPlan(): { readonly parameterRegistry: ParameterTypeRegistry; readonly stepsById: ReadonlyMap<string, TreeStep> };
}

/** What a loaded suite tree holds: the model's inputs, the live handlers, and the findings about the tree. */
export interface TreeDefinitions {
  readonly registry: TreeRegistry;
  /** The nodes that exist in the tree and in the config, by id. */
  readonly nodes: ReadonlyMap<NodeId, TreeNodeMeta>;
  readonly steps: readonly StepInput[];
  readonly hooks: readonly HookInput[];
  readonly stepDefinitions: readonly TreeStep[];
  readonly hookDefinitions: readonly TreeHook[];
  readonly diagnostics: readonly ProjectDiagnostic[];
  /** The parameter types a step on `node` sees: the built-ins, then the node's ancestors' and its own. */
  readonly parameterRegistryOf: (node: NodeId) => ParameterTypeRegistry;
  readonly environmentOf: (node: NodeId) => TreeNodeEnvironment | undefined;
}

/** What the collector hands the loader: the model's inputs and the live definitions, plus the tree's own. */
export interface TreeLive extends LiveDefinitions {
  readonly tree: TreeDefinitions;
  readonly environmentOf: (node: NodeId) => TreeNodeEnvironment | undefined;
  /**
   * What a feature step's table and doc string get wrong against the definition `id` (`AM2301`, `AM2302`, `AM2309`), as the
   * step's start would fail it. Absent when the loaded suite-tree cannot say.
   */
  readonly stepDataProblems?: ((id: StepId, presence: TreeStepDataPresence) => readonly TreeStepDataProblem[]) | undefined;
}

const declaredNodeIds = (index: ScopeIndex): Set<NodeId> => {
  const ids = new Set<NodeId>(["root"]);
  for (const group of index.groups) {
    ids.add(group.group);
    for (const path of group.declaredModulePaths) {
      ids.add(`${group.group}/${path.join("/")}`);
    }
  }
  return ids;
};

const sourceRef = (source: TreeSourceRef | undefined, root: string) => ({
  ...(source?.file ? { file: toProjectPath(root, source.file) } : {}),
  ...(source?.line !== undefined ? { line: source.line } : {}),
  ...(source?.column !== undefined ? { column: source.column } : {}),
});

const chainOf = (node: TreeNodeMeta): TreeNodeMeta[] => {
  const chain: TreeNodeMeta[] = [];
  for (let current: TreeNodeMeta | undefined = node; current !== undefined; current = current.parent) {
    chain.unshift(current);
  }
  return chain;
};

/** The keys a requirement names: a key, or `{ allOf }` / `{ anyOf }` of requirements, to any depth (the config's shapes). */
const keysOfRequirement = (requirement: unknown, depth = 0): string[] => {
  if (typeof requirement === "string") {
    return [requirement];
  }
  if (depth > 16 || typeof requirement !== "object" || requirement === null) {
    return [];
  }
  const { allOf, anyOf } = requirement as { allOf?: unknown; anyOf?: unknown };
  const parts = [...(Array.isArray(allOf) ? allOf : []), ...(Array.isArray(anyOf) ? anyOf : [])];
  return parts.flatMap((part) => keysOfRequirement(part, depth + 1));
};

/**
 * AM2504's message. It names the folder the node's steps are in, when the node registered any (the tree does not record
 * where a node was declared), and suggests `modules.discover`, which declares every group folder at once (D-174, PF-11).
 */
/** Why a fixture or hook cannot read what AM2531 found it naming. A feature's is not narrower than a virtual user's (PF15). */
const scopeRule = (reader: "fixture" | "hook", { readerScope, fixtureScope }: TreeNarrowerRead): string =>
  readerScope === "feature" && fixtureScope === "vu"
    ? `A feature-scoped ${reader} is shared by every virtual user, so it cannot read one user's`
    : `A ${readerScope}-scoped ${reader} can read only fixtures of its own scope or a wider one`;

const undeclaredNodeMessage = (meta: TreeNodeMeta, id: string, registry: TreeRegistry, root: string): string => {
  const kind = meta.kind === "group" ? "group" : "module";
  const file = registry.registrations.find((registration) => registration.node === id && registration.source?.file !== undefined)?.source?.file;
  const folder = file === undefined ? undefined : posix.dirname(toProjectPath(root, file));
  // A group in a folder of its own name sits in a folder of groups, which is what `discover` is given.
  const holder = folder !== undefined && meta.kind === "group" && posix.basename(folder) === meta.name ? posix.dirname(folder) : undefined;
  const discover =
    holder === undefined ? "set modules.discover to the folder that holds the groups" : `set modules.discover to the folder that holds the groups ("${holder}")`;
  return (
    `The suite tree declares ${kind} "${id}"${folder === undefined ? "" : ` (its steps are in ${folder})`}, which the config does not declare ` +
    `under modules.groups. Declare it there, ${discover}, or remove it from the tree.`
  );
};

/** What `autometa verify`'s stand-in world answers to: a step that converts an argument with the scenario's world. */
const RESOLVES_IN_RUN = Symbol.for("@autometa/project/resolves-in-run");

/**
 * Reads what a suite tree declared and registered, as the model's inputs. A node must be declared in the
 * config as well (`modules.groups`): the config places features and finds a static load's nodes, and the tree
 * names the nodes that own steps. A registration on a node the config does not declare is left out and found as
 * AM2504, so the model never holds a step on a node it does not have.
 *
 * Steps and hooks keep the order they were registered in. Each takes the node it was registered on (not the
 * node its file sits in), and the id the model derives for it.
 */
export const collectTreeDefinitions = (
  registry: TreeRegistry,
  options: {
    readonly root: string;
    readonly index: ScopeIndex;
    /** The requirement sets of the config, by name, as the config wrote them. */
    readonly requirements?: Readonly<Record<string, unknown>> | undefined;
  }
): TreeLive => {
  const { root, index } = options;
  const declared = declaredNodeIds(index);
  const diagnostics: ProjectDiagnostic[] = [];
  const nodes = new Map<NodeId, TreeNodeMeta>();
  const missing = new Set<NodeId>();
  for (const [id, meta] of registry.nodes) {
    if (declared.has(id)) {
      nodes.set(id, meta);
      const requires = meta.own.requires;
      if (typeof requires === "string" && options.requirements !== undefined) {
        if (!Object.prototype.hasOwnProperty.call(options.requirements, requires)) {
          diagnostics.push({
            code: AM2523,
            severity: "error",
            message:
              `requires on "${id}" names the requirement set "${requires}", which the config does not define under env.requirements. ` +
              `Define it there, or write a list of keys: requires: ["${requires}"].`,
            node: id,
          });
        } else if (meta.env !== undefined) {
          // A set is written once and used by nodes that declare different keys. A key the node's env lacks is looked up in
          // the files and the process only, which is rarely what a typo in the set means.
          const declaredKeys = meta.env.shape;
          for (const key of keysOfRequirement(options.requirements[requires])) {
            if (!Object.prototype.hasOwnProperty.call(declaredKeys, key)) {
              diagnostics.push({
                code: AM2526,
                severity: "warning",
                message:
                  `The requirement set "${requires}", which "${id}" requires, lists ${key}, but no env of "${id}" or above declares ${key}. ` +
                  `It is looked up in the .env files and the process environment only. Declare it, or check the spelling.`,
                node: id,
              });
            }
          }
        }
      }
      for (const fixture of meta.own.fixtures ?? []) {
        for (const shadowed of fixture.readsShadowed) {
          diagnostics.push({
            code: AM2519,
            severity: "warning",
            message:
              `The fixture "${fixture.name}" of "${id}" seems to read "${shadowed}", but its own layer (layer ${fixture.layer + 1}) overrides "${shadowed}", ` +
              `so it would read the inherited one and fail with AM2518. Move "${fixture.name}" to a later layer: layers({ ${shadowed}: override(...) }, { ... }).`,
            node: id,
          });
        }
        // AM2531 (D-99): the suite tree found the fixtures this factory's text names at a narrower scope than its own.
        for (const read of fixture.readsNarrower ?? []) {
          diagnostics.push({
            code: AM2531,
            severity: "warning",
            message:
              `The fixture "${fixture.name}" of "${id}" (${read.readerScope}-scoped) appears to read the fixture "${read.fixture}", which is ${read.fixtureScope}-scoped. ` +
              `${scopeRule("fixture", read)}, so the read fails with AM2513 when it runs.`,
            node: id,
          });
        }
      }
    } else {
      missing.add(id);
      diagnostics.push({
        code: AM2504,
        severity: "error",
        message: undeclaredNodeMessage(meta, id, registry, root),
        node: id,
      });
    }
  }

  const stepRegistrations: TreeStepRegistration[] = [];
  const hookRegistrations: TreeHookRegistration[] = [];
  for (const registration of registry.registrations) {
    if (!nodes.has(registration.node)) {
      continue;
    }
    // A file that ran again made a new node object for its path; what the old one registered is stale.
    if (registration.owner !== undefined && registration.owner !== registry.nodes.get(registration.node)) {
      continue;
    }
    if (registration.kind === "step") {
      stepRegistrations.push(registration);
    } else {
      hookRegistrations.push(registration);
    }
  }

  // AM2531 (D-99): the suite tree found the narrower fixtures a process hook's text names, at the scope the hook runs in.
  for (const registration of hookRegistrations) {
    for (const read of registration.readsNarrower ?? []) {
      diagnostics.push({
        code: AM2531,
        severity: "warning",
        message:
          `The ${registration.hook} hook of "${registration.node}" (${read.readerScope}-scoped) appears to read the fixture "${read.fixture}", which is ${read.fixtureScope}-scoped. ` +
          `${scopeRule("hook", read)}, so the read fails with AM2513 when it runs.`,
        node: registration.node,
      });
    }
  }

  const stepInputs: StepInput[] = stepRegistrations.map((registration) => ({
    keyword: registration.keyword,
    expression:
      typeof registration.expression === "string"
        ? { kind: "cucumber", source: registration.expression }
        : { kind: "regexp", source: registration.expression.source, flags: registration.expression.flags, groups: "strings" },
    node: registration.node,
    source: sourceRef(registration.source, root),
    ...(registration.pack !== undefined ? { pack: registration.pack.name } : {}),
  }));
  const hookInputs: HookInput[] = hookRegistrations.map((registration) => ({
    kind: registration.hook,
    node: registration.node,
    // The hook's `name` (D-100 6.3): it is the description the model, the events and the Messages stream carry.
    ...(registration.options.name !== undefined ? { description: registration.options.name } : {}),
    tags: registration.options.tags ? [registration.options.tags] : [],
    ...(registration.options.order !== undefined ? { order: registration.options.order } : {}),
    source: sourceRef(registration.source, root),
  }));

  const derivedSteps = deriveStepIds(index, stepInputs);
  const derivedHooks = deriveHookIds(index, hookInputs);

  const stepDefinitions: TreeStep[] = stepRegistrations.map((registration, position) => {
    const { id, node } = derivedSteps[position] as { id: StepId; node: NodeId };
    return {
      id,
      keyword: registration.keyword,
      expression: registration.expression,
      source: stepInputs[position]?.source,
      registration,
      node,
    };
  });
  const hookDefinitions: TreeHook[] = hookRegistrations.map((registration, position) => {
    const { id, node } = derivedHooks[position] as { id: string; node: NodeId };
    const tags = hookInputs[position]?.tags ?? [];
    return {
      id,
      type: registration.hook,
      ...(registration.options.name !== undefined ? { description: registration.options.name } : {}),
      options: {
        tags,
        ...(registration.options.order !== undefined ? { order: registration.options.order } : {}),
      },
      source: hookInputs[position]?.source,
      registration,
      node,
    };
  });

  const registries = new Map<NodeId, ParameterTypeRegistry>();
  const parameterRegistryOf = (node: NodeId): ParameterTypeRegistry => {
    const known = registries.get(node);
    if (known) {
      return known;
    }
    // So that an expression compiled against this registry keeps the `u` flag, as a run's does.
    applyCucumberExtensions();
    const parameterRegistry = new ParameterTypeRegistry();
    const meta = nodes.get(node);
    for (const level of meta ? chainOf(meta) : []) {
      for (const type of level.own.parameterTypes) {
        // As suite-tree's `definitionOf` calls it when a feature runs (D-100 1.3): a pure function of the matched text, with
        // no world, and the parameter-type record as `this`. A transformer that reads `this.app` fails here as it does there.
        // `resolve` needs a scenario, so it is not called: the stand-in world `verify` passes is told the step has one.
        const convert = function (this: unknown, ...groups: string[]): unknown {
          const value = type.transformer(...groups);
          if (type.resolve !== undefined) {
            (this as Partial<Record<symbol, () => void>> | undefined)?.[RESOLVES_IN_RUN]?.();
          }
          return value;
        };
        const parameterType = new ParameterType(type.name, [...type.regexp], Object, convert, true, false);
        rememberPatterns(parameterType, type.regexp);
        parameterRegistry.defineParameterType(parameterType);
      }
    }
    registries.set(node, parameterRegistry);
    return parameterRegistry;
  };

  const environments = new Map<NodeId, TreeNodeEnvironment>();
  const environmentOf = (node: NodeId): TreeNodeEnvironment | undefined => {
    const meta = nodes.get(node);
    if (!meta) {
      return undefined;
    }
    const known = environments.get(node);
    if (known) {
      return known;
    }
    // Nearest node first, registration order within a node: an environment offers its own definitions before the ones
    // it inherits, so the nearer of two matching definitions wins.
    const levels = chainOf(meta).map((level) => level.path).reverse();
    const environment: TreeNodeEnvironment = {
      getPlan: () => ({
        parameterRegistry: parameterRegistryOf(node),
        stepsById: new Map(
          levels.flatMap((level) => stepDefinitions.filter((step) => step.node === level).map((step) => [step.id, step] as const))
        ),
      }),
    };
    environments.set(node, environment);
    return environment;
  };

  const tree: TreeDefinitions = {
    registry,
    nodes,
    steps: stepInputs,
    hooks: hookInputs,
    stepDefinitions,
    hookDefinitions,
    diagnostics,
    parameterRegistryOf,
    environmentOf,
  };

  const idOf = new Map<RunStep, StepId>(stepDefinitions.map((step) => [step, step.id] as const));
  const nodeOf = new Map<StepId, NodeId>(stepDefinitions.map((step) => [step.id, step.node] as const));
  const hookIdOf = new Map<RunHook, string>(hookDefinitions.map((hook) => [hook, hook.id] as const));

  const registrationOf = new Map<StepId, TreeStepRegistration>(stepDefinitions.map((step) => [step.id, step.registration] as const));
  const check = registry.stepDataProblems;
  const stepDataProblems =
    check === undefined
      ? undefined
      : (id: StepId, presence: TreeStepDataPresence): readonly TreeStepDataProblem[] => {
          const registration = registrationOf.get(id);
          return registration === undefined ? [] : check(registration, presence);
        };

  return {
    root,
    index,
    steps: stepInputs,
    hooks: hookInputs,
    definitions: stepDefinitions,
    idOf,
    nodeOf,
    hookDefinitions,
    hookIdOf,
    tree,
    environmentOf,
    ...(stepDataProblems !== undefined ? { stepDataProblems } : {}),
  };
};
