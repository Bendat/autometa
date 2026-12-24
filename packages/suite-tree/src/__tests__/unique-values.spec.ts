import { sharedState } from "@autometa/errors";
import { describe, expect, it } from "vitest";

import { SuiteTreeError } from "../errors";
import { INTS_PER_WORKER, INT_SLOTS, INT_SPACE, idFor, intFor, processNonce, resetUniqueValues, uniqueValuesOf } from "../unique-values";

/**
 * The values of `unique` (U1): integers below 2^31 and short ids, partitioned by worker so that no two workers of a run
 * make the same one.
 */

const RUN = "k3f9a1b7c2d0e";

const failure = (run: () => unknown): SuiteTreeError => {
  try {
    run();
  } catch (error) {
    return error as SuiteTreeError;
  }
  throw new Error("expected a failure");
};

describe("the integers", () => {
  it("are whole numbers from 1 to 2^31 - 1", () => {
    for (const worker of [0, 1, 7, INT_SLOTS - 1]) {
      for (const index of [0, 1, 2, INTS_PER_WORKER - 1]) {
        const value = intFor({ id: RUN, worker }, index);
        expect(Number.isInteger(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(1);
        expect(value).toBeLessThan(2 ** 31);
      }
    }
    expect(INT_SPACE).toBe(2 ** 31 - 1);
  });

  it("are all different across the whole range of a run, whatever the offset", () => {
    // Every worker's range is a stretch of one circle; the offset only turns it. Checked at the joins, where it could overlap.
    for (const id of [RUN, "00000000", "zzzzzzzz", "a1b2c3d4e5f6g"]) {
      const edges = new Set<number>();
      let count = 0;
      for (let worker = 0; worker < INT_SLOTS; worker += 1) {
        for (const index of [0, 1, INTS_PER_WORKER - 2, INTS_PER_WORKER - 1]) {
          edges.add(intFor({ id, worker }, index));
          count += 1;
        }
      }
      expect(edges.size).toBe(count);
    }
  });

  it("start at a different place in each run", () => {
    const starts = new Set<number>();
    for (let run = 0; run < 50; run += 1) {
      starts.add(intFor({ id: `run${String(run).padStart(8, "0")}`, worker: 0 }, 0));
    }
    expect(starts.size).toBeGreaterThan(45);
  });

  it("refuse, with AM2536, a worker that has used its range, and say how to get on", () => {
    const error = failure(() => intFor({ id: RUN, worker: 2 }, INTS_PER_WORKER));
    expect(error.code).toBe("AM2536");
    expect(error.message).toMatch(/worker 2/iu);
    expect(error.message).toMatch(new RegExp(String(INTS_PER_WORKER)));
    expect(error.message).toMatch(/unique\.id/u);
  });

  it("refuse, with AM2536, a worker number beyond the ranges the run is split into", () => {
    const error = failure(() => intFor({ id: RUN, worker: INT_SLOTS }, 0));
    expect(error.code).toBe("AM2536");
    expect(error.message).toMatch(new RegExp(`${INT_SLOTS}`));
  });
});

describe("the ids", () => {
  it("are <run>-<worker>-<proc>-<n>: the worker in decimal as run.worker is, the count in base 36, short, and safe in a URL and a database key", () => {
    expect(idFor({ id: RUN, worker: 0 }, "k2x9a", 0)).toBe(`${RUN}-0-k2x9a-0`);
    expect(idFor({ id: RUN, worker: 35 }, "k2x9a", 36)).toBe(`${RUN}-35-k2x9a-10`);
    expect(idFor({ id: RUN, worker: 36 }, "k2x9a", 1295)).toBe(`${RUN}-36-k2x9a-zz`);
    expect(idFor({ id: RUN, worker: 3 }, "k2x9a", 1000)).toMatch(/^[0-9a-z-]+$/u);
    expect(idFor({ id: RUN, worker: 3 }, "k2x9a", 1000).length).toBeLessThan(32);
  });

  it("start with `${run.id}-${run.worker}-`, so that prefix finds one worker's ids and no other's: worker 1's does not match worker 10's", () => {
    const worker = (number: number): string => `${RUN}-${number}-`;
    const ids = (number: number): string[] => [0, 1, 35, 36, 5000].map((index) => idFor({ id: RUN, worker: number }, "k2x9a", index));
    for (const number of [1, 10, 11, 100]) {
      for (const id of ids(number)) {
        expect(id.startsWith(worker(number))).toBe(true);
      }
    }
    for (const id of ids(10)) {
      expect(id.startsWith(worker(1))).toBe(false);
      expect(id.startsWith(`${RUN}-1`)).toBe(true); // the hyphen is what keeps them apart
    }
    for (const id of ids(1)) {
      expect(id.startsWith(worker(10))).toBe(false);
    }
    // A worker's number is read the way `run.worker` is written, so no conversion lies between the two.
    expect(ids(10)[0]).toBe(`${RUN}-${String(10)}-k2x9a-0`);
  });

  it("are not limited by the worker's number", () => {
    expect(idFor({ id: RUN, worker: 100000 }, "k2x9a", 5)).toBe(`${RUN}-100000-k2x9a-5`);
  });

  it("carry a nonce of nine base 36 characters, chosen once for the process", () => {
    resetUniqueValues();
    const nonce = processNonce();
    expect(nonce).toMatch(/^[0-9a-z]{9}$/u);
    expect(processNonce()).toBe(nonce);
    expect(uniqueValuesOf({ id: "run00000010", worker: 1 }, { fresh: true }).nextId()).toBe(`run00000010-1-${nonce}-0`);
  });
});

describe("the values of one process", () => {
  it("count on, an integer and an id each from its own count", () => {
    resetUniqueValues();
    const values = uniqueValuesOf({ id: "run00000001", worker: 1 }, { fresh: true });
    const proc = processNonce();
    expect(values.nextId()).toBe(`run00000001-1-${proc}-0`);
    expect(values.nextId()).toBe(`run00000001-1-${proc}-1`);
    const first = values.nextInt();
    expect(values.nextInt()).toBe(first + 1 > INT_SPACE ? 1 : first + 1);
  });

  it("keep counting when the same process asks again, as another copy of the package or another test file would", () => {
    resetUniqueValues();
    const one = uniqueValuesOf({ id: "run00000002", worker: 4 }, { fresh: true });
    const a = one.nextId();
    const two = uniqueValuesOf({ id: "run00000002", worker: 4 }, { fresh: true });
    const b = two.nextId();
    const proc = processNonce();
    expect(a).toBe(`run00000002-4-${proc}-0`);
    expect(b).toBe(`run00000002-4-${proc}-1`);
  });

  it("do not collide: 10 000 values from four workers of one run, as integers and as ids", () => {
    const run = "run00000003";
    resetUniqueValues();
    const workers = [0, 1, 2, 3].map((worker) => uniqueValuesOf({ id: run, worker }, { fresh: true }));
    const ints = new Set<number>();
    const ids = new Set<string>();
    for (let round = 0; round < 2500; round += 1) {
      for (const worker of workers) {
        ints.add(worker.nextInt());
        ids.add(worker.nextId());
      }
    }
    expect(ints.size).toBe(10000);
    expect(ids.size).toBe(10000);
  });

  it("refuse an integer past the end of the worker's range with AM2536, and go on making ids", () => {
    // A process that has already made every integer of its range: the count starts there.
    resetUniqueValues();
    const values = uniqueValuesOf({ id: "run00000004", worker: 5 }, { fresh: true, made: INTS_PER_WORKER });
    expect(failure(() => values.nextInt()).code).toBe("AM2536");
    expect(values.nextId()).toBe(`run00000004-5-${processNonce()}-0`);
  });
});

describe("a worker number that is used again in the same run (a recycled worker)", () => {
  const identity = { id: "run00000005", worker: 2 };

  /** A process that counts from nothing, as a recycled worker does: new module state, the same run id and worker number. */
  const aNewProcess = (fresh: boolean) => {
    resetUniqueValues();
    return uniqueValuesOf(identity, { fresh });
  };

  it("makes ids that the process before it did not make, on any host", () => {
    const seen = new Set<string>();
    let made = 0;
    for (let process = 0; process < 200; process += 1) {
      const values = aNewProcess(false);
      for (let call = 0; call < 20; call += 1) {
        seen.add(values.nextId());
        made += 1;
      }
    }
    expect(seen.size).toBe(made);
  });

  it("starts its integers at a random place of the worker's stretch when it cannot know the number is new", () => {
    const starts = new Set<number>();
    for (let process = 0; process < 30; process += 1) {
      const first = aNewProcess(false).nextInt();
      expect(first).toBeGreaterThanOrEqual(1);
      expect(first).toBeLessThan(2 ** 31);
      starts.add(first);
    }
    expect(starts.size).toBeGreaterThan(25);
    // Every start is inside the worker's stretch.
    const stretch = new Set<number>();
    for (let index = 0; index < INTS_PER_WORKER; index += 1000) {
      stretch.add(intFor(identity, index));
    }
    const offsetFirst = intFor(identity, 0);
    for (const start of starts) {
      const distance = (((start - offsetFirst) % INT_SPACE) + INT_SPACE) % INT_SPACE;
      expect(distance).toBeLessThan(INTS_PER_WORKER);
    }
  });

  it("starts at the beginning of the stretch when the process knows the number is new (a forked standalone worker)", () => {
    expect(aNewProcess(true).nextInt()).toBe(intFor(identity, 0));
    expect(aNewProcess(true).nextInt()).toBe(intFor(identity, 0));
  });

  it("goes round the stretch and refuses only when every integer of it has been made", () => {
    resetUniqueValues();
    const values = uniqueValuesOf(identity, { fresh: false, start: INTS_PER_WORKER - 2 });
    expect(values.nextInt()).toBe(intFor(identity, INTS_PER_WORKER - 2));
    expect(values.nextInt()).toBe(intFor(identity, INTS_PER_WORKER - 1));
    expect(values.nextInt()).toBe(intFor(identity, 0));
    const spent = uniqueValuesOf({ id: "run00000006", worker: 3 }, { fresh: false, start: 7, made: INTS_PER_WORKER });
    expect(failure(() => spent.nextInt()).code).toBe("AM2536");
  });
});

describe("where the counts are kept", () => {
  const NAME = "@autometa/suite-tree/unique-values";
  const TABLE = Symbol.for("@autometa/seams");

  it("outlast a fresh globalThis, as a Jest worker's second test file has one: the count goes on and so does the nonce", () => {
    resetUniqueValues();
    const identity = { id: "run00000020", worker: 2 };
    const first = uniqueValuesOf(identity, { fresh: true });
    const nonce = processNonce();
    const a = first.nextId();
    const holder = globalThis as unknown as Record<symbol, unknown>;
    const table = holder[TABLE];
    holder[TABLE] = new Map();
    try {
      const second = uniqueValuesOf(identity, { fresh: true });
      expect(processNonce()).toBe(nonce);
      expect(second.nextId()).toBe(`${identity.id}-2-${nonce}-1`);
      expect(a).toBe(`${identity.id}-2-${nonce}-0`);
    } finally {
      holder[TABLE] = table;
    }
  });

  it("are a shared state of the process with a version: another version of it is refused with AM1021", () => {
    resetUniqueValues();
    uniqueValuesOf({ id: "run00000021", worker: 1 }, { fresh: true }).nextId();
    const other = sharedState<unknown>(NAME, 2, "@autometa/other", { lifetime: "process" });
    expect(() => other.read()).toThrow(/AM1021/u);
    // Another version that got there first is refused the same way by the values.
    resetUniqueValues();
    sharedState<unknown>(NAME, 2, "@autometa/suite-tree", { lifetime: "process" }).set({ nonce: "zzzzz", counters: new Map() });
    try {
      expect(() => processNonce()).toThrow(/AM1021/u);
      expect(() => uniqueValuesOf({ id: "run00000022", worker: 1 })).toThrow(/AM1021/u);
    } finally {
      sharedState<unknown>(NAME, 2, "@autometa/suite-tree", { lifetime: "process" }).clear();
    }
  });
});
