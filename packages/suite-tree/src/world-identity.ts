// The world's `run` and `unique` members (U1): the run's identity, and the values only this scenario makes.
import { ownsWorkerNumber, runIdentity, type RunIdentity } from "@autometa/env";

import { invalid } from "./errors";
import { uniqueValuesOf } from "./unique-values";
import type { RunInfo, Unique } from "./types";

/**
 * `run`: the run's id and the process's worker number, read when asked (an identity that is set later, such as a worker's, is
 * what a scenario sees). Frozen, with no setter: the run's identity is not the suite's to change.
 */
export const buildRunInfo = (identity: () => RunIdentity = runIdentity): RunInfo =>
  Object.freeze({
    get id(): string {
      return identity().id;
    },
    get worker(): number {
      return identity().worker;
    },
  });

/**
 * What one scope instance (a scenario, a rule, a feature, a worker) has been given by name: the same name is the same
 * value for as long as that instance lives.
 */
export interface NamedValues {
  readonly ints: Map<string, number>;
  readonly ids: Map<string, string>;
}

export const newNamedValues = (): NamedValues => ({ ints: new Map(), ids: new Map() });

/** A name is a text with something in it. `undefined` is no name: each call makes a new value. */
function nameOf(call: "int" | "id", name: unknown): string | undefined {
  if (name === undefined) {
    return undefined;
  }
  if (typeof name !== "string" || name.trim().length === 0) {
    throw invalid(
      `unique.${call}(name): a name is a text with something in it, such as unique.${call}("order"), and ${JSON.stringify(name) ?? String(name)} is not. ` +
        `Leave it out for a new value each time.`
    );
  }
  return name;
}

/**
 * `unique` of one world: integers and ids that no other worker of the run makes (see `unique-values.ts`). Without a name a
 * call makes a new value; with one, the first call makes it and every later call on a world of the same scope instance
 * reads it, in steps, hooks and fixtures alike. Integers and ids of one name are two values. `named` is asked at each call,
 * so a world that outlives a scope instance (a feature that runs again) reads the names of the one that is running.
 */
export function buildUnique(named: () => NamedValues, identity: () => RunIdentity = runIdentity): Unique {
  const values = () => uniqueValuesOf(identity(), { fresh: ownsWorkerNumber() });
  const named_ = <T>(call: "int" | "id", name: unknown, kept: Map<string, T>, make: () => T): T => {
    const key = nameOf(call, name);
    if (key === undefined) {
      return make();
    }
    if (!kept.has(key)) {
      kept.set(key, make());
    }
    return kept.get(key) as T;
  };
  return Object.freeze({
    int: (name?: string): number => named_("int", name, named().ints, () => values().nextInt()),
    id: (name?: string): string => named_("id", name, named().ids, () => values().nextId()),
  });
}
