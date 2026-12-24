import { LOAD_SUMMARY_SCHEMA } from "@autometa/messages";
import { validateRecord } from "@autometa/messages/testing";
import { describe, expect, it } from "vitest";

import { HISTOGRAM_SCALE, LatencyHistogram } from "./histogram";
import { capStep, loadSummaryOf } from "./load-summary";
import type { LoadOutcome } from "./run-load";
import { createStopCheck, evaluateThresholds } from "./thresholds";

const histogram = (...values: number[]) => {
  const recorded = new LatencyHistogram();
  for (const value of values) recorded.record(value);
  return recorded.toJSON();
};

const ORDER = "Ordering › Order a drink";
const MENU = "Ordering › Read the menu";

const outcome: Extract<LoadOutcome, { kind: "ran" }> = {
  kind: "ran",
  wallMs: 12_000,
  iterations: 10,
  seed: 7,
  stopped: true,
  arrivals: { arrived: 10, dropped: 0 },
  figures: {
    scenarios: [
      { scenario: ORDER, latency: histogram(100, 100, 400), service: histogram(1), errors: 6, late: 1 },
      { scenario: MENU, latency: histogram(10), service: histogram(1), errors: 0, late: 0 },
    ],
    steps: [{ scenario: ORDER, index: 0, keyword: "When", text: 'I order an "espresso"', definition: "I order an {string}", setUp: false, latency: histogram(50), totalMs: 300, meanMs: 50, operations: [{ key: "createOrder", count: 9, totalMs: 200 }], errors: 6 }],
    operations: [{ key: "createOrder", latency: histogram(40), outcomes: { "201": 3, "503": 6 } }],
    errors: { "Ordering › Order a drink › When I order an {string}: Error: busy": 6 },
    unattributed: 0,
  },
};

describe("the load-summary record", () => {
  const thresholds = { run: { errorRate: { below: "5%", stopOnFail: { delay: "1s", hold: "1s" } }, p99: "< 1s" } };
  const watch = createStopCheck(thresholds);
  watch({ ...outcome, wallMs: 1000 });
  const stoppedBy = watch({ ...outcome, wallMs: 2000 });
  const input = {
    environment: "load",
    targets: ["http://127.0.0.1:4000"],
    model: { kind: "open" as const, maxVus: 10, stages: [{ durationMs: 12_000, from: 0, to: 5 }] },
    warmUpMs: 5000,
    outcome,
    weights: new Map([
      [ORDER, 3],
      [MENU, 1],
    ]),
    thresholds: evaluateThresholds(thresholds, outcome),
  };
  const record = loadSummaryOf({ ...input, ...(stoppedBy ? { stoppedBy } : {}) });

  it("is valid against its schema, as JSON", () => {
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, JSON.parse(JSON.stringify(record)))).toEqual([]);
  });

  it("holds the load as run: environment, targets, seed, model, warm-up, wall time and how it ended", () => {
    expect(record).toMatchObject({
      version: 1,
      environment: "load",
      targets: ["http://127.0.0.1:4000"],
      seed: 7,
      model: { kind: "open", maxVus: 10, stages: [{ durationMs: 12_000, from: 0, to: 5 }] },
      warmUpMs: 5000,
      wallMs: 12_000,
      iterations: 10,
      stopped: true,
      arrivals: { arrived: 10, dropped: 0 },
      histogram: HISTOGRAM_SCALE,
    });
  });

  it("gives each scenario its share of the mix, and keeps the histograms, steps, operations and errors", () => {
    expect(record.scenarios.map(({ scenario, share }) => [scenario, share])).toEqual([
      [ORDER, 0.75],
      [MENU, 0.25],
    ]);
    const [first] = record.scenarios;
    expect(first && LatencyHistogram.fromJSON(first.latency).summary().count).toBe(3);
    expect(record.steps[0]).toMatchObject({ definition: "I order an {string}", errors: 6 });
    expect(record.operations[0]?.outcomes).toEqual({ "201": 3, "503": 6 });
    expect(record.errors).toEqual(outcome.figures.errors);
  });

  it("holds each threshold's outcome and the bound that stopped the load", () => {
    expect(record.thresholds).toEqual([
      { target: "run", metric: "errorRate", bound: "< 5%", comparison: "<", figure: 0.05, measured: 0.6, passed: false, stopOnFail: true },
      { target: "run", metric: "p99", bound: "< 1s", comparison: "<", figure: 1000, measured: expect.any(Number), passed: true },
    ]);
    expect(record.stoppedBy).toEqual({ target: "run", metric: "errorRate", bound: "< 5%", comparison: "<", figure: 0.05, failingMs: 1000 });
  });

  it("says how many processes carried the load, and names a worker that stopped it", () => {
    expect(record.workers).toBe(1);
    const lost = loadSummaryOf({ ...input, workers: 2, stoppedBy: { worker: 2, error: "out of memory" } });
    expect(lost.workers).toBe(2);
    expect(lost.stoppedBy).toEqual({ worker: 2, error: "out of memory" });
  });
});

describe("a step with many operations, in the record (D-217)", () => {
  const calls = Array.from({ length: 12 }, (_, at) => ({ key: `op${at + 1}`, count: 10, totalMs: (12 - at) * 100 }));
  const step = {
    scenario: "Busy",
    index: 0,
    keyword: "When",
    text: "I do a lot",
    setUp: false,
    latency: { count: 10, sum: 10_000, min: 900, max: 1100, buckets: { "687": 10 } },
    totalMs: 10_000,
    meanMs: 1000,
    operations: calls,
    bucketParts: {
      "687": { operations: Object.fromEntries(calls.map((call) => [call.key, call.totalMs])), outsideMs: 2200 },
    },
    errors: 0,
  };

  it("keeps the eight with the most time, and any a threshold names, and folds the rest so every figure adds up", () => {
    const capped = capStep(step, new Set(["op12"]));
    expect(capped.operations.map((call) => call.key)).toEqual(["op1", "op2", "op3", "op4", "op5", "op6", "op7", "op8", "op12"]);
    expect(capped.otherOperations).toEqual({ operations: 3, count: 30, totalMs: 400 + 300 + 200 });
    const parts = capped.bucketParts?.["687"];
    expect(Object.keys(parts?.operations ?? {})).toHaveLength(9);
    expect(parts?.otherMs).toBe(900);
    const all = Object.values(parts?.operations ?? {}).reduce((a, b) => a + b, 0) + (parts?.otherMs ?? 0) + (parts?.outsideMs ?? 0);
    expect(all).toBe(7800 + 2200);
    const record = loadSummaryOf({
      environment: "load",
      targets: [],
      model: { kind: "closed", vus: 1, iterations: 10 },
      warmUpMs: 0,
      outcome: { ...outcome, figures: { ...outcome.figures, steps: [step] } },
      weights: new Map(),
      thresholds: [],
    });
    expect(record.steps[0]?.otherOperations?.operations).toBe(4);
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, JSON.parse(JSON.stringify({ ...record, steps: [capped] })))).toEqual([]);
  });

  it("leaves a step with eight operations or fewer as it is", () => {
    const few = { ...step, operations: calls.slice(0, 8) };
    expect(capStep(few, new Set())).toEqual(few);
  });
});

