import { describe, expect, it } from "vitest";

import { SuiteTreeError } from "../errors";
import { INTS_PER_WORKER, INT_SLOTS, INT_SPACE, idFor, intFor, uniqueValuesOf } from "../unique-values";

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
  it("are <run>-<worker>-<n> in base 36, short, and safe in a URL and a database key", () => {
    expect(idFor({ id: RUN, worker: 0 }, 0)).toBe(`${RUN}-0-0`);
    expect(idFor({ id: RUN, worker: 35 }, 36)).toBe(`${RUN}-z-10`);
    expect(idFor({ id: RUN, worker: 36 }, 1295)).toBe(`${RUN}-10-zz`);
    expect(idFor({ id: RUN, worker: 3 }, 1000)).toMatch(/^[0-9a-z-]+$/u);
    expect(idFor({ id: RUN, worker: 3 }, 1000).length).toBeLessThan(24);
  });

  it("are not limited by the worker's number", () => {
    expect(idFor({ id: RUN, worker: 100000 }, 5)).toBe(`${RUN}-255s-5`);
  });
});

describe("the values of one process", () => {
  it("count on, an integer and an id each from its own count", () => {
    const values = uniqueValuesOf({ id: "run00000001", worker: 1 });
    expect(values.nextId()).toBe("run00000001-1-0");
    expect(values.nextId()).toBe("run00000001-1-1");
    const first = values.nextInt();
    expect(values.nextInt()).toBe(first + 1 > INT_SPACE ? 1 : first + 1);
  });

  it("keep counting when the same process asks again, as another copy of the package or another test file would", () => {
    const one = uniqueValuesOf({ id: "run00000002", worker: 4 });
    const a = one.nextId();
    const two = uniqueValuesOf({ id: "run00000002", worker: 4 });
    const b = two.nextId();
    expect(a).toBe("run00000002-4-0");
    expect(b).toBe("run00000002-4-1");
  });

  it("do not collide: 10 000 values from four workers of one run, as integers and as ids", () => {
    const run = "run00000003";
    const workers = [0, 1, 2, 3].map((worker) => uniqueValuesOf({ id: run, worker }));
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
    const values = uniqueValuesOf({ id: "run00000004", worker: 5 }, { ints: INTS_PER_WORKER });
    expect(failure(() => values.nextInt()).code).toBe("AM2536");
    expect(values.nextId()).toBe("run00000004-5-0");
  });
});
