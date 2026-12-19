// The values of the world's `unique` member (U1): integers and ids that no other worker of the run makes.
import os from "node:os";

import type { RunIdentity } from "@autometa/env";

import { SuiteTreeError } from "./errors";

/**
 * How many workers the integers are split between. A run's integers are one circle of 2^31 - 1 values; each worker has
 * the stretch that starts at its number times {@link INTS_PER_WORKER}, and the run's random offset turns the circle, so two
 * runs do not start at the same place. A worker number beyond the last stretch has none (ids have no such limit).
 */
export const INT_SLOTS = 4096;

/** The integers of a run: 1 to 2^31 - 1. */
export const INT_SPACE = 2 ** 31 - 1;

/** How many integers one worker can make before its stretch is used up. */
export const INTS_PER_WORKER = Math.floor(INT_SPACE / INT_SLOTS);

/** Where a run's circle starts: its id read as a base 36 number, modulo the size of the circle (a prime, so no id is special). */
function offsetOf(runId: string): number {
  let offset = 0n;
  const space = BigInt(INT_SPACE);
  for (const character of runId) {
    offset = (offset * 36n + BigInt(Number.parseInt(character, 36))) % space;
  }
  return Number(offset);
}

/**
 * The `index`th integer of a worker of a run, counting from 0.
 *
 * @throws SuiteTreeError AM2536 when the worker has no stretch of the circle (its number is beyond the last) or has used it up.
 */
export function intFor(identity: RunIdentity, index: number): number {
  if (identity.worker >= INT_SLOTS) {
    throw new SuiteTreeError(
      "AM2536",
      `unique.int() has no range for worker ${identity.worker}: a run's integers are split between ${INT_SLOTS} workers, numbered from 0. ` +
        "Use unique.id(), which has no such limit, for what does not need to be a number."
    );
  }
  if (index >= INTS_PER_WORKER) {
    throw new SuiteTreeError(
      "AM2536",
      `Worker ${identity.worker} has used all ${INTS_PER_WORKER} integers of its range: unique.int() was called more than that in one run, in one worker. ` +
        "Use unique.id(), which does not run out, or call unique.int() less."
    );
  }
  return ((offsetOf(identity.id) + identity.worker * INTS_PER_WORKER + index) % INT_SPACE) + 1;
}

/** The `index`th id of a worker of a run, counting from 0: `<run>-<worker>-<n>`, the last two in base 36. */
export function idFor(identity: RunIdentity, index: number): string {
  return `${identity.id}-${identity.worker.toString(36)}-${index.toString(36)}`;
}

/** How far a worker has counted. */
interface Counter {
  ints: number;
  ids: number;
}

/**
 * Where the counts are kept: on Node's `os` module, which every copy of this package in a process shares, in a symbol key.
 * It is not `globalThis`: Jest gives each test file its own, so a worker that ran two files would count from 0 again in the
 * second and make the values the first made. A core module is the one thing a Jest worker's files share.
 */
const COUNTERS = Symbol.for("@autometa/suite-tree/unique-counters");

const countersOf = (): Map<string, Counter> => {
  const holder = os as unknown as Record<symbol, Map<string, Counter> | undefined>;
  return (holder[COUNTERS] ??= new Map());
};

/** What a process makes: the next integer and the next id of its worker in its run. */
export interface UniqueValues {
  nextInt(): number;
  nextId(): string;
}

/**
 * The values this process makes for `identity`. Counting goes on from where the process left off, however many times it
 * asks and from whichever copy of the package. `start` is where a count begins when this is the first time the process
 * asks about the identity.
 */
export function uniqueValuesOf(identity: RunIdentity, start: { readonly ints?: number; readonly ids?: number } = {}): UniqueValues {
  const key = `${identity.id}/${identity.worker}`;
  const counters = countersOf();
  let counter = counters.get(key);
  if (counter === undefined) {
    counter = { ints: start.ints ?? 0, ids: start.ids ?? 0 };
    counters.set(key, counter);
  }
  const mine = counter;
  return {
    nextInt: () => {
      // The count moves on only for a value that was made, so a refusal repeats.
      const value = intFor(identity, mine.ints);
      mine.ints += 1;
      return value;
    },
    nextId: () => {
      const value = idFor(identity, mine.ids);
      mine.ids += 1;
      return value;
    },
  };
}
