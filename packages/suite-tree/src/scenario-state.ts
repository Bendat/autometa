import { relative } from "node:path";

import { stateUnset } from "./errors";
import { getRegistry, type NodeMeta, type PackMeta, type ScenarioState, type SlotRef, type StepRegistration, type HookRegistration } from "./registry";
import { stepText } from "./step-expression";

/**
 * The state of scenarios (E2): one store per scenario, found by the runner's own world of that scenario. A scenario's
 * world is made for it and dropped with it, so a slot is empty at the start of each scenario and nothing carries over.
 */
const stores = new WeakMap<object, ScenarioState>();

/** True when `running` (a node's path) is `node` or a node below it. The root has every node below it. */
export const atOrBelow = (running: string, node: NodeMeta): boolean =>
  node.kind === "root" || running === node.path || running.startsWith(`${node.path}/`);

/** True when `running` is the node that owns a slot, or a node below it: the only nodes that see the slot. */
export const seesSlot = atOrBelow;

/** True when `node` or an ancestor lists `pack` in its `use`: a step or hook there can use the pack's slots (D-83). */
export const packAttached = (node: NodeMeta | undefined, pack: PackMeta): boolean => {
  for (let at = node; at !== undefined; at = at.parent) {
    if (at.own.packs.includes(pack)) {
      return true;
    }
  }
  return false;
};

/** The slots a node sees, by name: its ancestors', then its own (a redeclaration is the same slot). */
export const slotsSeenBy = (chain: readonly NodeMeta[]): Map<string, SlotRef & { readonly owner: NodeMeta }> => {
  const seen = new Map<string, SlotRef & { readonly owner: NodeMeta }>();
  for (const node of chain) {
    for (const [name, declared] of Object.entries(node.own.state)) {
      const key = seen.get(name)?.key ?? `${node.path}\u0000${name}`;
      seen.set(name, { name, key, kind: declared.kind, phrase: declared.phrase, owner: node });
    }
  }
  return seen;
};

/** True when `source` (a handler's text) assigns the slot: `x.name = ...` or `x.name.set(...)`. A hint, not a proof. */
const assignsSlot = (source: string, name: string): boolean => {
  const needle = `.${name}`;
  for (let at = source.indexOf(needle); at !== -1; at = source.indexOf(needle, at + 1)) {
    let next = at + needle.length;
    const following = source[next];
    if (following !== undefined && (following === "$" || following === "_" || /[0-9A-Za-z]/.test(following))) {
      continue;
    }
    while (source[next] === " " || source[next] === "\t" || source[next] === "\n" || source[next] === "\r") {
      next += 1;
    }
    if (source[next] === "=" && source[next + 1] !== "=" && source[next + 1] !== ">") {
      return true;
    }
    if (source.startsWith(".set(", next)) {
      return true;
    }
  }
  return false;
};

const posix = (path: string): string => path.split("\\").join("/");

const where = (source: StepRegistration["source"]): string => {
  if (source?.file === undefined) {
    return "";
  }
  const shown = posix(relative(process.cwd(), source.file));
  const file = shown.startsWith("..") ? posix(source.file) : shown;
  return ` (${file}${source.line !== undefined ? `:${source.line}` : ""})`;
};

/** A sentence naming the steps and hooks that assign the slot, found by reading their handlers, or "" when none was found. */
const settersOf = (slot: SlotRef): string => {
  const registry = getRegistry();
  const found: string[] = [];
  for (const registration of registry.registrations as readonly (StepRegistration | HookRegistration)[]) {
    if (registration.owner !== registry.nodes.get(registration.node)) {
      continue;
    }
    // A node's slot is seen below its node; a pack's, by the pack's own steps and wherever the pack is attached.
    if (slot.owner !== undefined ? !seesSlot(registration.node, slot.owner) : (registration.kind === "step" ? registration.pack : undefined) !== slot.pack && !packAttached(registration.owner, slot.pack as PackMeta)) {
      continue;
    }
    if (!assignsSlot(registration.handler.toString(), slot.name)) {
      continue;
    }
    const what = registration.kind === "step" ? stepText(registration.expression) : `the ${registration.hook} hook of "${registration.node}"`;
    found.push(`${what}${where(registration.source)}`);
  }
  if (found.length === 0) {
    return "";
  }
  const shown = found.slice(0, 3).join("; ");
  return ` Assigned by: ${shown}${found.length > 3 ? `; and ${found.length - 3} more` : ""}.`;
};

/** The state of the scenario that owns `raw`, the runner's world. */
export const scenarioStateOf = (raw: object): ScenarioState => {
  let state = stores.get(raw);
  if (state === undefined) {
    const values = new Map<string | symbol, unknown>();
    state = {
      read: (slot) => {
        if (!values.has(slot.key)) {
          throw stateUnset(slot.name, slot.owner?.path ?? slot.pack?.name ?? "", slot.phrase, settersOf(slot), slot.owner === undefined ? "step pack" : "node");
        }
        return values.get(slot.key);
      },
      write: (slot, value) => {
        values.set(slot.key, value);
      },
      has: (slot) => values.has(slot.key),
    };
    stores.set(raw, state);
  }
  return state;
};
