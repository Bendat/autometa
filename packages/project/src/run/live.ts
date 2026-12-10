import { createScopeIndex, type HookInput, type NodeId, type ScopeIndex, type StepId, type StepInput } from "../pure/core";
import type { RunHook, RunStep } from "./types";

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

/** What a load of the project's files registered, as the model's inputs and the live handlers. */
export interface LiveDefinitions {
  readonly root: string;
  readonly index: ScopeIndex;
  /** Every distinct step, in registration order, ready for `resolveProject`. */
  readonly steps: readonly StepInput[];
  readonly hooks: readonly HookInput[];
  /** The live step definitions, in the same order as `steps`. */
  readonly definitions: readonly RunStep[];
  /** The derived id of a definition. */
  readonly idOf: ReadonlyMap<RunStep, StepId>;
  /** The node a step id belongs to. */
  readonly nodeOf: ReadonlyMap<StepId, NodeId>;
  /** The live hooks, in the same order as `hooks`. */
  readonly hookDefinitions: readonly RunHook[];
  /** The derived id of a hook. */
  readonly hookIdOf: ReadonlyMap<RunHook, string>;
}

/** What a load that imported the files and found no suite tree registered: no steps and no hooks. */
export const emptyDefinitions = (root: string, index: ScopeIndex): LiveDefinitions => ({
  root,
  index,
  steps: [],
  hooks: [],
  definitions: [],
  idOf: new Map(),
  nodeOf: new Map(),
  hookDefinitions: [],
  hookIdOf: new Map(),
});

/** The scope index the loader and the runtime build from a resolved config's data. */
export const scopeIndexFor = (root: string, configData: unknown): ScopeIndex => {
  const data = (typeof configData === "object" && configData !== null ? configData : {}) as {
    roots?: { features?: readonly string[] };
    modules?: Parameters<typeof createScopeIndex>[0]["modules"];
  };
  return createScopeIndex({
    root,
    roots: { features: data.roots?.features ?? [] },
    ...(data.modules ? { modules: data.modules } : {}),
  });
};
