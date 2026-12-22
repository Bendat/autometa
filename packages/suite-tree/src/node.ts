import { isReservedMatcherName, reservedMatcherNames } from "@autometa/assertions";
import { deriveEnv, describeShape, EMPTY_ENV, type SchemaValue } from "@autometa/env";
import { docStringOf, tableOf } from "@autometa/gherkin";
import { captureCallSite } from "@autometa/scopes";
import type { SourceRef } from "@autometa/scopes";

import { FEATURE_LEVEL_HOOKS, currentAfterStep, currentInFactory, currentOfOtherNode, invalid, requiresInvalid, responsePhraseTaken, rootFromOtherFile, stateConflict, stateInFactory, stateNameReserved, stateUnavailable, stepTagsRefused } from "./errors";
import { narrowerReads, readFixtures } from "./fixtures";
import { checkHookOptions, checkStepOptions } from "./options";
import { didYouMean } from "./unknown-keys";
import { PROCESS_HOOKS } from "./process-hooks";
import { record, getRegistry, type BroughtRecord, type FixtureRecord, type FixtureView, type NodeMeta, type PackMeta, type StateSlot, type StepKeyword } from "./registry";
import { readPacks } from "./packs";
import { checkStepData } from "./step-data";
import { checkRegExpStep, isStepExpression, stepCall } from "./step-expression";
import { getPackAttachHook, type PackAttachContext } from "./internal";
import { atOrBelow, seesSlot, slotsSeenBy } from "./scenario-state";
import { isFacet } from "./define";
import { ENSURE_MEMBERS, ENSURE_OWN_MEMBERS } from "./world-assertions";
import type {
  AnyNode,
  DefineSuite,
  HookKind,
  HookOptions,
  NodeDecl,
  NodeKind,
  NodeFn,
  RootNode,
  GroupNode,
  ModuleNode,
  Spec,
  StepOptions,
  FacetDef,
  AnyMatcherDef,
  ParameterType,
  TableTypeLike,
  DocStringTypeLike,
  StateHandle,
  PlaywrightFixtureName,
} from "./types";

/**
 * Where a node keeps its {@link NodeMeta}: a registered symbol, so a collector that loaded another copy of this
 * package reads the same field.
 */
const META = Symbol.for("@autometa/suite-tree/node");

const SLOTS = ["env", "state", "fixtures", "parameterTypes", "tableTypes", "docStringTypes", "assertions", "requires", "playwright", "use"];
const ASSERTION_KEYS = ["matchers", "facets", "mode"];
const HOOKS: readonly HookKind[] = [
  "Before", "After", "BeforeStep", "AfterStep", "BeforeAll", "AfterAll",
  "BeforeFeature", "AfterFeature", "BeforeRule", "AfterRule", "BeforeRun", "AfterRun",
];

/** What a node of this package carries, or `undefined` for anything else. */
export function readNode(value: unknown): NodeMeta | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  return (value as { [META]?: NodeMeta })[META];
}

export function isSuiteNode(value: unknown): value is AnyNode {
  return readNode(value) !== undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkName(what: string, name: unknown): asserts name is string {
  if (typeof name !== "string" || name.trim() === "") {
    throw invalid(`${what} needs a non-empty name.`);
  }
  if (name.includes("/") || name.includes("\\") || name.trim() !== name) {
    throw invalid(`${what}("${name}"): a name cannot contain a slash or start or end with a space. It becomes a part of the node's path.`);
  }
  if (name === "root") {
    throw invalid(`${what}("root"): "root" is the path of the root node.`);
  }
}

function listOf<T>(slot: string, value: unknown, kind: string): readonly T[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw invalid(`${slot} must be a list of ${kind} types.`);
  }
  for (const item of value) {
    if (!isRecord(item) || item["kind"] !== kind) {
      throw invalid(`${slot} holds something that is not a ${kind}: build each entry with define${kind[0]?.toUpperCase()}${kind.slice(1)}(...).`);
    }
  }
  return value as readonly T[];
}

function recordOf(slot: string, value: unknown): Record<string, unknown> {
  if (value === undefined) {
    return {};
  }
  if (!isRecord(value)) {
    throw invalid(`${slot} must be an object of named entries.`);
  }
  return value;
}

/** The name of each entry, and an error for a repeat inside one list or against an ancestor (names are unique across the tree). */
function uniqueNames(slot: string, entries: readonly { readonly name: string }[], inherited: (name: string) => boolean): void {
  const seen = new Set<string>();
  for (const { name } of entries) {
    if (seen.has(name) || inherited(name)) {
      throw invalid(`${slot}: "${name}" is already registered on this node or an ancestor. Names are unique across the tree.`);
    }
    seen.add(name);
  }
}

function inheritedBy(parent: NodeMeta | undefined, pick: (meta: NodeMeta) => readonly { readonly name: string }[]): (name: string) => boolean {
  return (name) => {
    for (let node = parent; node !== undefined; node = node.parent) {
      if (pick(node).some((entry) => entry.name === name)) {
        return true;
      }
    }
    return false;
  };
}

function inheritedKey(parent: NodeMeta | undefined, pick: (meta: NodeMeta) => Readonly<Record<string, unknown>>): (name: string) => boolean {
  return (name) => {
    for (let node = parent; node !== undefined; node = node.parent) {
      if (name in pick(node)) {
        return true;
      }
    }
    return false;
  };
}

/** Who has a matcher or facet name already: the node or ancestor that declared it, or the fixture that brought it. */
interface Holder {
  readonly node: string;
  readonly value: unknown;
  /** Set when a package fixture brought it: the package, and the fixture's key. */
  readonly from?: string;
  readonly fixture?: string;
}

const hasOwn = (record: object, name: string): boolean => Object.prototype.hasOwnProperty.call(record, name);

/** The nearest ancestor that has `name` on its chain, brought or declared. */
function holderAbove(kind: "matchers" | "facets", name: string, parent: NodeMeta | undefined): Holder | undefined {
  for (let node = parent; node !== undefined; node = node.parent) {
    const brought = node.own.brought.find((entry) => hasOwn(entry[kind], name));
    if (brought !== undefined) {
      return { node: node.path, value: brought[kind][name], from: brought.from, fixture: brought.fixture };
    }
    if (hasOwn(node.own[kind], name)) {
      return { node: node.path, value: node.own[kind][name] };
    }
  }
  return undefined;
}

/** For the inherited-name error: where an inherited name was brought from, when a package fixture brought it. */
function broughtNote(kind: "matchers" | "facets", name: string, parent: NodeMeta | undefined): string {
  const holder = holderAbove(kind, name, parent);
  return holder?.from === undefined ? "" : ` It was brought by ${describeHolder(holder)}.`;
}

/** How a holder reads in a message: "the fixture "http" of "root" (from "@autometa/http")", or "the declaration of "root"". */
const describeHolder = (holder: Holder): string =>
  holder.from === undefined ? `the declaration of "${holder.node}"` : `the fixture "${holder.fixture ?? ""}" of "${holder.node}" (from "${holder.from}")`;

/**
 * What the node's package fixtures bring to its chain (D-101 2.2). A name is added to the node's own matchers or facets
 * unless it is already there:
 *
 * 1. Brought by two fixtures with the same `from`: the first stays, silently.
 * 2. Brought, and the node or an ancestor declares the same value: it stays as declared, silently.
 * 3. Brought, and the node or an ancestor declares a different value: AM2502.
 * 4. Brought by two packages (`from` differs): AM2502, naming both.
 *
 * (A node that declares a name an ancestor brought is the inherited-name error, as it is for any inherited name.)
 */
function bringAssertions(
  path: string,
  parent: NodeMeta | undefined,
  declared: { readonly matchers: Readonly<Record<string, unknown>>; readonly facets: Readonly<Record<string, unknown>> },
  fixtures: readonly FixtureRecord[]
): {
  readonly matchers: Record<string, AnyMatcherDef>;
  readonly facets: Record<string, FacetDef>;
  readonly brought: readonly BroughtRecord[];
} {
  const added = { matchers: {} as Record<string, AnyMatcherDef>, facets: {} as Record<string, FacetDef> };
  const earlier = { matchers: new Map<string, Holder>(), facets: new Map<string, Holder>() };
  const brought: BroughtRecord[] = [];
  const what = { matchers: "matcher", facets: "facet" } as const;
  for (const fixture of fixtures) {
    const brings = fixture.brings;
    if (brings === undefined) {
      continue;
    }
    const mine = { matchers: {} as Record<string, AnyMatcherDef>, facets: {} as Record<string, FacetDef> };
    for (const kind of ["matchers", "facets"] as const) {
      for (const [name, value] of Object.entries(brings[kind])) {
        if (kind === "facets" && ENSURE_OWN_MEMBERS.includes(name)) {
          throw invalid(`fixtures on "${path}": the fixture "${fixture.name}" brings the facet "${name}", which ensure keeps for itself (${ENSURE_OWN_MEMBERS.join(", ")}). Pick another name.`);
        }
        const holder: Holder | undefined = hasOwn(declared[kind], name)
          ? { node: path, value: declared[kind][name] }
          : (earlier[kind].get(name) ?? holderAbove(kind, name, parent));
        if (holder !== undefined) {
          const where = `fixtures on "${path}": the fixture "${fixture.name}" (from "${brings.from}") brings the ${what[kind]} "${name}", but ${describeHolder(holder)} has it`;
          if (holder.from !== undefined && holder.from !== brings.from) {
            throw invalid(`${where}, brought by another package. One package must bring it, or one must rename it.`);
          }
          if (holder.from === undefined && holder.value !== value) {
            const hint =
              kind === "matchers"
                ? `If it is the package's own, drop it from assertions.matchers there: the fixture brings it.`
                : `If it is the package's own, drop it from assertions.facets there: the fixture brings it.`;
            throw invalid(`${where}, as a different ${what[kind]}. A name belongs to one ${what[kind]}. ${hint}`);
          }
          continue;
        }
        (mine[kind] as Record<string, unknown>)[name] = value;
        (added[kind] as Record<string, unknown>)[name] = value;
        earlier[kind].set(name, { node: path, value, from: brings.from, fixture: fixture.name });
      }
    }
    if (Object.keys(mine.matchers).length > 0 || Object.keys(mine.facets).length > 0) {
      brought.push(Object.freeze({ fixture: fixture.name, from: brings.from, matchers: Object.freeze(mine.matchers), facets: Object.freeze(mine.facets) }));
    }
  }
  return { matchers: added.matchers, facets: added.facets, brought: Object.freeze(brought) };
}

/** The slot an ancestor declared under `name`: the nearest one, with the node that declares it. */
function inheritedSlot(parent: NodeMeta | undefined, name: string): { readonly slot: StateSlot; readonly node: NodeMeta } | undefined {
  for (let node = parent; node !== undefined; node = node.parent) {
    // Own properties only: a slot named `constructor` or `toString` is not inherited from Object.prototype.
    if (Object.prototype.hasOwnProperty.call(node.own.state, name)) {
      return { slot: node.own.state[name] as StateSlot, node };
    }
  }
  return undefined;
}

const describeSlot = (slot: StateSlot): string => (slot.kind === "response" ? `response("${slot.phrase ?? ""}")` : "slot()");

interface ChainResponsePhraseEntry {
  readonly owner: string;
  readonly slotName?: string;
  readonly pack?: PackMeta;
}

/** Collects every response phrase visible from `node` upward across node state and attached step packs. */
function collectChainResponsePhrases(node: NodeMeta | undefined): Map<string, ChainResponsePhraseEntry> {
  const seen = new Map<string, ChainResponsePhraseEntry>();
  for (let current = node; current !== undefined; current = current.parent) {
    for (const [slotName, slot] of Object.entries(current.own.state)) {
      if (slot.kind === "response" && slot.phrase !== undefined && !seen.has(slot.phrase)) {
        seen.set(slot.phrase, { owner: `slot "${slotName}" on "${current.path}"`, slotName });
      }
    }
    for (const pack of current.own.packs) {
      for (const [slotName, slot] of Object.entries(pack.state)) {
        if (slot.kind === "response" && slot.phrase !== undefined && !seen.has(slot.phrase)) {
          seen.set(slot.phrase, {
            owner: `slot "${slotName}" of step pack "${pack.name}" (on "${current.path}")`,
            pack,
          });
        }
      }
    }
  }
  return seen;
}

/**
 * The `state` slot: each entry is `slot<T>()` or `response<T>(phrase)`. A descendant may declare a name again as the
 * same kind of slot (the type check compares the types, which are gone at run time); another kind, or a response
 * with another phrase, is a conflict. `has` is the name of `state.has(...)`.
 */
function readState(value: unknown, parent: NodeMeta | undefined, path: string): Readonly<Record<string, StateSlot>> {
  const declared = recordOf("state", value);
  const slots: [string, StateSlot][] = [];
  const ownPhrases = new Map<string, string>();
  const ancestorPhrases = collectChainResponsePhrases(parent);

  for (const [name, entry] of Object.entries(declared)) {
    if (name === "has") {
      throw stateNameReserved(path);
    }
    if (!isRecord(entry) || (entry["kind"] !== "slot" && entry["kind"] !== "response")) {
      throw invalid(`state.${name} is not a slot: build it with slot<T>() or response<T>("phrase").`);
    }
    const slot: StateSlot =
      entry["kind"] === "response" ? { kind: "response", phrase: entry["phrase"] as string } : { kind: "slot" };
    const inherited = inheritedSlot(parent, name);
    if (inherited !== undefined && (inherited.slot.kind !== slot.kind || inherited.slot.phrase !== slot.phrase)) {
      throw stateConflict(name, path, inherited.node.path, describeSlot(inherited.slot), describeSlot(slot));
    }
    if (slot.kind === "response" && slot.phrase !== undefined) {
      const ownExisting = ownPhrases.get(slot.phrase);
      if (ownExisting !== undefined) {
        throw responsePhraseTaken(slot.phrase, `node "${path}" (slot "${name}")`, `slot "${ownExisting}" on "${path}"`);
      }
      const inheritedPhrase = ancestorPhrases.get(slot.phrase);
      if (inheritedPhrase !== undefined && inheritedPhrase.slotName !== name) {
        throw responsePhraseTaken(slot.phrase, `node "${path}" (slot "${name}")`, inheritedPhrase.owner);
      }
      ownPhrases.set(slot.phrase, name);
    }
    slots.push([name, Object.freeze(slot)]);
  }
  // fromEntries defines own properties, so a slot named `__proto__` is a slot and not a prototype.
  return Object.freeze(Object.fromEntries(slots));
}

/**
 * `requires`: a requirement set's name (the config defines it, and the plan checks that it does), or a list of keys of
 * this node's env that must all have a value (D-31).
 */
function readRequires(value: unknown, env: SchemaValue, path: string): string | readonly string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === "string") {
    if (value.trim() === "") {
      throw requiresInvalid(path, "a requirement set's name cannot be empty.");
    }
    return value;
  }
  if (!Array.isArray(value) || value.some((key) => typeof key !== "string")) {
    throw requiresInvalid(path, 'write a requirement set\'s name ("importAuth") or a list of keys of this node\'s env (["GATEWAY_API_KEY"]).');
  }
  const keys = Object.keys(env.shape);
  for (const key of value as string[]) {
    if (!Object.prototype.hasOwnProperty.call(env.shape, key)) {
      throw requiresInvalid(
        path,
        `"${key}" is not a key of this node's env. ` +
          `${keys.length === 0 ? "The node sees no env keys: declare one with env: (parent) => ({ ... })." : `Its keys are ${keys.join(", ")}.`} ` +
          "To use a requirement set from the config, write its name as a string."
      );
    }
  }
  return Object.freeze([...(value as string[])]);
}

/** `playwright`: which of Playwright's `page` and `context` the node's scenarios need (D-192). */
function readPlaywright(value: unknown, path: string): readonly PlaywrightFixtureName[] {
  if (value === undefined) {
    return Object.freeze([]);
  }
  if (!Array.isArray(value) || value.some((name) => name !== "page" && name !== "context")) {
    throw invalid(
      `playwright on "${path}" is a list of "page" and "context", not ${JSON.stringify(value)}: request and browserName are always there on Playwright, so leave them out.`
    );
  }
  return Object.freeze([...(value as PlaywrightFixtureName[])]);
}

/** Checks a declaration and reads out what it says. */
function readDeclaration(def: unknown, parent: NodeMeta | undefined, path: string): NodeMeta["own"] & { readonly view: FixtureView; readonly schema: SchemaValue } {
  if (def !== undefined && !isRecord(def)) {
    throw invalid("A node's declaration must be an object.");
  }
  const declaration = def ?? {};
  for (const key of Object.keys(declaration)) {
    if (!SLOTS.includes(key)) {
      throw invalid(`Unknown slot "${key}" in a node's declaration.${didYouMean(key, SLOTS)} The slots are ${SLOTS.join(", ")}. Hooks are registered with the node's Before, After, BeforeAll ... functions.`);
    }
  }
  const derived = deriveEnv(declaration["env"], parent?.env ?? EMPTY_ENV, path);
  const requires = readRequires(declaration["requires"], derived.schema, path);
  const playwright = readPlaywright(declaration["playwright"], path);

  const state = readState(declaration["state"], parent, path);
  const fixtures = readFixtures(declaration["fixtures"], parent, path);
  const parameterTypes = listOf<ParameterType>("parameterTypes", declaration["parameterTypes"], "parameterType");
  const tableTypes = listOf<TableTypeLike>("tableTypes", declaration["tableTypes"], "tableType");
  const docStringTypes = listOf<DocStringTypeLike>("docStringTypes", declaration["docStringTypes"], "docStringType");
  uniqueNames("parameterTypes", parameterTypes, inheritedBy(parent, (n) => n.own.parameterTypes));
  uniqueNames("tableTypes", tableTypes, inheritedBy(parent, (n) => n.own.tableTypes));
  uniqueNames("docStringTypes", docStringTypes, inheritedBy(parent, (n) => n.own.docStringTypes));

  const inheritedTypes = new Set<string>();
  for (let node = parent; node !== undefined; node = node.parent) {
    for (const type of node.own.parameterTypes) {
      inheritedTypes.add(type.name);
    }
  }
  const packs = readPacks(declaration["use"], parent, path, inheritedTypes, parameterTypes.map((type) => type.name));

  // D-90 (Q-94): verify newly attached packs' response phrases do not collide with any node state or other pack along the chain.
  const chainPhrases = collectChainResponsePhrases(parent);
  for (const [slotName, slot] of Object.entries(state)) {
    if (slot.kind === "response" && slot.phrase !== undefined) {
      chainPhrases.set(slot.phrase, { owner: `slot "${slotName}" on "${path}"`, slotName });
    }
  }
  for (const pack of packs) {
    for (const [slotName, slot] of Object.entries(pack.state)) {
      if (slot.kind !== "response" || slot.phrase === undefined) {
        continue;
      }
      const existing = chainPhrases.get(slot.phrase);
      if (existing !== undefined && existing.pack !== pack) {
        throw responsePhraseTaken(
          slot.phrase,
          `step pack "${pack.name}" (slot "${slotName}") on "${path}"`,
          existing.owner
        );
      }
      if (existing === undefined) {
        chainPhrases.set(slot.phrase, {
          owner: `slot "${slotName}" of step pack "${pack.name}" (on "${path}")`,
          pack,
        });
      }
    }
  }

  const assertions = recordOf("assertions", declaration["assertions"]);
  for (const key of Object.keys(assertions)) {
    if (!ASSERTION_KEYS.includes(key)) {
      throw invalid(`Unknown key "${key}" in assertions.${didYouMean(key, ASSERTION_KEYS)} The keys are ${ASSERTION_KEYS.join(", ")}.`);
    }
  }
  const matchers = recordOf("assertions.matchers", assertions["matchers"]);
  for (const [name, matcher] of Object.entries(matchers)) {
    if (!isRecord(matcher) || matcher["kind"] !== "matcher") {
      throw invalid(`assertions.matchers.${name} is not a matcher: build it with defineMatcher(...).`);
    }
  }
  const facets = recordOf("assertions.facets", assertions["facets"]);
  const inheritedMatcher = inheritedKey(parent, (n) => n.own.matchers);
  const inheritedFacet = inheritedKey(parent, (n) => n.own.facets);
  for (const name of Object.keys(matchers)) {
    if (isReservedMatcherName(name)) {
      throw invalid(`assertions.matchers: "${name}" is a member of every ensure(...) chain (${reservedMatcherNames().join(", ")}); a matcher cannot take it. Pick another name.`);
    }
    if (inheritedMatcher(name)) {
      throw invalid(`assertions.matchers: "${name}" is inherited. A matcher cannot be replaced; pick another name.${broughtNote("matchers", name, parent)}`);
    }
  }
  for (const [name, facet] of Object.entries(facets)) {
    if (ENSURE_MEMBERS.includes(name)) {
      throw invalid(`assertions.facets: "${name}" is reserved by ensure (${ENSURE_MEMBERS.join(", ")}); a facet cannot take it. Pick another name.`);
    }
    if (inheritedFacet(name)) {
      throw invalid(`assertions.facets: "${name}" is inherited. A facet cannot be replaced; pick another name.${broughtNote("facets", name, parent)}`);
    }
    if (!isFacet(facet)) {
      throw invalid(
        `assertions.facets.${name} is not a facet: a facet is declared with defineFacet(...), and a plain object is not accepted. ` +
          `Wrap it: ${name}: defineFacet((ctx) => ({ ...its methods })), where ctx is { ensure, isNot, world }.`
      );
    }
  }
  const mode = assertions["mode"];
  if (mode !== undefined && mode !== "hard" && mode !== "soft") {
    throw invalid(`assertions.mode must be "hard" or "soft", not ${JSON.stringify(mode)}.`);
  }

  // D-101: what the node's package fixtures bring is on its chain as if it had declared it, so the executor and the packs read one list.
  const bringing = bringAssertions(path, parent, { matchers, facets }, fixtures.records);
  const allMatchers = { ...matchers, ...bringing.matchers };
  const allFacets = { ...facets, ...bringing.facets };

  if (Array.isArray(declaration["use"])) {
    const matcherNames = new Set<string>(Object.keys(allMatchers));
    for (let ancestor = parent; ancestor !== undefined; ancestor = ancestor.parent) {
      for (const name of Object.keys(ancestor.own.matchers)) {
        matcherNames.add(name);
      }
    }
    const attachCtx: PackAttachContext = {
      node: path,
      envKeys: Object.keys(derived.schema.shape),
      matchers: [...matcherNames],
    };
    const seenAttached = new Set<unknown>();
    for (const entry of declaration["use"]) {
      if (seenAttached.has(entry)) {
        continue;
      }
      seenAttached.add(entry);
      const hook = getPackAttachHook(entry);
      if (hook !== undefined) {
        hook(attachCtx);
      }
    }
  }

  // Copies: the caller may go on using the arrays and records it passed in, and the node must not see that.
  return {
    parameterTypes: Object.freeze([...parameterTypes]),
    tableTypes: Object.freeze([...tableTypes]),
    docStringTypes: Object.freeze([...docStringTypes]),
    matchers: Object.freeze(allMatchers) as Record<string, AnyMatcherDef>,
    facets: Object.freeze(allFacets) as Record<string, FacetDef>,
    brought: bringing.brought,
    assertionMode: mode ?? parent?.own.assertionMode ?? "hard",
    state,
    fixtures: fixtures.records,
    view: fixtures.view,
    env: derived.own,
    schema: derived.schema,
    requires,
    playwright,
    packs,
  };
}

function makeDecl(kind: NodeKind, name: string, parent: NodeMeta | undefined, own: NodeMeta["own"], env: SchemaValue): NodeDecl<NodeKind, Spec> {
  const decl = {
    kind,
    name,
    ...(parent !== undefined ? { parent: parent.path } : {}),
    // Names and flags of every key the node sees: never a value (T7).
    env: describeShape(env),
    own: Object.freeze({
      env: Object.freeze([...own.env]),
      fixtures: Object.freeze(
        Object.fromEntries(
          own.fixtures.map((entry) => [entry.name, Object.freeze({ space: entry.space, scope: entry.scope, override: entry.override, layer: entry.layer })])
        )
      ),
      state: Object.freeze(
        Object.fromEntries(
          Object.entries(own.state).map(([name, slot]) => [name, Object.freeze(slot.kind === "response" ? { kind: slot.kind, phrase: slot.phrase } : { kind: slot.kind })])
        )
      ),
      parameterTypes: Object.freeze(own.parameterTypes.map((entry) => entry.name)),
      tableTypes: Object.freeze(own.tableTypes.map((entry) => entry.name)),
      docStringTypes: Object.freeze(own.docStringTypes.map((entry) => entry.name)),
      matchers: Object.freeze(Object.keys(own.matchers)),
      facets: Object.freeze(Object.keys(own.facets)),
      brought: Object.freeze(
        Object.fromEntries(
          own.brought.map((entry) => [
            entry.fixture,
            Object.freeze({ from: entry.from, matchers: Object.freeze(Object.keys(entry.matchers)), facets: Object.freeze(Object.keys(entry.facets)) }),
          ])
        )
      ),
      packs: Object.freeze(own.packs.map((pack) => pack.name)),
      ...(own.requires !== undefined ? { requires: own.requires } : {}),
      assertionMode: own.assertionMode,
    }),
  };
  return Object.freeze(decl) as unknown as NodeDecl<NodeKind, Spec>;
}

/** The nodes from the root down to `meta`. */
function chainOf(meta: NodeMeta): readonly NodeMeta[] {
  const nodes: NodeMeta[] = [];
  for (let node: NodeMeta | undefined = meta; node !== undefined; node = node.parent) {
    nodes.unshift(node);
  }
  return nodes;
}

function stepFunction(meta: NodeMeta, keyword: StepKeyword) {
  const path = meta.path;
  return function register(expression: unknown, optionsOrHandler: unknown, maybeHandler?: unknown): void {
    const hasOptions = typeof optionsOrHandler !== "function";
    const options = hasOptions ? optionsOrHandler : {};
    const handler = hasOptions ? maybeHandler : optionsOrHandler;
    if (!isStepExpression(expression)) {
      throw invalid(`${keyword}(...) on "${path}" needs the step text as its first argument: a string, or a RegExp.`);
    }
    const named = `${stepCall(keyword, expression)} on "${path}"`;
    if (expression instanceof RegExp) {
      checkRegExpStep(named, expression);
    }
    if (hasOptions && !isRecord(options)) {
      throw invalid(`${named}: options go between the text and the handler, as an object.`);
    }
    if (hasOptions && isRecord(options) && "tags" in options) {
      throw stepTagsRefused(named);
    }
    if (hasOptions && isRecord(options)) {
      checkStepOptions(named, options);
      checkStepData(named, options, chainOf(meta));
    }
    if (typeof handler !== "function") {
      throw invalid(`${named} needs a handler function as its last argument.`);
    }
    record({
      kind: "step",
      node: path,
      owner: meta,
      keyword,
      expression,
      options: options as StepOptions,
      handler: handler as (...args: any[]) => unknown,
      source: captureCallSite(),
    });
  };
}

function hookFunction(meta: NodeMeta, hook: HookKind) {
  const path = meta.path;
  return function register(optionsOrHandler: unknown, maybeHandler?: unknown): void {
    const hasOptions = typeof optionsOrHandler !== "function";
    const options = hasOptions ? optionsOrHandler : {};
    const handler = hasOptions ? maybeHandler : optionsOrHandler;
    if (typeof optionsOrHandler === "string") {
      throw invalid(`${hook}("${optionsOrHandler}") on "${path}": a hook's name is an option, not a first argument. Write ${hook}({ name: "${optionsOrHandler}" }, handler).`);
    }
    if (hasOptions && !isRecord(options)) {
      throw invalid(`${hook}(...) on "${path}": options go before the handler, as an object.`);
    }
    if (typeof handler !== "function") {
      throw invalid(`${hook}(...) on "${path}" needs a handler function as its last argument.`);
    }
    if (hasOptions && isRecord(options)) {
      checkHookOptions(`${hook}(...) on "${path}"`, options);
    }
    // D-99: a process hook reads the fixtures of its node at the scope it runs in, so its text is checked for narrower ones here.
    const processHook = PROCESS_HOOKS[hook];
    record({
      kind: "hook",
      node: path,
      owner: meta,
      hook,
      options: options as HookOptions,
      handler: handler as (...args: any[]) => unknown,
      source: captureCallSite(),
      readsNarrower:
        processHook === undefined
          ? []
          : narrowerReads(handler as (...args: never[]) => unknown, meta.fixtures, processHook.level, hook),
    });
  };
}

/**
 * E4: the running step's world, for helpers. The executor says what it is; outside a step or a hook there is none.
 * It answers a step or hook of this node or of a node below it, while that step runs (D-108): a step has the world of
 * the node that declares it, so another node's step would hand back a world without what this node declares.
 */
function currentFunction(meta: NodeMeta) {
  const { path } = meta;
  return function current(): unknown {
    const factory = getRegistry().currentFactory?.();
    if (factory !== undefined) {
      throw currentInFactory(path, factory.name, factory.node);
    }
    const running = getRegistry().currentStep?.();
    if (running === undefined) {
      throw invalid(`current() on "${path}" was called outside a running step. Call it from a step or a hook.`);
    }
    if (running.ended) {
      throw currentAfterStep(path, running.node);
    }
    if (!atOrBelow(running.node, meta)) {
      throw currentOfOtherNode(path, running.node);
    }
    return running.world;
  };
}

/**
 * `node.state.createJob.get()`, `.set(value)` and `.has()`: the node's slots (and its ancestors') as handles that find
 * the running scenario themselves (E2, the imported form of D-24). They work in a step or hook of the node or of a
 * node below it, and nowhere else (AM2510).
 */
function stateHandles(meta: NodeMeta): Readonly<Record<string, StateHandle<unknown>>> {
  const chain: NodeMeta[] = [];
  for (let node: NodeMeta | undefined = meta; node !== undefined; node = node.parent) {
    chain.unshift(node);
  }
  const handles: [string, StateHandle<unknown>][] = [];
  for (const [name, slot] of slotsSeenBy(chain)) {
    const reach = (call: string) => {
      const label = `${meta.path === "root" ? "root" : meta.name}.state.${name}.${call}()`;
      const current = getRegistry().currentState?.();
      if (current === undefined) {
        throw stateUnavailable(`${label} was called outside a running step or hook. Call it from a step or a hook of "${slot.owner.path}" or a node below it.`);
      }
      if (current.factory !== undefined) {
        throw stateInFactory(label, current.factory);
      }
      if (current.state === undefined) {
        throw stateUnavailable(`${label} was called in a ${FEATURE_LEVEL_HOOKS} hook. State belongs to one scenario: use Before and After.`);
      }
      if (!seesSlot(current.node, slot.owner)) {
        throw stateUnavailable(`${label}: "${name}" is declared on "${slot.owner.path}", and the running step belongs to "${current.node}". Only that node and the nodes below it see the slot.`);
      }
      return current.state;
    };
    handles.push([
      name,
      Object.freeze({
        get: () => reach("get").read(slot),
        set: (value: unknown) => reach("set").write(slot, value),
        has: () => reach("has").has(slot),
      }),
    ]);
  }
  return Object.freeze(Object.fromEntries(handles));
}

/** `file:line` of a call site, for a message: forward slashes, so a path written on Windows reads the same. */
const whereOf = (source: SourceRef | undefined): string => {
  if (source?.file === undefined) {
    return "an unknown file";
  }
  const file = source.file.replace(/\\/gu, "/");
  return source.line === undefined ? file : `${file}:${source.line}`;
};

function createNode(kind: NodeKind, name: string, parent: NodeMeta | undefined, def: unknown): AnyNode {
  const path = parent === undefined ? "root" : parent.kind === "root" ? name : `${parent.path}/${name}`;
  // A root records the call site it was declared at. A second root from another file is refused (AM2533); the same file
  // evaluated again (a re-import, a watch reload) replaces it, as any node does. Checked before anything is registered.
  const source = kind === "root" ? captureCallSite() : undefined;
  const previous = kind === "root" ? getRegistry().nodes.get("root") : undefined;
  if (previous?.source?.file !== undefined && source?.file !== undefined && previous.source.file !== source.file) {
    throw rootFromOtherFile(whereOf(previous.source), whereOf(source));
  }
  const { view, schema, ...own } = readDeclaration(def, parent, path);
  const decl = makeDecl(kind, name, parent, own, schema);
  const meta: NodeMeta = Object.freeze({ kind, name, path, parent, decl, own, fixtures: view, env: schema, source });
  // A pack's steps join the node's own, before any step file adds more. Every node that lists a pack gets its own copy,
  // owned by that node: the steps run with the world of the node that attached them, so a group that overrides a fixture
  // and attaches the pack again runs the pack's steps with its own. Copies on different nodes are not twins; the nearer
  // node wins as for any inherited step. The pack's state is one store along the chain, whichever copy runs.
  for (const pack of own.packs) {
    for (const step of pack.steps) {
      record({ kind: "step", node: path, owner: meta, ...step, pack });
    }
  }

  const node: Record<string | symbol, unknown> = { kind, name, path, decl };
  for (const keyword of ["Given", "When", "Then"] as const) {
    node[keyword] = stepFunction(meta, keyword);
  }
  for (const hook of HOOKS) {
    node[hook] = hookFunction(meta, hook);
  }
  // The builders are the gherkin package's: what a node adds is the types, which name its parameter types (data-tables DT5).
  node["tableOf"] = tableOf;
  node["docStringOf"] = docStringOf;
  node["current"] = currentFunction(meta);
  node["state"] = stateHandles(meta);
  Object.defineProperty(node, META, { value: meta, enumerable: false });
  if (kind === "root") {
    node["group"] = (groupName: unknown, groupDef?: unknown) => {
      checkName("root.group", groupName);
      return child("group", groupName, meta, groupDef);
    };
  } else if (kind === "group" || kind === "module") {
    // A module declares submodules as a group does: the path is `<group>/<module>/<submodule>`, to any depth the config declares.
    node["module"] = (moduleName: unknown, moduleDef?: unknown) => {
      checkName(`${kind}.module`, moduleName);
      return child("module", moduleName, meta, moduleDef);
    };
  }
  getRegistry().nodes.set(path, meta);
  return Object.freeze(node) as unknown as AnyNode;
}

function child(kind: "group" | "module", name: string, parent: NodeMeta, def: unknown): AnyNode {
  return createNode(kind, name, parent, def);
}

/**
 * The root of the suite: `defineSuite({...})`. Groups hang off it with `root.group(name, def?)`, and a step file
 * binds to its node by importing `Given`, `When`, `Then` and the hooks from it.
 *
 * ```ts
 * export const root = defineSuite({ parameterTypes: [statusCode] });
 * export const { Given, When, Then } = root;
 * ```
 */
export const defineSuite = ((def?: unknown): RootNode<any> => createNode("root", "root", undefined, def) as RootNode<any>) as DefineSuite;

export type { NodeFn, GroupNode, ModuleNode };
