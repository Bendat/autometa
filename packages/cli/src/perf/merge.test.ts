import { describe, expect, it } from "vitest";

import { LatencyHistogram } from "./histogram";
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

  it("keeps what only one side measured, and changes neither", () => {
    const one = window(100, "201");
    const other: LoadFigures = { ...EMPTY_FIGURES, operations: [{ key: "payOrder", latency: histogram(20), outcomes: { "200": 1 } }] };
    const merged = mergeFigures(one, other);
    expect(merged.operations.map((entry) => entry.key)).toEqual(["createOrder", "payOrder"]);
    expect(one.operations).toHaveLength(1);
    expect(one.scenarios[0]?.latency.count).toBe(1);
  });
});
