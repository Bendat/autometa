import { describe, expect, it } from "vitest";

import { LatencyHistogram } from "./histogram";
import { liveLine } from "./live-line";
import type { RanLoad } from "./run-load";

const histogram = (...values: number[]) => {
  const recorded = new LatencyHistogram();
  for (const value of values) recorded.record(value);
  return recorded.toJSON();
};

const soFar = (wallMs: number, iterations: number, errors: number, latencies: number[]): RanLoad => ({
  kind: "ran",
  wallMs,
  iterations,
  seed: 1,
  stopped: false,
  figures: {
    scenarios: [{ scenario: "Café › Order a coffee", latency: histogram(...latencies), service: histogram(1), errors, late: 0 }],
    steps: [],
    operations: [],
    errors: {},
    unattributed: 0,
  },
});

describe("the live line (PF31)", () => {
  it("says the rate over the last second, the p95 and error rate so far, and how far the load has got", () => {
    const before = soFar(251_000, 7_800, 30, Array.from({ length: 100 }, () => 200));
    const now = soFar(252_000, 7_831, 31, [...Array.from({ length: 90 }, () => 200), ...Array.from({ length: 10 }, () => 212)]);
    // The histogram reads a value back within 1%.
    expect(liveLine({ soFar: now, previous: before, vus: 50, plannedMs: 600_000 })).toMatch(
      /^VUs 50 · 31\.0 it\/s · p95 21[0-4] ms · errors 0\.4% · 4:12 of 10:00$/u
    );
  });

  it("leaves out what it cannot know yet: the rate before a second has passed, the length of an open-ended load", () => {
    expect(liveLine({ soFar: soFar(800, 0, 0, []), vus: 2 })).toBe("VUs 2 · errors 0.0% · 0:00");
  });
});
