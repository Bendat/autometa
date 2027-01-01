/**
 * The memory a load's series takes (design performance-mode PF57, D-220): a window's histograms are dropped once its
 * p95s are read, so what is held does not grow with the load. A file of its own: it forces garbage collection to
 * read the heap, and runs in a process of its own.
 */
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { describe, expect, it } from "vitest";

import { LatencyHistogram } from "./histogram";
import { SeriesBuilder } from "./series";

setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc") as () => void;

/** The heap in use with no garbage in it. */
const heap = (): number => {
  collect();
  return process.memoryUsage().heapUsed;
};

describe("the memory of a load's series", () => {
  it("stays under 10 MB of heap for a load with only limits.duration, on 600 windows of 65 targets", { timeout: 120_000 }, () => {
    // 40 scenarios and 25 operations, each with 100 times from 20 ms to 2 s in every window.
    const keys = [
      ...Array.from({ length: 40 }, (_, at) => `scenario:features/cafe.feature#Scenario ${at}`),
      ...Array.from({ length: 25 }, (_, at) => `operation:operation${at}`),
    ];
    const latency = Object.fromEntries(
      keys.map((key, at) => {
        const histogram = new LatencyHistogram();
        for (let n = 0; n < 100; n += 1) histogram.record(20 * 100 ** (((n * 37 + at) % 100) / 100));
        return [key, histogram.toJSON()];
      })
    );
    const groups = ["feed", "search", "checkout"];
    const counts = { arrivals: 200, completed: 199, errors: 0, dropped: 0, activeUsers: 20 };
    const each = Object.fromEntries(groups.map((group) => [group, counts]));

    const before = heap();
    const builder = new SeriesBuilder(groups, { limitMs: 600_000 });
    let peak = 0;
    for (let second = 0; second < 600; second += 1) {
      builder.add([{ second, groups: each, latency }]);
      // What is held is as much just after any second as at any other, so a sample now and then finds the peak.
      if (second % 25 === 24) peak = Math.max(peak, heap() - before);
    }
    peak = Math.max(peak, heap() - before);

    expect(builder.figures().points).toHaveLength(600);
    expect(peak).toBeLessThan(10 * 1024 * 1024);
  });
});
