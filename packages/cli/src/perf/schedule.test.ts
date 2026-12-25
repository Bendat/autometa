import { describe, expect, it } from "vitest";

import { arrivalOffsets, rateAt, totalArrivals, vusAt } from "./schedule";

describe("an open model's arrivals", () => {
  it("at a constant rate, arrive evenly from the start", () => {
    const offsets = [...arrivalOffsets([{ durationMs: 1000, from: 4, to: 4 }])];
    expect(offsets).toEqual([0, 250, 500, 750]);
  });

  it("on a ramp, crowd towards the end as the rate rises", () => {
    // From 0 to 10 per second over 2 s: 10 arrivals, the k-th at sqrt(2k/5) seconds.
    const offsets = [...arrivalOffsets([{ durationMs: 2000, from: 0, to: 10 }])];
    expect(offsets).toHaveLength(10);
    offsets.forEach((offset, k) => expect(offset).toBeCloseTo(Math.sqrt((2 * k) / 5) * 1000, 6));
    const gaps = offsets.slice(1).map((offset, k) => offset - (offsets[k] as number));
    expect(gaps.every((gap, k) => k === 0 || gap <= (gaps[k - 1] as number) + 1e-9)).toBe(true);
  });

  it("carry on across stages, each stage starting where the last ended", () => {
    const stages = [
      { durationMs: 1000, from: 2, to: 2 },
      { durationMs: 1000, from: 4, to: 4 },
    ];
    expect([...arrivalOffsets(stages)]).toEqual([0, 500, 1000, 1250, 1500, 1750]);
    expect(totalArrivals(stages)).toBe(6);
  });

  it("stop at a stage of rate 0, and resume when the rate comes back", () => {
    const stages = [
      { durationMs: 1000, from: 2, to: 2 },
      { durationMs: 1000, from: 0, to: 0 },
      { durationMs: 1000, from: 1, to: 1 },
    ];
    expect([...arrivalOffsets(stages)]).toEqual([0, 500, 2000]);
  });

  it("read the rate at any moment, linear within a stage", () => {
    const stages = [{ durationMs: 1000, from: 0, to: 10 }, { durationMs: 1000, from: 10, to: 10 }];
    expect(rateAt(stages, 0)).toBe(0);
    expect(rateAt(stages, 500)).toBe(5);
    expect(rateAt(stages, 1500)).toBe(10);
    expect(rateAt(stages, 5000)).toBe(0);
  });
});

describe("a closed model's virtual users", () => {
  it("ramp up and down by stage, rounded to whole users", () => {
    const stages = [
      { durationMs: 1000, from: 0, to: 10 },
      { durationMs: 1000, from: 10, to: 10 },
      { durationMs: 1000, from: 10, to: 0 },
    ];
    expect(vusAt(stages, 0)).toBe(0);
    expect(vusAt(stages, 450)).toBe(5);
    expect(vusAt(stages, 1500)).toBe(10);
    expect(vusAt(stages, 2900)).toBe(1);
    expect(vusAt(stages, 3000)).toBe(0);
  });
});
