import { captureCallSite } from "@autometa/scopes";

import { FEATURE_LEVEL_HOOKS, invalid, packNeedsNotMet, stepTagsRefused, packNameTaken, responsePhraseTaken, stateInFactory, stateUnavailable } from "./errors";
import { getRegistry, type NodeMeta, type PackMeta, type PackStep, type SlotRef, type StateSlot, type StepKeyword } from "./registry";
import { checkStepOptions } from "./options";
import { didYouMean } from "./unknown-keys";
import { checkStepData } from "./step-data";
import { checkRegExpStep, isStepExpression, stepCall } from "./step-expression";
import { packAttached } from "./scenario-state";
import { readStepSourceInEffect, registerPackSlotRefs } from "./internal";
import type {
  AnchorNeed,
  AnyNode,
  Need,
  PackNeedOf,
  PackParamsOf,
  PackSteps,
  PackStateOf,
  PackWorldOf,
  ParamMap,
  ParameterType,
  Requires,
  StateDecl,
  StepPack,
  StepWorld,
} from "./types";

/** Where a pack keeps its {@link PackMeta}: a registered symbol, so a collector that loaded another copy reads the same field. */
const PACK = Symbol.for("@autometa/suite-tree/pack");
/** What `need<T>()` returns. It carries no data: the type is the need, and the compiler is what checks it. */
const NEED = Symbol.for("@autometa/suite-tree/need");
/** Where a node keeps meta (see `node.ts`): read here to tell an anchor node from a name, without importing the node module. */
const NODE = Symbol.for("@autometa/suite-tree/node");

const nodeMetaOf = (value: unknown): NodeMeta | undefined =>
  typeof value === "object" && value !== null ? (value as { [NODE]?: NodeMeta })[NODE] : undefined;

/** What a pack of this package carries, or `undefined` for anything else. */
export function readPack(value: unknown): PackMeta | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  return (value as { [PACK]?: PackMeta })[PACK];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * What a distributed pack needs of the node's world, written as a type: `need<{ http: HttpClient }>()`. It checks, at the
 * `use` line, that the node's world has each key with an assignable type, at any depth. It is a marker at run time:
 * nothing of the type is left to check there.
 *
 * ```ts
 * defineStepPack("http-status", { requires: { world: need<{ http: HttpClient }>() } }, ({ When }) => { ... });
 * ```
 */
export function need<T extends object>(): Need<T> {
  return Object.freeze({ [NEED]: true }) as unknown as Need<T>;
}

const KEYWORDS: readonly StepKeyword[] = ["Given", "When", "Then"];

/** The slots of a pack's `state`: the same kinds as a node's, and the same checks. */
function readPackState(pack: string, value: unknown): Readonly<Record<string, StateSlot>> {
  if (value === undefined) {
    return {};
  }
  if (!isRecord(value)) {
    throw invalid(`defineStepPack("${pack}"): state must be an object of slots, { order: slot<Order>() }.`);
  }
  const slots: [string, StateSlot][] = [];
  const phrases = new Map<string, string>();
  for (const [name, entry] of Object.entries(value)) {
    if (!isRecord(entry) || (entry["kind"] !== "slot" && entry["kind"] !== "response")) {
      throw invalid(`defineStepPack("${pack}"): state.${name} is not a slot: build it with slot<T>() or response<T>("phrase").`);
    }
    if (entry["kind"] === "response") {
      const phrase = entry["phrase"] as string;
      const seen = phrases.get(phrase);
      if (seen !== undefined) {
        throw responsePhraseTaken(phrase, `step pack "${pack}" (slot "${name}")`, `slot "${seen}" of the same step pack`);
      }
      phrases.set(phrase, name);
    }
    slots.push([name, Object.freeze(entry["kind"] === "response" ? { kind: "response" as const, phrase: entry["phrase"] as string } : { kind: "slot" as const })]);
  }
  return Object.freeze(Object.fromEntries(slots));
}

/** The pack's `requires`: a need marker for the world and parameter types as values. */
function readRequires(pack: string, value: unknown): string[] {
  if (value === undefined) {
    return [];
  }
  if (!isRecord(value)) {
    throw invalid(`defineStepPack("${pack}"): requires must be an object, { world: need<{ ... }>(), parameterTypes: [...] }.`);
  }
  for (const key of Object.keys(value)) {
    if (key !== "world" && key !== "parameterTypes") {
      throw invalid(`defineStepPack("${pack}"): unknown key "${key}" in requires.${didYouMean(key, ["world", "parameterTypes"])} The keys are world and parameterTypes.`);
    }
  }
  const world = value["world"];
  if (world !== undefined && !(isRecord(world) && (world as Record<symbol, unknown>)[NEED] === true)) {
    throw invalid(`defineStepPack("${pack}"): requires.world is written need<{ http: HttpClient }>(), a type and no value.`);
  }
  const types = value["parameterTypes"];
  if (types === undefined) {
    return [];
  }
  if (!Array.isArray(types) || types.some((type) => !isRecord(type) || type["kind"] !== "parameterType")) {
    throw invalid(`defineStepPack("${pack}"): requires.parameterTypes is a list of the types the steps use, built with defineParameterType(...).`);
  }
  return (types as ParameterType[]).map((type) => type.name);
}

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  (typeof value === "object" || typeof value === "function") && value !== null && typeof (value as { then?: unknown }).then === "function";

/** The slots, and the handles that reach them in the running scenario. */
function handlesOf(
  meta: PackMeta,
  refs: ReadonlyMap<string, SlotRef>
): { readonly writable: Readonly<Record<string, unknown>>; readonly readable: Readonly<Record<string, unknown>> } {
  const writable: [string, unknown][] = [];
  const readable: [string, unknown][] = [];
  for (const [name, slot] of refs) {
    const reach = (call: string) => {
      const label = `${meta.name}.state.${name}.${call}()`;
      const current = getRegistry().currentState?.();
      if (current === undefined) {
        throw stateUnavailable(`${label} was called outside a running step or hook. Call it from a step or hook of a node that has the step pack "${meta.name}" in use, or of a node below one.`);
      }
      if (current.factory !== undefined) {
        throw stateInFactory(label, current.factory);
      }
      if (current.state === undefined) {
        throw stateUnavailable(`${label} was called in a ${FEATURE_LEVEL_HOOKS} hook. State belongs to one scenario: use Before and After.`);
      }
      if (!packAttached(getRegistry().nodes.get(current.node), meta)) {
        throw stateUnavailable(
          `${label}: the running step belongs to "${current.node}", which has no step pack "${meta.name}" in use, on itself or on a node above it. ` +
            `The pack's slots are for the nodes the pack is attached to, and the nodes below them.`
        );
      }
      return current.state;
    };
    const get = () => reach("get").read(slot);
    const has = () => reach("has").has(slot);
    writable.push([name, Object.freeze({ get, set: (value: unknown) => reach("set").write(slot, value), has })]);
    // What anyone holding the pack gets: a slot only the pack's own steps write, so helpers and hooks cannot change it.
    readable.push([name, Object.freeze({ get, has })]);
  }
  return Object.freeze({ writable: Object.freeze(Object.fromEntries(writable)), readable: Object.freeze(Object.fromEntries(readable)) });
}

/**
 * A set of steps that arrives as a package or lives in your own suite. A node attaches it with `use: [pack]`.
 *
 * A pack from a package says what it needs: a world member by type, and parameter types by value. Attaching it to a node
 * that cannot provide them is a compile error that names everything missing.
 *
 * ```ts
 * export const httpStatusPack = defineStepPack(
 *   "http-status",
 *   { requires: { parameterTypes: [statusCode], world: need<{ http: HttpClient }>() } },
 *   ({ When, Then }) => {
 *     When("I get {string}", async (path, { http }) => { await http.get(path); });
 *   }
 * );
 * ```
 *
 * A pack of your own suite is typed by an anchor node: it needs what that node has, and attaches to the node and below it.
 * `defineStepPack(backOffice, "admin-extras", ({ When }) => { ... })`.
 *
 * A pack may keep **private state** (D-83), `state: { order: slot<Order>() }` in the options. Its own steps read and write
 * it through `state` in the `register` callback; other code can only read it, through the pack's handle,
 * `orderSteps.state.order.get()` (and `.has()`). It is never on the world, one store serves every attachment of the pack on a chain, and
 * every scenario starts with it empty.
 */
export function defineStepPack<const N extends string, const R extends Requires = {}, S extends StateDecl = {}>(
  name: N,
  options: { requires?: R; state?: S },
  register: (steps: PackSteps<PackWorldOf<R>, PackParamsOf<R>, PackStateOf<S>>) => void | undefined
): StepPack<N, PackNeedOf<R>, PackParamsOf<R>, PackStateOf<S>>;
export function defineStepPack<const N extends string, A extends AnyNode>(
  anchor: A,
  name: N,
  register: (steps: PackSteps<StepWorld<A["~spec"]>, ParamMap<A["~spec"]>, {}, keyof A["~spec"]["tables"] & string, keyof A["~spec"]["docs"] & string>) => void | undefined
): StepPack<N, AnchorNeed<A["~spec"]>, ParamMap<A["~spec"]>>;
/** An anchored pack with private state of its own. */
export function defineStepPack<const N extends string, A extends AnyNode, S extends StateDecl>(
  anchor: A,
  name: N,
  options: { state: S },
  register: (steps: PackSteps<StepWorld<A["~spec"]>, ParamMap<A["~spec"]>, PackStateOf<S>, keyof A["~spec"]["tables"] & string, keyof A["~spec"]["docs"] & string>) => void | undefined
): StepPack<N, AnchorNeed<A["~spec"]>, ParamMap<A["~spec"]>, PackStateOf<S>>;
export function defineStepPack(...args: unknown[]): unknown {
  const anchor = nodeMetaOf(args[0]);
  const anchored = anchor !== undefined;
  const name = anchored ? args[1] : args[0];
  const rest = args.slice(anchored ? 2 : 1);
  const register = rest[rest.length - 1];
  const options = rest.length > 1 ? rest[0] : undefined;
  if (typeof name !== "string" || name.trim() === "" || name.trim() !== name) {
    throw invalid(
      "defineStepPack needs the pack's name first, or the node that anchors it and then the name: " +
        'defineStepPack("http-status", { requires: { ... } }, register), or defineStepPack(backOffice, "admin-extras", register).'
    );
  }
  if (typeof register !== "function") {
    throw invalid(`defineStepPack("${name}") needs a function as its last argument, ({ Given, When, Then }) => { ... }, which registers the pack's steps.`);
  }
  if (options !== undefined && !isRecord(options)) {
    throw invalid(`defineStepPack("${name}"): the options are an object, { requires: { ... }, state: { ... } }.`);
  }
  const allowed = anchored ? ["state"] : ["requires", "state"];
  for (const key of Object.keys(options ?? {})) {
    if (!allowed.includes(key)) {
      throw invalid(
        `defineStepPack("${name}"): unknown option "${key}".${didYouMean(key, allowed)} The options are ${allowed.join(" and ")}` +
          `${anchored ? ". An anchored pack needs what its anchor node provides, so it has no requires" : ""}.`
      );
    }
  }
  const parameterTypes = anchored ? [] : readRequires(name, options?.["requires"]);
  const state = readPackState(name, options?.["state"]);

  const steps: PackStep[] = [];
  let open = true;
  const refs = new Map<string, SlotRef>();
  const meta: PackMeta = Object.freeze({ name, anchor, parameterTypes: Object.freeze(parameterTypes), state, steps });
  registerPackSlotRefs(meta, refs);
  for (const [slot, declared] of Object.entries(state)) {
    refs.set(
      slot,
      Object.freeze({ name: slot, key: Symbol(`${name}.${slot}`), kind: declared.kind, phrase: declared.phrase, owner: undefined, pack: meta })
    );
  }
  const handles = handlesOf(meta, refs);

  const stepFunction = (keyword: StepKeyword) =>
    function registerStep(expression: unknown, optionsOrHandler: unknown, maybeHandler?: unknown): void {
      const hasOptions = typeof optionsOrHandler !== "function";
      const stepOptions = hasOptions ? optionsOrHandler : {};
      const handler = hasOptions ? maybeHandler : optionsOrHandler;
      if (!open) {
        throw invalid(`${keyword}(${expression instanceof RegExp ? String(expression) : `"${String(expression)}"`}) was called on the step pack "${name}" after its register function returned. Register every step while the pack is defined.`);
      }
      if (!isStepExpression(expression)) {
        throw invalid(`${keyword}(...) in the step pack "${name}" needs the step text as its first argument: a string, or a RegExp.`);
      }
      const named = `${stepCall(keyword, expression)} in the step pack "${name}"`;
      if (expression instanceof RegExp) {
        checkRegExpStep(named, expression);
      }
      if (hasOptions && !isRecord(stepOptions)) {
        throw invalid(`${named}: options go between the text and the handler, as an object.`);
      }
      if (hasOptions && isRecord(stepOptions) && "tags" in stepOptions) {
        throw stepTagsRefused(named);
      }
      if (hasOptions && isRecord(stepOptions)) {
        checkStepOptions(named, stepOptions);
        checkStepData(named, stepOptions, undefined);
      }
      if (typeof handler !== "function") {
        throw invalid(`${named} needs a handler function as its last argument.`);
      }
      steps.push(
        Object.freeze({
          keyword,
          expression,
          options: stepOptions as PackStep["options"],
          handler: handler as PackStep["handler"],
          source: readStepSourceInEffect() ?? captureCallSite({ registeredBy: "library" }),
        })
      );
    };
  const registrars: Record<string, unknown> = { state: handles.writable };
  for (const keyword of KEYWORDS) {
    registrars[keyword] = stepFunction(keyword);
  }
  let returned: unknown;
  try {
    returned = (register as (steps: unknown) => unknown)(Object.freeze(registrars));
  } finally {
    open = false;
  }
  if (isThenable(returned)) {
    // Whatever the function does after its first await would be refused (the pack is closed) inside a promise nobody
    // reads. Say so here, where the pack is defined, and keep that rejection from surfacing on its own.
    returned.then(undefined, () => undefined);
    throw invalid(
      `defineStepPack("${name}"): the register function returned a promise. It must be synchronous: register every step before it returns, and do any asynchronous work inside the steps.`
    );
  }
  Object.freeze(steps);

  const pack: Record<string | symbol, unknown> = { kind: "stepPack", name, state: handles.readable };
  Object.defineProperty(pack, PACK, { value: meta, enumerable: false });
  return Object.freeze(pack);
}

/**
 * Reads a node's `use`: a list of packs. A pack listed twice, or already used above, is one pack. Two different packs of
 * one name on a chain, and a pack that needs what the node lacks, are errors here as well as in the types, because a
 * declaration written in JavaScript, or cast, has only this check.
 */
export function readPacks(
  value: unknown,
  parent: NodeMeta | undefined,
  path: string,
  inherited: ReadonlySet<string>,
  own: readonly string[]
): readonly PackMeta[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw invalid(`use on "${path}" must be a list of step packs, use: [orderSteps]. Build each with defineStepPack(...).`);
  }
  const named = new Map<string, PackMeta>();
  for (let node = parent; node !== undefined; node = node.parent) {
    for (const pack of node.own.packs) {
      if (!named.has(pack.name)) {
        named.set(pack.name, pack);
      }
    }
  }
  const listed: PackMeta[] = [];
  for (const entry of value) {
    const pack = readPack(entry);
    if (pack === undefined) {
      throw invalid(`use on "${path}" holds something that is not a step pack: build each entry with defineStepPack(...).`);
    }
    if (listed.includes(pack)) {
      continue;
    }
    const same = named.get(pack.name);
    if (same !== undefined && same !== pack) {
      throw packNameTaken(path, pack.name, listed.includes(same) ? "in this node's use" : "in use on a node above");
    }
    named.set(pack.name, pack);
    // A pack used above met its needs there, and this node has everything that one has.
    if (same === undefined) {
      const missing = pack.parameterTypes.filter((type) => !inherited.has(type) && !own.includes(type));
      if (missing.length > 0) {
        throw packNeedsNotMet(path, pack.name, `needs the parameter ${missing.length === 1 ? "type" : "types"} ${missing.map((type) => `{${type}}`).join(", ")}, which this node does not provide`);
      }
      if (pack.anchor !== undefined) {
        const anchorPath = pack.anchor.path;
        let below = false;
        for (let node = parent; node !== undefined && !below; node = node.parent) {
          below = node.path === anchorPath;
        }
        if (!below) {
          throw packNeedsNotMet(path, pack.name, `is typed by "${anchorPath}", and this node is not below it: an anchored pack attaches to its anchor's descendants`);
        }
      }
    }
    listed.push(pack);
  }
  return Object.freeze(listed);
}
