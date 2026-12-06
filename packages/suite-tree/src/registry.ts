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
  /** In registration order. A step file imported twice replaces its earlier registrations (same place, same node). */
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

function sameSite(a: SourceRef | undefined, b: SourceRef | undefined): boolean {
  return a?.file !== undefined && a.file === b?.file && a.line === b.line && a.column === b.column;
}

/**
 * The same registration seen again: same node, same place in the file, same text and options. The place alone
 * is not enough: when no frame outside Autometa is found, every registration gets an Autometa frame as its place.
 */
function sameRegistration(a: Registration, b: Registration): boolean {
  if (a.kind !== b.kind || a.node !== b.node || !sameSite(a.source, b.source)) {
    return false;
  }
  if (String(a.handler) !== String(b.handler) || JSON.stringify(a.options) !== JSON.stringify(b.options)) {
    return false;
  }
  if (a.kind === "step") {
    const other = b as StepRegistration;
    return a.keyword === other.keyword && a.expression === other.expression;
  }
  return a.hook === (b as HookRegistration).hook;
}

export function record(registration: Registration): void {
  const registry = getRegistry();
  const index = registry.registrations.findIndex((existing) => sameRegistration(existing, registration));
  if (index === -1) {
    registry.registrations.push(registration);
  } else {
    registry.registrations[index] = registration;
  }
}
