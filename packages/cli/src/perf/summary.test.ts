import { describe, expect, it } from "vitest";

import { LatencyHistogram } from "./histogram";
import { formatMs, summaryLines } from "./summary";

const histogram = (...values: number[]) => {
  const h = new LatencyHistogram();
  for (const value of values) h.record(value);
  return h.toJSON();
};

describe("the load summary", () => {
  it("writes durations as people read them", () => {
    expect(formatMs(undefined)).toBe("-");
    expect(formatMs(0.84)).toBe("840 µs");
    expect(formatMs(12.44)).toBe("12.4 ms");
    expect(formatMs(240.2)).toBe("240 ms");
    expect(formatMs(1320)).toBe("1.32 s");
  });

  it("says what ran, then scenarios, steps, operations and errors, and is quiet about what did not happen", () => {
    const lines = summaryLines({
      kind: "ran",
      iterations: 3,
      wallMs: 1000,
      seed: 1,
      stopped: false,
      groups: [],
      arrivals: { arrived: 3, dropped: 0 },
      figures: {
        scenarios: [{ scenario: "Ordering › Order a drink", latency: histogram(10, 20, 30), service: histogram(10, 20, 30), errors: 1, late: 0 }],
        steps: [{ scenario: "Ordering › Order a drink", index: 0, keyword: "When", text: "I order an espresso", setUp: false, latency: histogram(5, 6, 7), errors: 1 }],
        operations: [{ key: "createOrder", latency: histogram(4, 5, 6), outcomes: { "201": 2, "503": 1 } }],
        errors: { "Ordering › Order a drink › When I order an espresso: Error: expected #": 1 },
        unattributed: 0,
      },
    });
    expect(lines[0]).toBe("3 iterations in 1.00 s, 3.0 a second (seed 1)");
    expect(lines).not.toContain("The load was stopped before it ran its course: these figures cover what ran.");
    expect(lines.join("\n")).not.toMatch(/dropped|set-up|outside any iteration|started late/u);
    expect(lines).toContain("  createOrder");
    expect(lines.some((line) => line.includes("201 × 2, 503 × 1"))).toBe(true);
    expect(lines.at(-1)).toBe("       1 × Ordering › Order a drink › When I order an espresso: Error: expected #");
  });

  it("says when the generator may have been the bottleneck, and nothing when it kept up", () => {
    const generator = { windows: 10, loopDelayP99Ms: 84, overloadedWindows: 6, overloaded: true, cpuMs: 9000 };
    const ran = {
      kind: "ran" as const,
      wallMs: 10_000,
      iterations: 100,
      seed: 1,
      stopped: false,
      groups: [],
      figures: { scenarios: [], steps: [], operations: [], errors: {}, unattributed: 0 },
    };
    expect(summaryLines({ ...ran, generator }).some((line) => line.startsWith("The load generator may be the bottleneck"))).toBe(true);
    expect(summaryLines({ ...ran, generator: { ...generator, overloaded: false } }).some((line) => line.startsWith("The load generator"))).toBe(false);
  });
});
