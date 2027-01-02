import { describe, expect, it } from "vitest";

import { bucketOf, LatencyHistogram } from "./histogram";
import type { LoadFigures } from "./measurements";
import { EMPTY_FIGURES, mergeFigures } from "./merge";

const histogram = (...values: number[]) => {
  const each = new LatencyHistogram();
  for (const value of values) each.record(value);
  return each.toJSON();
};

/** What one worker measured in a window. */
const window = (ms: number, status: string): LoadFigures => ({
  scenarios: [{ scenario: "Order a coffee", latency: histogram(ms), service: histogram(ms - 1), errors: status === "500" ? 1 : 0, late: 1 }],
  steps: [
    {
      scenario: "Order a coffee",
      index: 0,
      keyword: "When",
      text: "I order an espresso",
      setUp: false,
      latency: histogram(ms - 2),
      totalMs: ms - 2,
      meanMs: ms - 2,
      operations: [{ key: "createOrder", count: 1, totalMs: ms - 10 }],
      bucketParts: { [String(bucketOf(ms - 2))]: { operations: { createOrder: ms - 10 }, outsideMs: 8, stepMs: ms - 2 } },
      errors: 0,
    },
  ],
  operations: [{ key: "createOrder", latency: histogram(ms - 10), outcomes: { [status]: 1 } }],
  errors: status === "500" ? { "Order a coffee: HTTP 500": 1 } : {},
  unattributed: 1,
});

describe("merging figures (PF26)", () => {
  it("adds what each worker measured, so nothing is lost", () => {
    const merged = [window(100, "201"), window(300, "500")].reduce(mergeFigures, EMPTY_FIGURES);
    const scenario = merged.scenarios[0];
    expect(scenario).toMatchObject({ errors: 1, late: 2 });
    expect(scenario?.latency.count).toBe(2);
    expect(scenario?.latency).toMatchObject({ min: 100, max: 300, sum: 400 });
    expect(merged.steps).toHaveLength(1);
    expect(merged.steps[0]).toMatchObject({ totalMs: 396, meanMs: 198, operations: [{ key: "createOrder", count: 2, totalMs: 380 }] });
    expect(merged.operations[0]?.outcomes).toEqual({ "201": 1, "500": 1 });
    expect(merged.errors).toEqual({ "Order a coffee: HTTP 500": 1 });
    expect(merged.unattributed).toBe(2);
  });

  it("adds two workers' bucket parts bucket by bucket, so a bucket's mean composition holds over both (D-216)", () => {
    // Worker 1 and worker 2 each ran the step once at 98 ms and once at 298 ms: two buckets, each with two iterations.
    const worker = () => [window(100, "201"), window(300, "201")].reduce(mergeFigures, EMPTY_FIGURES);
    const merged = mergeFigures(worker(), worker());
    const step = merged.steps[0];
    const fast = String(bucketOf(98));
    const slow = String(bucketOf(298));
    expect(Object.keys(step?.bucketParts ?? {})).toEqual([fast, slow]);
    expect(step?.bucketParts?.[fast]).toEqual({ operations: { createOrder: 180 }, outsideMs: 16, stepMs: 196 });
    expect(step?.bucketParts?.[slow]).toEqual({ operations: { createOrder: 580 }, outsideMs: 16, stepMs: 596 });
    // Each bucket's parts over its count: the mean composition of one iteration in it.
    expect(step?.latency.buckets[slow]).toBe(2);
  });

  it("keeps two scenarios of one name in two features apart, and their steps (D-217)", () => {
    const inFile = (uri: string): LoadFigures => {
      const each = window(100, "201");
      return {
        ...each,
        scenarios: each.scenarios.map((entry) => ({ ...entry, uri })),
        steps: each.steps.map((entry) => ({ ...entry, uri })),
      };
    };
    const merged = [inFile("features/cafe.feature"), inFile("features/terrace/cafe.feature"), inFile("features/cafe.feature")].reduce(
      mergeFigures,
      EMPTY_FIGURES
    );
    expect(merged.scenarios.map((entry) => [entry.uri, entry.latency.count])).toEqual([
      ["features/cafe.feature", 2],
      ["features/terrace/cafe.feature", 1],
    ]);
    expect(merged.steps.map((entry) => [entry.uri, entry.latency.count])).toEqual([
      ["features/cafe.feature", 2],
      ["features/terrace/cafe.feature", 1],
    ]);
  });

  it("keeps what only one side measured, and changes neither", () => {
    const one = window(100, "201");
    const other: LoadFigures = { ...EMPTY_FIGURES, operations: [{ key: "payOrder", latency: histogram(20), outcomes: { "200": 1 } }] };
    const merged = mergeFigures(one, other);
    expect(merged.operations.map((entry) => entry.key)).toEqual(["createOrder", "payOrder"]);
    expect(one.operations).toHaveLength(1);
    expect(one.scenarios[0]?.latency.count).toBe(1);
  });
});

describe("merging periods (PF54)", () => {
  const periodsOf = (ms: number, busy: boolean): LoadFigures => ({
    ...EMPTY_FIGURES,
    periods: [
      {
        name: "quiet",
        scenarios: [{ scenario: "Order a coffee", latency: histogram(ms), errors: 1 }],
        steps: [{ definition: "I order an {word}", latency: histogram(ms), errors: 0 }],
        operations: [{ key: "createOrder", latency: histogram(ms), errors: 1 }],
        dropped: 2,
      },
      {
        name: "busy",
        scenarios: busy ? [{ scenario: "Order a coffee", uri: "features/cafe.feature", latency: histogram(ms), errors: 0 }] : [],
        steps: [],
        operations: busy ? [{ key: "readMenu", latency: histogram(ms), errors: 0 }] : [],
        dropped: 0,
      },
    ],
  });

  it("adds two workers' figures period by period, keeping the periods in their order", () => {
    const merged = [periodsOf(100, false), periodsOf(300, true)].reduce(mergeFigures, EMPTY_FIGURES);
    expect(merged.periods?.map((period) => period.name)).toEqual(["quiet", "busy"]);
    const [quiet, busy] = merged.periods ?? [];
    expect(quiet?.scenarios).toHaveLength(1);
    expect(quiet?.scenarios[0]).toMatchObject({ errors: 2, latency: { count: 2, sum: 400, min: 100, max: 300 } });
    expect(quiet?.steps[0]).toMatchObject({ definition: "I order an {word}", latency: { count: 2 } });
    expect(quiet?.operations[0]).toMatchObject({ key: "createOrder", errors: 2, latency: { count: 2 } });
    expect(quiet?.dropped).toBe(4);
    expect(busy?.scenarios[0]).toMatchObject({ uri: "features/cafe.feature", latency: { count: 1 } });
    expect(busy?.operations.map((each) => each.key)).toEqual(["readMenu"]);
  });

  it("gives figures without periods none", () => {
    expect(mergeFigures(window(100, "201"), EMPTY_FIGURES)).not.toHaveProperty("periods");
  });
});
