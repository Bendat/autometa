// The values of the world's `unique` member (U1): integers and ids that no other worker of the run makes.
import { randomInt } from "node:crypto";

import type { RunIdentity } from "@autometa/env";
import { sharedState } from "@autometa/errors";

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

/** The `index`th id of a worker of a run, counting from 0: `<run>-<worker>-<proc>-<n>`. The worker is
 * in decimal, as `run.worker` is, so `${run.id}-${run.worker}-` is the prefix of that worker's ids; the count is in base 36. */
export function idFor(identity: RunIdentity, proc: string, index: number): string {
  return `${identity.id}-${identity.worker}-${proc}-${index.toString(36)}`;
}

/** How far a worker has counted. */
interface Counter {
  /** Where in the worker's stretch its integers began, and how many it has made since. */
  readonly intStart: number;
  ints: number;
  ids: number;
}

/** What a process keeps for its whole life: its nonce, and the counts of every identity it has made values for. */
interface ProcessValues {
  nonce: string | undefined;
  readonly counters: Map<string, Counter>;
}

/**
 * Where the process's counts are kept: a shared state of process lifetime, held on the process-wide anchor
 * (`sharedState`'s `lifetime: "process"`) rather than on `globalThis`. Jest gives each test file its own `globalThis`, so a
 * worker that ran two files would count from 0 again in the second and make the values the first made; the anchor is what a
 * Jest worker's files share, and a new process starts without it, which is what makes it a new process. It has a version
 * and AM1021 like every shared state, so two copies of this package that disagree about its shape say so.
 */
const processValuesState = sharedState<ProcessValues>("@autometa/suite-tree/unique-values", 1, "@autometa/suite-tree", { lifetime: "process" });

const processValues = (): ProcessValues => processValuesState.getOrCreate(() => ({ nonce: undefined, counters: new Map() }));

/**
 * Characters of a process's nonce. 36^9 is about 10^14, under `randomInt`'s 2^48 ceiling: a worker number recycled 1,000
 * times in one run gives two of its lives the same nonce about once in 200 million runs. Five characters (60 million)
 * collided in CI at 200 recycles.
 */
const NONCE_LENGTH = 9;

/**
 * The process's nonce: nine base 36 characters chosen at random, once for the life of the process, and part of every id it
 * makes. A worker the host starts again under the number it had (Jest does, to recycle a worker) counts from 0 again, and
 * the nonce is what keeps the ids of its two lives apart.
 */
export function processNonce(): string {
  const state = processValues();
  state.nonce ??= randomInt(36 ** NONCE_LENGTH).toString(36).padStart(NONCE_LENGTH, "0");
  return state.nonce;
}

/** Forgets everything this process has counted and its nonce, as a new process would have: for tests of what a recycle does. */
export function resetUniqueValues(): void {
  processValuesState.clear();
}

/** What a process makes: the next integer and the next id of its worker in its run. */
export interface UniqueValues {
  nextInt(): number;
  nextId(): string;
}

export interface UniqueValuesOptions {
  /**
   * Whether this process knows nobody counted under this worker number before it in the run (see `ownsWorkerNumber`).
   * When it does, its integers begin at the start of the worker's stretch. When it cannot know, they begin at a random place
   * of the stretch and go round it, so a worker that is started again under its old number most likely makes other ones.
   */
  readonly fresh?: boolean;
  /** Where in the stretch the integers begin when this is the first time the process asks: for tests. */
  readonly start?: number;
  /** How many integers the process has made already: for tests. */
  readonly made?: number;
}

/**
 * The values this process makes for `identity`. Counting goes on from where the process left off, however many times it
 * asks and from whichever copy of the package. `options` say where a count begins when this is the first time the process
 * asks about the identity.
 */
export function uniqueValuesOf(identity: RunIdentity, options: UniqueValuesOptions = {}): UniqueValues {
  const { counters } = processValues();
  const key = `${identity.id}/${identity.worker}`;
  let counter = counters.get(key);
  if (counter === undefined) {
    const intStart = options.start ?? (options.fresh === true ? 0 : randomInt(INTS_PER_WORKER));
    counter = { intStart, ints: options.made ?? 0, ids: 0 };
    counters.set(key, counter);
  }
  const mine = counter;
  return {
    nextInt: () => {
      // The count moves on only for a value that was made, so a refusal repeats. The stretch is a circle: a count that began
      // part of the way round goes on to its start before the worker is out of integers.
      const value = intFor(identity, mine.ints >= INTS_PER_WORKER ? mine.ints : (mine.intStart + mine.ints) % INTS_PER_WORKER);
      mine.ints += 1;
      return value;
    },
    nextId: () => {
      const value = idFor(identity, processNonce(), mine.ids);
      mine.ids += 1;
      return value;
    },
  };
}
