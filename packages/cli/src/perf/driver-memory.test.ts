/**
 * The memory an open model takes: an iteration that has ended is let go of, so what is held does not grow with the
 * arrivals. A file of its own: it forces garbage collection to read the heap, and runs in a process of its own.
 */
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { describe, expect, it } from "vitest";

import { runOpen } from "./driver";

setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc") as () => void;

/** The heap in use with no garbage in it. */
const heap = (): number => {
  collect();
  return process.memoryUsage().heapUsed;
};

describe("the memory of an open model", () => {
  it("does not grow with the arrivals", { timeout: 120_000 }, async () => {
    let now = 0;
    const clock = {
      now: () => now,
      sleep: (ms: number) => {
        now += ms;
        return Promise.resolve();
      },
    };
    let picked = 0;
    let early = 0;
    let late = 0;
    const summary = await runOpen({
      clock,
      stages: [{ durationMs: 200_000, from: 1000, to: 1000 }],
      maxVus: 4,
      pick: () => {
        picked += 1;
        if (picked === 2000) early = heap();
        if (picked === 199_000) late = heap();
        return "Order a drink";
      },
      iterate: () => undefined,
      onIteration: () => undefined,
    });
    expect(summary.arrived).toBeGreaterThanOrEqual(199_000);
    expect(late - early).toBeLessThan(8 * 1024 * 1024);
  });
});
