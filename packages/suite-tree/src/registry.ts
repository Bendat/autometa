import type { SourceRef } from "@autometa/scopes";
import type { HookKind, HookOptions, NodeDecl, NodeKind, StepOptions, ParameterType, MatcherDef, TableTypeLike, DocStringTypeLike } from "./types";

/**
 * What a node holds at run time, beside its `decl`: the values a collector and the executor need, which the
 * `decl` (names and flags only) leaves out. Reached through {@link readNode}.
 */
export interface NodeMeta {
  readonly kind: NodeKind;
  readonly name: string;
  readonly path: string;
  readonly parent: NodeMeta | undefined;
  readonly decl: NodeDecl<NodeKind, any>;
  /** Only what this node registers itself; the parent's are reached through `parent`. */
  readonly own: {
    readonly parameterTypes: readonly ParameterType[];
    readonly tableTypes: readonly TableTypeLike[];
    readonly docStringTypes: readonly DocStringTypeLike[];
    readonly matchers: Readonly<Record<string, MatcherDef>>;
    readonly facets: Readonly<Record<string, object>>;
    readonly assertionMode: "hard" | "soft";
  };
}

export type StepKeyword = "Given" | "When" | "Then";

export interface StepRegistration {
  readonly kind: "step";
  readonly node: string;
  readonly keyword: StepKeyword;
  readonly expression: string;
  readonly options: StepOptions;
  readonly handler: (...args: any[]) => unknown;
  readonly source: SourceRef | undefined;
}

export interface HookRegistration {
  readonly kind: "hook";
  readonly node: string;
  readonly hook: HookKind;
  readonly options: HookOptions;
  readonly handler: (...args: any[]) => unknown;
  readonly source: SourceRef | undefined;
}

export type Registration = StepRegistration | HookRegistration;

/**
 * Everything the tree has declared in this process. It lives on `globalThis` under a registered symbol, so two
 * copies of this package (an ESM and a CJS build, say) share one registry, the way the rc collector reads its
 * markers.
 */
export interface SuiteTreeRegistry {
  /** Latest wins: a node file imported twice replaces the node declared at the same path. */
  readonly nodes: Map<string, NodeMeta>;
  /** In registration order, one per call. A host that loads the project again resets the registry first. */
  registrations: Registration[];
}

const REGISTRY_KEY = Symbol.for("@autometa/suite-tree/registry");

export function getRegistry(): SuiteTreeRegistry {
  const holder = globalThis as unknown as Record<symbol, SuiteTreeRegistry | undefined>;
  let registry = holder[REGISTRY_KEY];
  if (registry === undefined) {
    registry = { nodes: new Map(), registrations: [] };
    holder[REGISTRY_KEY] = registry;
  }
  return registry;
}

/** Forgets every node and registration. For tests, and for a host that reloads the project. */
export function resetRegistry(): void {
  const registry = getRegistry();
  registry.nodes.clear();
  registry.registrations = [];
}

/**
 * Adds a registration. There is no de-duplication: a registration is a call, and a loop makes several at one place
 * with closures that differ. A host that loads a project twice in one process calls {@link resetRegistry} first.
 */
export function record(registration: Registration): void {
  getRegistry().registrations.push(registration);
}
