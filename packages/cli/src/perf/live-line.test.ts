import { describe, expect, it, vi } from "vitest";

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
  groups: [],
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

  it("reads the one percentile it shows, not every one", () => {
    const summary = vi.spyOn(LatencyHistogram.prototype, "summary");
    expect(liveLine({ soFar: soFar(1000, 2, 0, [200, 200]), vus: 2 })).toContain("p95 200 ms");
    expect(summary).not.toHaveBeenCalled();
    summary.mockRestore();
  });

  it("leaves out what it cannot know yet: the rate before a second has passed, the length of an open-ended load", () => {
    expect(liveLine({ soFar: soFar(800, 0, 0, []), vus: 2 })).toBe("VUs 2 · errors 0.0% · 0:00");
  });
});

describe("the live line of a load with groups (PF51)", () => {
  const figures = (feed: number, search: number) => ({
    ...soFar(0, 0, 0, []).figures,
    scenarios: [
      { scenario: "Place an order", latency: histogram(...Array.from({ length: feed }, () => 900)), service: histogram(1), errors: 0, late: 0 },
      { scenario: "Search the menu", latency: histogram(...Array.from({ length: search }, () => 212)), service: histogram(1), errors: 1, late: 0 },
    ],
  });
  const groups = [
    { name: "feed", kind: "open" as const, users: 50, scenarios: ["Place an order"] },
    { name: "search", kind: "closed" as const, users: 20, scenarios: ["Search the menu"] },
  ];

  it("has a segment a group: an open one's rate, a closed one's users and p95", () => {
    const before: RanLoad = { ...soFar(133_000, 800, 0, []), figures: figures(200, 600) };
    const now: RanLoad = { ...soFar(134_000, 1000, 0, []), figures: figures(398, 602) };
    expect(liveLine({ soFar: now, previous: before, vus: 70, groups, plannedMs: 360_000 })).toMatch(
      /^feed 198\/s · search 20 users p95 21[0-4] ms · errors 0\.1% · 2:14 of 6:00$/u
    );
  });

  it("leaves out what a group has not measured yet", () => {
    expect(liveLine({ soFar: soFar(800, 0, 0, []), vus: 70, groups })).toBe("feed · search 20 users · errors 0.0% · 0:00");
  });
});
