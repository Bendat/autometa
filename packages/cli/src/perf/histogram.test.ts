import { describe, expect, it } from "vitest";

import { LatencyHistogram, RELATIVE_ERROR } from "./histogram";

/** The exact percentile of a sorted list, by the nearest-rank rule the histogram follows. */
const nearestRank = (sorted: readonly number[], p: number): number =>
  sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] as number;

/** A deterministic spread of latencies: mostly 5 to 50 ms, a long tail to 3 s. */
const sample = (): number[] => {
  let state = 42;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  return Array.from({ length: 20_000 }, () => {
    const u = next();
    return u < 0.98 ? 5 + 45 * next() : 50 + 2950 * next() ** 3;
  });
};

describe("LatencyHistogram", () => {
  it("is empty until a value is recorded", () => {
    const histogram = new LatencyHistogram();
    expect(histogram.count).toBe(0);
    expect(histogram.percentile(95)).toBeUndefined();
    expect(histogram.summary()).toEqual({ count: 0 });
  });

  it("reads each percentile within its relative error", () => {
    const values = sample();
    const histogram = new LatencyHistogram();
    for (const value of values) histogram.record(value);
    const sorted = [...values].sort((a, b) => a - b);
    for (const p of [50, 90, 95, 99, 99.9]) {
      const exact = nearestRank(sorted, p);
      const read = histogram.percentile(p) as number;
      expect(Math.abs(read - exact) / exact).toBeLessThanOrEqual(RELATIVE_ERROR);
    }
    expect(histogram.count).toBe(values.length);
    expect(histogram.min).toBe(sorted[0]);
    expect(histogram.max).toBe(sorted[sorted.length - 1]);
    expect(histogram.mean).toBeCloseTo(values.reduce((a, b) => a + b, 0) / values.length, 6);
  });

  it("never reads a percentile above the largest value or below the smallest", () => {
    const histogram = new LatencyHistogram();
    histogram.record(12.34);
    expect(histogram.percentile(0)).toBe(12.34);
    expect(histogram.percentile(50)).toBe(12.34);
    expect(histogram.percentile(100)).toBe(12.34);
  });

  it("keeps zero and sub-microsecond values, counted in the lowest bucket", () => {
    const histogram = new LatencyHistogram();
    histogram.record(0);
    histogram.record(0.0001);
    histogram.record(1);
    expect(histogram.count).toBe(3);
    expect(histogram.min).toBe(0);
    expect(histogram.percentile(50)).toBeLessThanOrEqual(0.001 * (1 + RELATIVE_ERROR));
  });

  it("refuses a value that is not a finite number or is negative", () => {
    const histogram = new LatencyHistogram();
    expect(() => histogram.record(Number.NaN)).toThrow(RangeError);
    expect(() => histogram.record(-1)).toThrow(RangeError);
    expect(() => histogram.record(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(histogram.count).toBe(0);
  });

  it("merges to the same figures as recording everything in one", () => {
    const values = sample();
    const whole = new LatencyHistogram();
    const left = new LatencyHistogram();
    const right = new LatencyHistogram();
    values.forEach((value, index) => {
      whole.record(value);
      (index % 3 === 0 ? left : right).record(value);
    });
    left.merge(right);
    const { sum: mergedSum, ...merged } = left.toJSON();
    const { sum: wholeSum, ...recorded } = whole.toJSON();
    expect(merged).toEqual(recorded);
    // The sum is added in another order, so it may differ in the last bits.
    expect(mergedSum).toBeCloseTo(wholeSum, 6);
  });

  it("survives JSON, so a worker can send it to the main process", () => {
    const histogram = new LatencyHistogram();
    for (const value of sample().slice(0, 500)) histogram.record(value);
    const revived = LatencyHistogram.fromJSON(JSON.parse(JSON.stringify(histogram)));
    expect(revived.toJSON()).toEqual(histogram.toJSON());
    expect(revived.percentile(99)).toBe(histogram.percentile(99));
  });

  it("stays small: a few hundred buckets for a wide spread", () => {
    const histogram = new LatencyHistogram();
    for (const value of sample()) histogram.record(value);
    expect(Object.keys(histogram.toJSON().buckets).length).toBeLessThan(500);
  });

  it("summarises count, mean, min, max and the usual percentiles", () => {
    const histogram = new LatencyHistogram();
    for (const value of [10, 20, 30, 40]) histogram.record(value);
    const summary = histogram.summary();
    expect(summary).toMatchObject({ count: 4, min: 10, max: 40, mean: 25 });
    expect(Object.keys(summary)).toEqual(["count", "min", "max", "mean", "p50", "p90", "p95", "p99", "p999"]);
  });
});
