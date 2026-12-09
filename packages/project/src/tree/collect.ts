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
import { toProjectPath, type LiveDefinitions } from "../rc";
import type { RcHook, RcStep } from "../rc/types";
import type {
  TreeFixtureView,
  TreeHookRegistration,
  TreeNodeMeta,
  TreeRegistry,
  TreeScope,
  TreeSourceRef,
  TreeStepRegistration,
} from "./types";

/**
 * Where the suite tree keeps what its nodes declared and registered. `@autometa/suite-tree` stores it on
 * `globalThis` under this registered symbol, so reading it needs no import of that package.
 */
export const TREE_REGISTRY: symbol = Symbol.for("@autometa/suite-tree/registry");

const isRecord = (value: unknown): value is Record<PropertyKey, unknown> => typeof value === "object" && value !== null;

/** The registry the loaded files filled, or `undefined` when no suite-tree package ran in this process. */
export const readTreeRegistry = (): TreeRegistry | undefined => {
  const registry = (globalThis as unknown as Record<symbol, unknown>)[TREE_REGISTRY];
  return isRecord(registry) && registry.nodes instanceof Map && Array.isArray(registry.registrations)
    ? (registry as unknown as TreeRegistry)
    : undefined;
};

/**
 * Forgets the nodes and registrations a previous load left. The registry is process-wide, and a load that
 * imports the files again must see only what they register this time. A no-op when no suite-tree package ran.
 */
export const resetTreeRegistry = (): void => {
  const registry = (globalThis as unknown as Record<symbol, unknown>)[TREE_REGISTRY];
  if (isRecord(registry) && registry.nodes instanceof Map) {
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
 * `module`. This is how a project is told from one built with the builder; a project may use either, not both.
 */
export const isTreeProject = (registry: TreeRegistry | undefined): registry is TreeRegistry =>
  registry !== undefined && registry.nodes.size > 0;

/** A step definition as the plan and the hosts read it (the builder's `RcStep`), made from a tree registration. */
export interface TreeStep extends RcStep {
  readonly registration: TreeStepRegistration;
  readonly node: NodeId;
}

export interface TreeHook extends RcHook {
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

/** What the collector hands the loader: the same shape the builder's collector does, plus the tree's own. */
export interface TreeLive extends LiveDefinitions {
  readonly tree: TreeDefinitions;
  readonly environmentOf: (node: NodeId) => TreeNodeEnvironment | undefined;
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

/** How wide each scope is: a reader may read the fixtures of its own scope or a wider one (D-69). Mirrors `RANK` in `packages/suite-tree/src/fixtures.ts`. */
const SCOPE_RANK: Readonly<Record<TreeScope, number>> = { run: 0, worker: 1, feature: 2, scenario: 3 };

/** The scope each process hook runs in, and so reads from. Mirrors `PROCESS_HOOKS` in `packages/suite-tree/src/executor.ts`. */
const HOOK_SCOPE: Readonly<Record<string, TreeScope>> = {
  BeforeRun: "run",
  AfterRun: "run",
  BeforeAll: "worker",
  AfterAll: "worker",
};

/** The seam a package uses to say which functions its handler calls for the user (`WRAPS` in `packages/suite-tree/src/words.ts`). */
const WRAPS = Symbol.for("@autometa/suite-tree/wraps");

// The same scan as `wordsIn` in `packages/suite-tree/src/words.ts`, so the words found here are the words the run reads.
const wordsCache = new WeakMap<object, ReadonlySet<string>>();
const isWordCharacter = (character: string): boolean =>
  (character >= "a" && character <= "z") ||
  (character >= "A" && character <= "Z") ||
  (character >= "0" && character <= "9") ||
  character === "_" ||
  character === "$" ||
  character > "\u007f";

const wordsIn = (fn: (...args: never[]) => unknown): ReadonlySet<string> => {
  const known = wordsCache.get(fn);
  if (known) {
    return known;
  }
  const text = Function.prototype.toString.call(fn);
  const words = new Set<string>();
  const wrapped = (fn as unknown as Record<symbol, unknown>)[WRAPS];
  for (const inner of Array.isArray(wrapped) ? wrapped : []) {
    for (const word of wordsIn(inner as (...args: never[]) => unknown)) {
      words.add(word);
    }
  }
  let start = -1;
  for (let at = 0; at <= text.length; at += 1) {
    const inside = at < text.length && isWordCharacter(text.charAt(at));
    if (inside && start === -1) {
      start = at;
    } else if (!inside && start !== -1) {
      words.add(text.slice(start, at));
      start = -1;
    }
  }
  wordsCache.set(fn, words);
  return words;
};

/**
 * The fixtures in `view` that a function's text names, at a scope narrower than `reader`'s: each reads what the run
 * refuses with AM2513 when the function runs. Matches the run's own test (`namedFixtures` and `check` in
 * `packages/suite-tree/src/fixture-scopes.ts`), on the text, so it can over-name, as the run's scan does.
 */
const narrowerReads = (
  source: (...args: never[]) => unknown,
  view: TreeFixtureView,
  reader: TreeScope
): { readonly name: string; readonly scope: TreeScope }[] => {
  const words = wordsIn(source);
  const found: { readonly name: string; readonly scope: TreeScope }[] = [];
  for (const space of [view.app, view.top]) {
    for (const [name, record] of space) {
      if (words.has(name) && record.scope !== undefined && SCOPE_RANK[record.scope] > SCOPE_RANK[reader]) {
        found.push({ name, scope: record.scope });
      }
    }
  }
  return found;
};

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
        // AM2531 (D-99): the text of a fixture's factory names a fixture it can see that is narrower than the fixture itself.
        if (fixture.factory !== undefined && fixture.view !== undefined && fixture.scope !== undefined) {
          for (const read of narrowerReads(fixture.factory, fixture.view, fixture.scope)) {
            diagnostics.push({
              code: AM2531,
              severity: "warning",
              message:
                `The fixture "${fixture.name}" of "${id}" (${fixture.scope}-scoped) appears to read the fixture "${read.name}", which is ${read.scope}-scoped. ` +
                `A ${fixture.scope}-scoped fixture can read only fixtures of its own scope or a wider one, so the read fails with AM2513 when it runs.`,
              node: id,
            });
          }
        }
      }
    } else {
      missing.add(id);
      diagnostics.push({
        code: AM2504,
        severity: "error",
        message:
          `The suite tree declares ${meta.kind === "group" ? "group" : "module"} "${id}", which the config does not declare ` +
          `under modules.groups. Declare it there, or remove it from the tree.`,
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

  // AM2531 (D-99): a process hook reads the fixtures of its node in the scope the hook runs in, as the run checks it (AM2513).
  for (const registration of hookRegistrations) {
    const scope = HOOK_SCOPE[registration.hook];
    const view = nodes.get(registration.node)?.fixtures;
    if (scope === undefined || view === undefined) {
      continue;
    }
    for (const read of narrowerReads(registration.handler, view, scope)) {
      diagnostics.push({
        code: AM2531,
        severity: "warning",
        message:
          `The ${registration.hook} hook of "${registration.node}" (${scope}-scoped) appears to read the fixture "${read.name}", which is ${read.scope}-scoped. ` +
          `A ${scope}-scoped hook can read only fixtures of its own scope or a wider one, so the read fails with AM2513 when it runs.`,
        node: registration.node,
      });
    }
  }

  const stepInputs: StepInput[] = stepRegistrations.map((registration) => ({
    keyword: registration.keyword,
    expression: { kind: "cucumber", source: registration.expression },
    node: registration.node,
    source: sourceRef(registration.source, root),
    ...(registration.pack !== undefined ? { pack: registration.pack.name } : {}),
  }));
  const hookInputs: HookInput[] = hookRegistrations.map((registration) => ({
    kind: registration.hook,
    node: registration.node,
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
    const parameterRegistry = new ParameterTypeRegistry();
    const meta = nodes.get(node);
    for (const level of meta ? chainOf(meta) : []) {
      for (const type of level.own.parameterTypes) {
        parameterRegistry.defineParameterType(
          new ParameterType(type.name, [...type.regexp], Object, (...groups: string[]) => type.transformer(...groups), true, false)
        );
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
    // it inherits, as the builder's does, so the nearer of two matching definitions wins.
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

  const idOf = new Map<RcStep, StepId>(stepDefinitions.map((step) => [step, step.id] as const));
  const nodeOf = new Map<StepId, NodeId>(stepDefinitions.map((step) => [step.id, step.node] as const));
  const hookIdOf = new Map<RcHook, string>(hookDefinitions.map((hook) => [hook, hook.id] as const));

  return {
    root,
    index,
    environments: [],
    allEnvironments: [],
    steps: stepInputs,
    hooks: hookInputs,
    definitions: stepDefinitions,
    idOf,
    nodeOf,
    hookDefinitions,
    hookIdOf,
    tree,
    environmentOf,
  };
};
