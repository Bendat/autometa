import { LOAD_SUMMARY_SCHEMA } from "@autometa/messages";
import { validateRecord } from "@autometa/messages/testing";
import type { ScenarioView } from "@autometa/messages/view";
import { describe, expect, it } from "vitest";

import { boundedView } from "./exemplar-recorder";

import { bucketOf, HISTOGRAM_SCALE, LatencyHistogram } from "./histogram";
import { BUCKETS_PER_BAR, compactHistogram, loadSummaryOf, recordStep } from "./load-summary";
import { loadScenarioId } from "./load-runtime";
import { processTeardownFailures, TEARDOWN_ERRORS_KEPT, teardownFailureOf } from "./teardown";
import type { StepFigures } from "./measurements";
import type { LoadOutcome } from "./outcome";
import { createStopCheck, evaluateThresholds, type ThresholdResult } from "./thresholds";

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
  groups: [{ name: "default", scenarios: [ORDER, MENU], startMs: 5000, endMs: 17_000 }],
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

/** A view the size of a real one: three steps, two log lines, an exchange and its text, and a failed step's frames. */
const viewOfSize = (logs: readonly string[], body: string): ScenarioView => ({
  version: 1,
  feature: { keyword: "Feature", name: "The café under load", uri: "src/features/cafe.feature" },
  keyword: "Scenario",
  name: "Order a coffee",
  location: { file: "src/features/cafe.feature", line: 4, column: 3 },
  tags: ["@perf"],
  attempts: [
    {
      attempt: 0,
      status: "failed",
      durationMs: 41,
      logs: [],
      items: ["I order a coffee", "I collect the receipt", "the till is closed"].map((text, at) => ({
        kind: "step" as const,
        keyword: "When ",
        text,
        status: "passed" as const,
        durationMs: 12.5,
        location: { file: "src/features/cafe.feature", line: 5 + at, column: 5 },
        definition: { file: "src/steps/cafe.steps.ts", line: 20 + at, column: 1 },
        logs: at === 0 ? logs.map((line) => ({ level: "info" as const, source: "log" as const, text: line, at: 1_700_000_000_000 })) : [],
        attachments: at === 0 ? [{ mediaType: "text/plain", fileName: "POST /orders 201", bytes: body.length, body }] : [],
        ...(at === 2
          ? {
              error: {
                name: "GherkinStepError",
                message: "ensure(received).toBe(expected)\n\nExpected: 201\nReceived: 503",
                frames: Array.from({ length: 12 }, (_, n) => ({ text: `at step (src/steps/cafe.steps.ts:${n}:7)`, framework: n > 2 })),
              },
            }
          : {}),
      })),
    },
  ],
});

/** A worst case: 40 scenarios, each with five error groups of three failures, three slow ones and a typical one. */
const worstCase = (view: ScenarioView) =>
  Array.from({ length: 40 }, (_, scenario) =>
    Array.from({ length: 19 }, (_unused, at) => ({
      id: `The café under load › Scenario ${scenario}`,
      exemplar: {
        scenario: `The café under load › Scenario ${scenario}`,
        uri: "src/features/cafe.feature",
        ...(at < 15 ? { errorGroup: `The café under load › Scenario ${scenario} › When I order: Error: busy ${at % 5}` } : {}),
        group: "default",
        worker: 1,
        vu: 1,
        intendedMs: at,
        startMs: at,
        latencyMs: at < 15 ? 10 + at : 500 + at,
        serviceMs: 10,
        outcome: at < 15 ? "failed" : "passed",
        view,
      },
    }))
  ).flat();

describe("what exemplars add to the record", () => {
  const bytesOf = (view: ScenarioView) => {
    const record = loadSummaryOf({
      environment: "load",
      targets: [],
      outcome: { ...outcome, exemplars: worstCase(view) },
      weights: new Map(),
      groups: [{ name: "default", model: { kind: "closed", vus: 1, iterations: 1 }, startAtMs: 0, warmUpMs: 0, scenarios: [] }],
      thresholds: [],
    });
    return { count: record.exemplars?.length ?? 0, bytes: Buffer.byteLength(JSON.stringify(record.exemplars)) };
  };

  it("is 300 exemplars and about 1 MB at most for scenarios of ordinary size", () => {
    const { count, bytes } = bytesOf(viewOfSize(["opening the till", "order 201"], "POST /orders\ncontent-type: application/json\n\n{}"));
    expect(count).toBe(300);
    expect(bytes).toBeLessThanOrEqual(1_200_000);
  });

  it("is 2 MB at most however long the logs and bodies of the views are", () => {
    const long = boundedView(viewOfSize(Array.from({ length: 500 }, () => "x".repeat(5000)), "y".repeat(100_000)));
    const { count, bytes } = bytesOf(long);
    expect(count).toBeGreaterThan(40);
    expect(bytes).toBeLessThanOrEqual(2 * 1024 * 1024 + 1);
  });
});

describe("what failed tear-downs add to the record", () => {
  it("stays small however many different errors there are, and keeps the count", () => {
    const failures = Array.from({ length: 500 }, (_, index) =>
      processTeardownFailures([
        { kind: "fixture", name: "session", scope: "vu", error: `session ${index}: ${"x".repeat(100_000)}` },
      ]).map((origin) => teardownFailureOf(origin, false))
    ).flat();
    const group = { name: "default", model: { kind: "closed" as const, vus: 1, iterations: 1 }, startAtMs: 0, warmUpMs: 0, scenarios: [] };
    const input = { environment: "load", targets: ["http://127.0.0.1:4000"], outcome, weights: new Map(), thresholds: [] };
    const record = loadSummaryOf({ ...input, groups: [group], outcome: { ...outcome, teardownFailures: failures } });
    expect(record.teardownFailures).toHaveLength(TEARDOWN_ERRORS_KEPT + 1);
    expect(record.teardownFailures?.reduce((sum, { count }) => sum + count, 0)).toBe(500);
    expect(Buffer.byteLength(JSON.stringify(record.teardownFailures))).toBeLessThanOrEqual(25_000);
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, record)).toEqual([]);
    expect(loadSummaryOf({ ...input, groups: [group] })).not.toHaveProperty("teardownFailures");
  });
});

describe("the load-summary record", () => {
  const thresholds = { run: { errorRate: { below: "5%", stopOnFail: { delay: "1s", hold: "1s" } }, p99: "< 1s" } };
  const watch = createStopCheck(thresholds);
  watch({ ...outcome, wallMs: 1000 });
  const stoppedBy = watch({ ...outcome, wallMs: 2000 });
  const input = {
    environment: "load",
    targets: ["http://127.0.0.1:4000"],
    groups: [
      {
        name: "default",
        model: { kind: "open" as const, maxVus: 10, stages: [{ durationMs: 12_000, from: 0, to: 5 }] },
        startAtMs: 0,
        warmUpMs: 5000,
        scenarios: [ORDER, MENU],
      },
    ],
    outcome,
    weights: new Map([
      [ORDER, 3],
      [MENU, 1],
    ]),
    thresholds: evaluateThresholds(thresholds, outcome),
  };
  const record = loadSummaryOf({ ...input, ...(stoppedBy ? { stoppedBy } : {}) });

  it("keeps the exemplars chosen from what the load held, by each scenario's p50 over every iteration (PF22)", () => {
    const view = { version: 1 as const, feature: { keyword: "Feature", name: "Ordering" }, keyword: "Scenario", name: "Order a drink", tags: [], attempts: [] };
    const held = [400, 90, 150, 102, 250].map((latencyMs, at) => ({
      id: ORDER,
      exemplar: { scenario: ORDER, group: "default", worker: 1, vu: 1, intendedMs: at, startMs: at, latencyMs, serviceMs: 1, outcome: "passed", view },
    }));
    const kept = loadSummaryOf({ ...input, outcome: { ...outcome, exemplars: held } });
    // The p50 of 100, 100 and 400 is 100.
    expect(kept.exemplars?.map(({ kind, latencyMs }) => `${kind} ${latencyMs}`)).toEqual([
      "slowest 400",
      "slowest 250",
      "slowest 150",
      "typical 102",
    ]);
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, JSON.parse(JSON.stringify(kept)))).toEqual([]);
    expect(loadSummaryOf({ ...input, outcome: { ...outcome, exemplars: [] } })).not.toHaveProperty("exemplars");
    expect(record).not.toHaveProperty("exemplars");
  });

  it("counts the iterations a stopped load abandoned after its grace, 0 when it abandoned none (D-228)", () => {
    expect(record.abandoned).toBe(0);
    const abandoned = loadSummaryOf({ ...input, outcome: { ...outcome, abandoned: 2 } });
    expect(abandoned.abandoned).toBe(2);
    // It round-trips: written as JSON, valid against the schema, and read back as it was.
    const read = JSON.parse(JSON.stringify(abandoned)) as typeof abandoned;
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, read)).toEqual([]);
    expect(read.abandoned).toBe(2);
  });

  it("keeps the load's grace, 30 s unless it had another, and the workers the grace ended, none normally (D-228)", () => {
    expect(record).toMatchObject({ graceMs: 30_000, endedWorkers: [] });
    const ended = loadSummaryOf({ ...input, graceMs: 5000, outcome: { ...outcome, abandoned: 3, endedWorkers: [{ worker: 2, during: "load" }, { worker: 3, during: "teardown" }] } });
    expect(ended).toMatchObject({ graceMs: 5000, abandoned: 3, endedWorkers: [{ worker: 2, during: "load" }, { worker: 3, during: "teardown" }] });
    const read = JSON.parse(JSON.stringify(ended)) as typeof ended;
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, read)).toEqual([]);
    expect(read).toMatchObject({ graceMs: 5000, endedWorkers: [{ worker: 2, during: "load" }, { worker: 3, during: "teardown" }] });
  });

  it("is valid against its schema, as JSON", () => {
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, JSON.parse(JSON.stringify(record)))).toEqual([]);
  });

  it("says nothing of arrivals for a paced closed load that ran every slot, and counts them when one was dropped", () => {
    const of = (arrivals: { arrived: number; dropped: number }, paced: { arrived: number; dropped: number }) =>
      loadSummaryOf({ ...input, outcome: { ...outcome, arrivals, paced } }).arrivals;
    expect(of({ arrived: 10, dropped: 0 }, { arrived: 10, dropped: 0 })).toBeUndefined();
    expect(of({ arrived: 20, dropped: 8 }, { arrived: 20, dropped: 8 })).toEqual({ arrived: 20, dropped: 8 });
    // With an open model beside it, its arrivals are there as before, and the paced slots are counted with them.
    expect(of({ arrived: 30, dropped: 0 }, { arrived: 10, dropped: 0 })).toEqual({ arrived: 30, dropped: 0 });
  });

  it("holds the load as run: environment, targets, seed, its one group, wall time and how it ended", () => {
    expect(record).toMatchObject({
      version: 1,
      environment: "load",
      targets: ["http://127.0.0.1:4000"],
      seed: 7,
      groups: [
        {
          name: "default",
          model: { kind: "open", maxVus: 10, stages: [{ durationMs: 12_000, from: 0, to: 5 }] },
          startAtMs: 0,
          warmUpMs: 5000,
          startMs: 5000,
          endMs: 17_000,
          scenarios: [ORDER, MENU],
          iterations: 4,
        },
      ],
      wallMs: 12_000,
      iterations: 10,
      stopped: true,
      arrivals: { arrived: 10, dropped: 0 },
      histogram: HISTOGRAM_SCALE,
    });
    // The group holds the model and its warm-up: there is one shape for a load of any number of groups.
    expect(record).not.toHaveProperty("model");
    expect(record).not.toHaveProperty("warmUpMs");
    expect(record.scenarios.map((each) => each.group)).toEqual(["default", "default"]);
  });

  it("gives each scenario its share of the mix, and keeps the histograms, steps, operations and errors", () => {
    expect(record.scenarios.map(({ scenario, share }) => [scenario, share])).toEqual([
      [ORDER, 0.75],
      [MENU, 0.25],
    ]);
    const [first] = record.scenarios;
    expect(first && LatencyHistogram.fromCounts(first.latency).summary().count).toBe(3);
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

  it("says the duration limit stopped it", () => {
    const limited = loadSummaryOf({ ...input, stoppedBy: { limit: "duration", durationMs: 900_000 } });
    expect(limited.stoppedBy).toEqual({ limit: "duration", durationMs: 900_000 });
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, JSON.parse(JSON.stringify(limited)))).toEqual([]);
  });
});

describe("a step in the record (D-216, D-217)", () => {
  // 12 operations; the step's runs fall in two buckets: 10 at about 1 s, and 2 slow ones at about 3 s.
  const calls = Array.from({ length: 12 }, (_, at) => ({ key: `op${at + 1}`, count: 12, totalMs: (12 - at) * 100 }));
  const fast = bucketOf(1000);
  const slow = bucketOf(3000);
  const share = (each: number) => Object.fromEntries(calls.map((call) => [call.key, (call.totalMs * each) / 12]));
  const step: StepFigures = {
    scenario: "Busy",
    index: 0,
    keyword: "When",
    text: "I do a lot",
    definition: "I do a lot",
    setUp: false,
    latency: { count: 12, sum: 16_000, min: 1000, max: 3000, buckets: { [String(fast)]: 10, [String(slow)]: 2 } },
    totalMs: 16_000,
    meanMs: 16_000 / 12,
    operations: calls,
    bucketParts: {
      [String(fast)]: { operations: share(10), outsideMs: 10 * 350, stepMs: 10_000 },
      [String(slow)]: { operations: share(2), outsideMs: 2 * 2650, stepMs: 6000 },
    },
    errors: 0,
  };

  it("keeps the eight operations with the most time, and any a threshold names, and folds the rest", () => {
    const kept = recordStep(step, new Set(["op12"]));
    expect(kept.operations.map((call) => call.key)).toEqual(["op1", "op2", "op3", "op4", "op5", "op6", "op7", "op8", "op12"]);
    expect(kept.otherOperations).toEqual({ operations: 3, count: 36, totalMs: 400 + 300 + 200 });
  });

  it("keeps a histogram as counts from its first bucket that holds a value to its last", () => {
    const { latency } = recordStep(step, new Set());
    expect(latency.offset).toBe(fast);
    expect(latency.counts).toHaveLength(slow - fast + 1);
    expect(latency.counts[0]).toBe(10);
    expect(latency.counts.at(-1)).toBe(2);
    expect(latency.counts.reduce((a, b) => a + b, 0)).toBe(12);
  });

  it("keeps parts per bar of the chart, operations in order, then other requests, then outside", () => {
    const { parts } = recordStep(step, new Set());
    expect(parts?.offset).toBe(Math.floor(fast / BUCKETS_PER_BAR));
    const first = parts?.bars[0] ?? [];
    expect(first).toHaveLength(8 + 2);
    expect(first[0]).toBeCloseTo((1200 * 10) / 12, 2);
    expect(first[8]).toBeCloseTo(((400 + 300 + 200 + 100) * 10) / 12, 2);
    expect(first[9]).toBe(3500);
    expect(parts?.bars.at(-1)?.[9]).toBe(5300);
  });

  it("works out the typical and the slow iterations' parts exactly, past p95 or past the bound", () => {
    const { bands } = recordStep(step, new Set());
    expect(bands?.map((band) => [band.band, band.iterations, band.meanMs, band.outsideMs])).toEqual([
      ["p40-p60", 10, 1000, 350],
      ["past-p95", 2, 3000, 2650],
    ]);
    const bounded = recordStep(step, new Set(), [
      { target: "step", name: "I do a lot", bound: { metric: "p95", text: "< 2s", comparison: "<", figure: 2000 }, measured: 3000, passed: false },
    ] as unknown as ThresholdResult[]);
    expect(bounded.bands?.[1]).toMatchObject({ band: "over-bound", bound: "< 2s", iterations: 2 });
  });

  it("is valid against the record's schema", () => {
    const record = loadSummaryOf({
      environment: "load",
      targets: [],
      groups: [{ name: "default", model: { kind: "closed", vus: 1, iterations: 12 }, startAtMs: 0, warmUpMs: 0, scenarios: [] }],
      outcome: { ...outcome, figures: { ...outcome.figures, steps: [step] } },
      weights: new Map(),
      thresholds: [],
    });
    expect(record.steps[0]?.otherOperations?.operations).toBe(4);
    expect(record.histogram.bucketsPerBar).toBe(BUCKETS_PER_BAR);
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, JSON.parse(JSON.stringify(record)))).toEqual([]);
  });
});

describe("the record of a load with groups (PF52)", () => {
  const grouped: Extract<LoadOutcome, { kind: "ran" }> = {
    ...outcome,
    stopped: false,
    groups: [
      { name: "feed", scenarios: [ORDER], startMs: 4000.005, endMs: 7000 },
      { name: "menu", scenarios: [MENU], startMs: 0, endMs: 12_000 },
    ],
  };
  const feedModel = { kind: "open" as const, maxVus: 10, stages: [{ durationMs: 3000, from: 5, to: 5 }] };
  const menuModel = { kind: "closed" as const, vus: 2, durationMs: 12_000 };
  const input = {
    environment: "load",
    targets: ["http://127.0.0.1:4000"],
    outcome: grouped,
    weights: new Map([
      [ORDER, 3],
      [MENU, 1],
    ]),
    thresholds: [],
  };
  const record = loadSummaryOf({
    ...input,
    groups: [
      { name: "feed", model: feedModel, startAtMs: 3000, warmUpMs: 1000, scenarios: [ORDER] },
      { name: "menu", model: menuModel, startAtMs: 0, warmUpMs: 0, scenarios: [MENU] },
    ],
  });

  it("says each group's model, start, warm-up, span, scenarios and iterations, valid against the schema", () => {
    expect(record.groups).toEqual([
      { name: "feed", model: feedModel, startAtMs: 3000, warmUpMs: 1000, startMs: 4000.01, endMs: 7000, scenarios: [ORDER], iterations: 3 },
      { name: "menu", model: menuModel, startAtMs: 0, warmUpMs: 0, startMs: 0, endMs: 12_000, scenarios: [MENU], iterations: 1 },
    ]);
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, JSON.parse(JSON.stringify(record)))).toEqual([]);
  });

  it("gives each scenario its group, and its share within it", () => {
    expect(record.scenarios.map(({ scenario, group, share }) => ({ scenario, group, share }))).toEqual([
      { scenario: ORDER, group: "feed", share: 1 },
      { scenario: MENU, group: "menu", share: 1 },
    ]);
  });

  it("judges a scenario's rate over its group's measured time, not the whole load's", () => {
    const results = evaluateThresholds({ scenarios: { [ORDER]: { rate: ">= 1" }, [MENU]: { rate: ">= 1" } } }, grouped);
    // Three orders in the feed's 3 s; one read of the menu in its 12 s.
    expect(results.map((result) => Math.round((result.measured as number) * 1000) / 1000)).toEqual([1, 0.083]);
    expect(results.map((result) => result.passed)).toEqual([true, false]);
  });
});

describe("the record of a load with periods (PF56)", () => {
  const periods = [
    { name: "quiet", fromMs: 0, toMs: 1000, baseline: true as const },
    { name: "busy", fromMs: 1000, toMs: 2000 },
  ];
  const withPeriods: Extract<LoadOutcome, { kind: "ran" }> = {
    ...outcome,
    figures: {
      ...outcome.figures,
      periods: [
        {
          name: "quiet",
          scenarios: [{ scenario: ORDER, uri: "features/cafe.feature", latency: histogram(100, 110), errors: 0 }],
          steps: [{ definition: "I order an {string}", latency: histogram(90), errors: 0 }],
          operations: [{ key: "createOrder", latency: histogram(80, 85), errors: 1 }],
          dropped: 3,
        },
        { name: "busy", scenarios: [], steps: [], operations: [], dropped: 0 },
      ],
    },
  };
  const thresholds = evaluateThresholds(
    { periods: { busy: { run: { p95: "< 1s" }, steps: { "I order an {string}": { p95: "< 1ms" } } } } },
    withPeriods,
    periods
  );
  const input = {
    environment: "load",
    targets: [],
    groups: [{ name: "default", model: { kind: "closed" as const, vus: 1, iterations: 1 }, startAtMs: 0, warmUpMs: 0, scenarios: [] }],
    outcome: withPeriods,
    weights: new Map(),
    thresholds,
  };

  it("writes each declared period with its figures, compact, and each threshold its period, valid against the schema", () => {
    const record = loadSummaryOf({ ...input, periods });
    expect(record.periods).toEqual([
      {
        name: "quiet",
        fromMs: 0,
        toMs: 1000,
        baseline: true,
        scenarios: [{ id: loadScenarioId({ uri: "features/cafe.feature", fullName: ORDER }), latency: compactHistogram(histogram(100, 110)), errors: 0 }],
        steps: [{ definition: "I order an {string}", latency: compactHistogram(histogram(90)), errors: 0 }],
        operations: [{ key: "createOrder", latency: compactHistogram(histogram(80, 85)), errors: 1 }],
      },
      { name: "busy", fromMs: 1000, toMs: 2000, scenarios: [], steps: [], operations: [] },
    ]);
    expect(record.thresholds.map((each) => [each.period, each.target, each.passed])).toEqual([
      ["busy", "run", false],
      ["busy", "step", false],
    ]);
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, JSON.parse(JSON.stringify(record)))).toEqual([]);
  });

  it("says the period of the bound that stopped the load", () => {
    const [stopped] = thresholds;
    const record = loadSummaryOf({ ...input, periods, stoppedBy: { result: stopped as ThresholdResult, failingMs: 1000 } });
    expect(record.stoppedBy).toMatchObject({ target: "run", period: "busy", failingMs: 1000 });
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, JSON.parse(JSON.stringify(record)))).toEqual([]);
  });

  it("writes none for a load that declares none", () => {
    expect(loadSummaryOf({ ...input, outcome, thresholds: [] })).not.toHaveProperty("periods");
  });

  it("draws a step's slow iterations against the load's own bound, never a period's", () => {
    const step = {
      scenario: ORDER,
      index: 0,
      keyword: "When",
      text: "I order an espresso",
      definition: "I order an {string}",
      setUp: false,
      latency: histogram(90, 95),
      totalMs: 185,
      meanMs: 92.5,
      operations: [],
      bucketParts: { [String(bucketOf(90))]: { operations: {}, outsideMs: 90, stepMs: 90 } },
      errors: 0,
    };
    const { bands } = recordStep(step, new Set(), thresholds);
    expect(bands?.map((band) => band.band)).not.toContain("over-bound");
  });
});
