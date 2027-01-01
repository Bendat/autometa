import { describe, expect, it } from "vitest";

import type { LoadHistogram, LoadSummaryGroup, LoadSummaryRecord, LoadThresholdOutcome } from "../../media-types.js";
import {
  cutPeriodRows,
  duration,
  generatorBottleneckText,
  mainProcessLagText,
  abandonedText,
  assertionRecordsText,
  endedWorkersText,
  figuresComplete,
  groupRunText,
  groupText,
  modelLength,
  moment,
  namesIt,
  openRate,
  periodRowLines,
  periodsText,
  PERIOD_ROWS_SHOWN,
  plural,
  scenarioIdOf,
  serviceTimeText,
  teardownText,
  teardownTimeoutError,
  type PeriodFigures,
} from "../index.js";

/**
 * A histogram that stands for one time: this spec's `measure` reads it back from `max`, so the words and the order are
 * tested without a percentile reader, which each surface brings.
 */
const took = (ms: number): LoadHistogram => ({ count: 1, sum: ms, min: ms, max: ms, offset: ms, counts: [1] });

/** A surface's reader and writer: every time metric is the histogram's `max`, written `120ms`. */
const figures: PeriodFigures = { measure: (histogram) => histogram.max, format: (ms) => `${ms}ms` };

type Entry = LoadSummaryRecord["scenarios"][number];
type Period = NonNullable<LoadSummaryRecord["periods"]>[number];

const recordOf = (parts: Partial<LoadSummaryRecord>): LoadSummaryRecord => ({
  version: 1,
  environment: "load",
  targets: ["http://127.0.0.1:4000"],
  seed: 1,
  workers: 1,
  groups: [],
  wallMs: 360_000,
  iterations: 0,
  stopped: false,
  histogram: { floorMs: 0.001, growth: 1.02, bucketsPerBar: 12 },
  scenarios: [],
  steps: [],
  operations: [],
  errors: {},
  unattributed: 0,
  thresholds: [],
  ...parts,
});

const group = (name: string, parts: Partial<LoadSummaryGroup> & Pick<LoadSummaryGroup, "model">): LoadSummaryGroup => ({
  name,
  startAtMs: 0,
  warmUpMs: 0,
  startMs: 0,
  endMs: 360_000,
  scenarios: [],
  iterations: 0,
  ...parts,
});

const entry = (scenario: string, parts: Partial<Entry> = {}): Entry => ({
  scenario,
  group: "default",
  latency: took(10),
  service: took(10),
  errors: 0,
  late: 0,
  ...parts,
});

const period = (name: string, fromMs: number, toMs: number, parts: Partial<Period> = {}): Period => ({
  name,
  fromMs,
  toMs,
  scenarios: [],
  steps: [],
  operations: [],
  ...parts,
});

const called = (key: string, ms: number, errors = 0) => ({ key, latency: took(ms), errors });

const bound = (parts: Partial<LoadThresholdOutcome> & Pick<LoadThresholdOutcome, "target">): LoadThresholdOutcome => ({
  metric: "p95",
  bound: "< 500ms",
  comparison: "<",
  figure: 500,
  measured: 100,
  passed: true,
  ...parts,
});

const ALONE = "Café alone";
const UNDER = "Under the feed";

/** Two periods of requests: the first is the baseline unless `baseline` says not. */
const twoPeriods = (
  operations: readonly { key: string; before: number; after: number }[],
  { baseline = true, thresholds = [] as LoadThresholdOutcome[] } = {}
) =>
  recordOf({
    thresholds,
    periods: [
      period(ALONE, 0, 45_000, {
        ...(baseline ? { baseline: true as const } : {}),
        operations: operations.map(({ key, before }) => called(key, before)),
      }),
      period(UNDER, 90_000, 360_000, { operations: operations.map(({ key, after }) => called(key, after)) }),
    ],
  });

const linesOf = (record: LoadSummaryRecord): string[] =>
  (periodsText(record, figures)?.rows ?? []).flatMap((row) => periodRowLines(row));

describe("the words of a load's figures", () => {
  it("writes a length, a moment and a count", () => {
    expect([0.4, 100, 30_000, 300_000, 108_000].map(duration)).toEqual(["<1 ms", "100 ms", "30 s", "5m", "1m 48s"]);
    expect([0, 65_999].map(moment)).toEqual(["0:00", "1:05"]);
    expect([plural(1, "iteration"), plural(59_800, "iteration")]).toEqual(["1 iteration", "59,800 iterations"]);
  });

  it("reads a model's top rate and planned length", () => {
    const ramp = {
      kind: "open" as const,
      maxVus: 5,
      stages: [
        { durationMs: 30_000, from: 0, to: 40 },
        { durationMs: 60_000, from: 40, to: 40 },
      ],
    };
    expect([openRate(ramp), modelLength(ramp)]).toEqual([{ top: 40, steady: false }, 90_000]);
    expect(modelLength({ kind: "closed", vus: 1, iterations: 2 })).toBeUndefined();
  });

  it("names a scenario by its file and name, and matches a threshold on it", () => {
    expect([scenarioIdOf({ scenario: "Pay" }), scenarioIdOf({ scenario: "Pay", uri: "a.feature" })]).toEqual([
      "Pay",
      "a.feature#Pay",
    ]);
    const outcome = bound({ target: "scenario", name: "Pay", uri: "a.feature" });
    expect([namesIt(outcome, "Pay", "a.feature"), namesIt(outcome, "Pay", "b.feature"), namesIt(outcome, undefined)]).toEqual([
      true,
      false,
      false,
    ]);
  });
});

describe("the words of a load's groups", () => {
  const feed = group("feed", {
    model: { kind: "open", maxVus: 50, stages: [{ durationMs: 300_000, from: 200, to: 200 }] },
    startAtMs: 60_000,
    warmUpMs: 15_000,
    iterations: 59_800,
  });
  const search = group("search", { model: { kind: "closed", vus: 20, durationMs: 360_000, pacingMs: 100 }, iterations: 200 });

  it("says what a group ran, when it started, when it was measured from and how long", () => {
    expect(groupText(feed)).toBe("feed · open, 200 a second · starts 1:00 · measured from 1:15 · for 5m");
    expect(groupText(search)).toBe("search · closed, 20 users, 100 ms pacing · starts 0:00 · for 6m");
  });

  it("says a ramp by its top rate, one user as one, and a count of iterations", () => {
    const ramp = group("ramp", {
      model: {
        kind: "open",
        maxVus: 5,
        stages: [
          { durationMs: 30_000, from: 0, to: 40 },
          { durationMs: 78_000, from: 40, to: 40 },
        ],
      },
    });
    expect(groupText(ramp)).toBe("ramp · open, up to 40 a second · starts 0:00 · for 1m 48s");
    const till = group("till", { model: { kind: "closed", vus: 1, iterations: 1200 }, startAtMs: 5_000 });
    expect(groupText(till)).toBe("till · closed, 1 user · starts 0:05 · 1,200 iterations each");
  });

  it("adds what the record holds of its run: iterations, and errors when there are any", () => {
    const record = recordOf({
      groups: [feed, search],
      scenarios: [
        entry("Take the new prices", { group: "feed" }),
        entry("Read the menu", { group: "search", errors: 2 }),
        entry("Search the menu", { group: "search", errors: 1 }),
      ],
    });
    expect(groupRunText(record, feed)).toBe(`${groupText(feed)} · 59,800 iterations`);
    expect(groupRunText(record, search)).toBe(`${groupText(search)} · 200 iterations · 3 errors`);
  });
});

describe("the words of a load's periods", () => {
  it("says nothing of a load without periods", () => {
    expect(periodsText(recordOf({}), figures)).toBeUndefined();
    expect(periodsText(recordOf({ periods: [] }), figures)).toBeUndefined();
  });

  it("says the periods with their times, the baseline marked", () => {
    expect(periodsText(twoPeriods([]), figures)).toEqual({
      line: "Café alone 0:00-0:45 (baseline) · Under the feed 1:30-6:00",
      rows: [],
    });
  });

  it("compares each target with the baseline, the worst change first", () => {
    const record = twoPeriods([
      { key: "payOrder", before: 100, after: 110 },
      { key: "listMenu", before: 120, after: 480 },
      { key: "readOrder", before: 100, after: 1200 },
      { key: "listTables", before: 100, after: 90 },
    ]);
    expect(linesOf(record)).toEqual([
      "readOrder p95 100ms → 1200ms (×12) · Café alone → Under the feed",
      "listMenu p95 120ms → 480ms (×4.0) · Café alone → Under the feed",
      "payOrder p95 100ms → 110ms (×1.1) · Café alone → Under the feed",
      "listTables p95 100ms → 90ms (×0.9) · Café alone → Under the feed",
    ]);
    const [first] = periodsText(record, figures)?.rows ?? [];
    expect(first).toEqual({
      target: "operation",
      name: "readOrder",
      path: "Request · Café alone → Under the feed",
      change: "Café alone → Under the feed",
      figures: "p95 100ms → 1200ms (×12)",
      sideBySide: false,
      failures: [],
      others: [],
    });
  });

  it("lists a target past a period's bound first, then by change, and gives its failed bounds", () => {
    const failed = bound({ target: "operation", name: "payOrder", metric: "p99", period: UNDER, passed: false });
    const record = twoPeriods(
      [
        { key: "listMenu", before: 120, after: 480 },
        { key: "payOrder", before: 100, after: 101 },
      ],
      {
        thresholds: [
          bound({ target: "operation", name: "listMenu", period: UNDER }),
          failed,
          // A bound of the whole load is not a period's: it fails no row.
          bound({ target: "operation", name: "listMenu", passed: false }),
        ],
      }
    );
    expect(linesOf(record)).toEqual([
      "payOrder p99 100ms → 101ms (×1.0) · Café alone → Under the feed",
      "listMenu p95 120ms → 480ms (×4.0) · Café alone → Under the feed",
    ]);
    expect(periodsText(record, figures)?.rows.map((row) => row.failures)).toEqual([[failed], []]);
  });

  it("keeps a target past its bound among the rows shown, and counts the rest", () => {
    const record = twoPeriods(
      ["a", "b", "c", "d", "e", "f", "g"].map((key, at) => ({ key, before: 100, after: 100 + at * 100 })),
      { thresholds: [bound({ target: "operation", name: "a", period: UNDER, passed: false })] }
    );
    const cut = cutPeriodRows(periodsText(record, figures)?.rows ?? []);
    expect(PERIOD_ROWS_SHOWN).toBe(5);
    expect(cut.shown.map((row) => row.name)).toEqual(["a", "g", "f", "e", "d"]);
    expect(cut.more).toBe("… and 2 more");
    expect(cutPeriodRows([1, 2, 3, 4, 5])).toEqual({ shown: [1, 2, 3, 4, 5] });
  });

  it("says each period's figures with no baseline, comparing nothing, a target past a bound first", () => {
    const record = twoPeriods(
      [
        { key: "listMenu", before: 120, after: 480 },
        { key: "createOrder", before: 400, after: 600 },
      ],
      { baseline: false, thresholds: [bound({ target: "operation", name: "createOrder", period: UNDER, passed: false })] }
    );
    expect(periodsText(record, figures)?.line).toBe("Café alone 0:00-0:45 · Under the feed 1:30-6:00");
    expect(linesOf(record)).toEqual([
      "createOrder · Café alone p95 400ms · Under the feed p95 600ms",
      "listMenu · Café alone p95 120ms · Under the feed p95 480ms",
    ]);
    const [first] = periodsText(record, figures)?.rows ?? [];
    expect([first?.path, first?.change, first?.sideBySide]).toEqual(["Request", undefined, true]);
  });

  it("reads a target by the metric its bound is on: a failed period's, then a period's, then the load's", () => {
    const metricOf = (thresholds: LoadThresholdOutcome[]) =>
      periodsText(twoPeriods([{ key: "pay", before: 1, after: 2 }], { thresholds }), figures)?.rows[0]?.figures.split(" ")[0];
    const whole = bound({ target: "operation", name: "pay", metric: "max" });
    const held = bound({ target: "operation", name: "pay", metric: "p50", period: UNDER });
    const failed = bound({ target: "operation", name: "pay", metric: "p99", period: UNDER, passed: false });
    const errors = bound({ target: "operation", name: "pay", metric: "errorRate", period: UNDER, passed: false });
    expect([metricOf([]), metricOf([errors]), metricOf([whole]), metricOf([whole, held]), metricOf([whole, held, failed])]).toEqual([
      "p95",
      "p95",
      "max",
      "p50",
      "p99",
    ]);
  });

  const uri = "features/menu.feature";
  const id = (name: string) => `${uri}#${name}`;
  const step = (scenario: string): LoadSummaryRecord["steps"][number] => ({
    scenario,
    uri,
    index: 0,
    keyword: "When",
    text: "I read the menu",
    definition: "I read the menu",
    setUp: false,
    errors: 0,
    totalMs: 0,
    meanMs: 0,
    latency: took(10),
    operations: [],
  });
  const ran = (name: string, ms: number, errors = 0) => ({ id: id(name), latency: took(ms), errors });

  it("compares the whole run, steps and scenarios, with errors, what was not measured and further periods", () => {
    const record = recordOf({
      groups: [
        group("search", { model: { kind: "closed", vus: 1, durationMs: 360_000 } }),
        group("feed", { model: { kind: "closed", vus: 1, durationMs: 360_000 } }),
      ],
      scenarios: [entry("Read the menu", { uri, group: "search" }), entry("Take the new prices", { uri, group: "feed" })],
      steps: [step("Read the menu")],
      thresholds: [bound({ target: "run", period: UNDER })],
      periods: [
        period(ALONE, 0, 45_000, {
          baseline: true,
          scenarios: [ran("Read the menu", 100)],
          steps: [{ definition: "I read the menu", latency: took(80), errors: 0 }],
        }),
        period("Settling", 45_000, 90_000, {
          scenarios: [ran("Read the menu", 150)],
          steps: [{ definition: "I read the menu", latency: took(100), errors: 0 }],
        }),
        period(UNDER, 90_000, 360_000, {
          scenarios: [ran("Read the menu", 300, 2), ran("Take the new prices", 50)],
          steps: [{ definition: "I read the menu", latency: took(160), errors: 0 }],
        }),
      ],
    });
    expect(linesOf(record)).toEqual([
      // The whole run is its scenarios added: the slower one's time is its max.
      "Whole run p95 100ms → 300ms (×3.0) · errors 0 → 2 · Café alone → Under the feed",
      "p95 100ms → 150ms (×1.5) · Café alone → Settling",
      "Read the menu p95 100ms → 300ms (×3.0) · errors 0 → 2 · Café alone → Under the feed",
      "p95 100ms → 150ms (×1.5) · Café alone → Settling",
      "When I read the menu p95 80ms → 160ms (×2.0) · Café alone → Under the feed",
      "p95 80ms → 100ms (×1.3) · Café alone → Settling",
      "Take the new prices p95 not measured → not measured · Café alone → Settling",
      "p95 not measured → 50ms · Café alone → Under the feed",
    ]);
    const rows = periodsText(record, figures)?.rows ?? [];
    expect(rows.map((row) => row.path.split(" · ")[0])).toEqual([
      "Run",
      "Scenario in search",
      "Step in Read the menu",
      "Scenario in feed",
    ]);
    expect(rows[0]?.others).toEqual([{ path: "Café alone → Settling", figures: "p95 100ms → 150ms (×1.5)" }]);
  });

  it("names a definition that several steps ran by the definition", () => {
    const record = recordOf({
      steps: [step("Read the menu"), step("Order a coffee")],
      periods: [period(ALONE, 0, 45_000, { steps: [{ definition: "I read the menu", latency: took(80), errors: 0 }] })],
    });
    expect(periodsText(record, figures)?.rows.map((row) => [row.name, row.path])).toEqual([["I read the menu", "Step"]]);
  });

  it("names the file of two scenarios of one name, and says one period's errors", () => {
    const uris = ["features/bar.feature", "features/kitchen.feature"];
    const record = recordOf({
      scenarios: uris.map((file) => entry("Take an order", { uri: file })),
      periods: [
        period(ALONE, 0, 45_000, {
          scenarios: uris.map((file) => ({ id: `${file}#Take an order`, latency: took(20), errors: 1 })),
        }),
      ],
    });
    expect(linesOf(record)).toEqual([
      "Take an order (features/bar.feature) · Café alone p95 20ms, 1 error",
      "Take an order (features/kitchen.feature) · Café alone p95 20ms, 1 error",
    ]);
    expect(periodsText(record, figures)?.rows.map((row) => [row.name, row.file, row.path])).toEqual([
      ["Take an order", "features/bar.feature", "Scenario · features/bar.feature"],
      ["Take an order", "features/kitchen.feature", "Scenario · features/kitchen.feature"],
    ]);
  });

  it("says a baseline alone with nothing to compare it with, and leaves out what was due in no period", () => {
    const record = recordOf({
      scenarios: [entry("Read the menu", { uri }), entry("Never due", { uri })],
      periods: [period(ALONE, 0, 45_000, { baseline: true, scenarios: [ran("Read the menu", 100)] })],
    });
    expect(linesOf(record)).toEqual(["Read the menu p95 100ms"]);
    expect(periodsText(record, figures)?.rows[0]?.path).toBe("Scenario");
  });
});

describe("latency without a schedule", () => {
  const group = (name: string, model: LoadSummaryGroup["model"]): LoadSummaryGroup => ({
    name,
    model,
    startAtMs: 0,
    warmUpMs: 0,
    startMs: 0,
    endMs: 1000,
    scenarios: [],
    iterations: 1,
  });
  const unpaced = { kind: "closed", vus: 1, iterations: 1 } as const;
  const paced = { kind: "closed", vus: 1, iterations: 1, pacingMs: 100 } as const;
  const why = "is service time: a closed model without pacing has no schedule (see one suite, two modes).";

  it("is said of the closed groups without pacing, by name when others have a schedule", () => {
    expect(serviceTimeText([group("feed", paced)])).toBeUndefined();
    expect(serviceTimeText([group("search", unpaced)])).toEqual({ line: `Latency ${why}`, every: true });
    expect(serviceTimeText([group("a", unpaced), group("b", paced), group("c", unpaced), group("d", unpaced)])).toEqual({
      line: `Latency of a, c and d ${why}`,
      every: false,
    });
  });
});

describe("a teardown that failed", () => {
  const session = { kind: "fixture", name: "session", scope: "vu", error: "gone" } as const;
  const till = { kind: "fixture", name: "till", scope: "worker", error: "stuck" } as const;

  it("says the fixture, its scope, how many users or workers, and that the figures are whole", () => {
    expect(teardownText({ ...session, count: 200 })).toBe('Teardown failed · fixture "session" (vu) · 200 users · the figures are complete');
    expect(teardownText({ ...session, count: 1 })).toContain('(vu) · 1 user ·');
    expect(teardownText({ ...till, count: 2 })).toBe('Teardown failed · fixture "till" (worker) · 2 workers · the figures are complete');
    expect(teardownText({ ...till, count: 1 })).toContain("(worker) · 1 worker ·");
    expect(teardownText({ ...till, scope: "feature", count: 1 })).toContain("(feature) · 1 worker ·");
    expect(teardownText({ ...session, count: 1200 })).toContain("1,200 users");
  });

  it("says a tear-down timed out after the grace, and what it was still running when that is known (D-228)", () => {
    const db = { kind: "fixture", name: "db" } as const;
    expect(teardownTimeoutError(30_000, db)).toBe('the tear-down was still running fixture "db" when the 30 s grace ran out');
    expect(teardownTimeoutError(5000, { kind: "hook", name: "close the till" })).toBe(
      'the tear-down was still running hook "close the till" when the 5 s grace ran out'
    );
    expect(teardownTimeoutError(90_000)).toBe("the tear-down was still running when the 1m 30s grace ran out");
    const timedOut = { kind: "timeout", graceMs: 30_000, during: db, error: teardownTimeoutError(30_000, db) } as const;
    expect(teardownText({ ...timedOut, count: 2 })).toBe(
      'Teardown timed out after the 30 s grace · fixture "db" · 2 workers · the figures are complete'
    );
    const { during: _, ...unknown } = timedOut;
    expect(teardownText({ ...unknown, graceMs: 5000, count: 1 }, { figuresComplete: false })).toBe(
      "Teardown timed out after the 5 s grace · 1 worker"
    );
  });

  it("names no workers or users for what the whole run does once", () => {
    expect(teardownText({ ...till, scope: "run", count: 1 })).toBe('Teardown failed · fixture "till" (run) · the figures are complete');
    expect(teardownText({ kind: "hook", name: "lock up", hook: "afterRun", error: "gone", count: 1 })).toBe(
      'Teardown failed · hook "lock up" · the figures are complete'
    );
  });

  it("takes a hook's unit from its kind, not from its name", () => {
    expect(teardownText({ kind: "hook", name: "AfterRun", hook: "afterAll", error: "gone", count: 2 })).toContain("· 2 workers ·");
    expect(teardownText({ kind: "hook", name: "close the till", hook: "afterFeature", error: "gone", count: 1 })).toContain("· 1 worker ·");
  });

  it("says a hook by its name, counted in workers", () => {
    expect(teardownText({ kind: "hook", name: "AfterAll", hook: "afterAll", error: "gone", count: 2 })).toBe(
      'Teardown failed · hook "AfterAll" · 2 workers · the figures are complete'
    );
  });

  it("adds the smoke pass when it failed too, or says it alone", () => {
    expect(teardownText({ ...session, count: 4, smokePass: true })).toBe(
      'Teardown failed · fixture "session" (vu) · 4 users · and the smoke pass · the figures are complete'
    );
    expect(teardownText({ ...session, count: 0, smokePass: true })).toBe(
      'Teardown failed · fixture "session" (vu) · the smoke pass only · the figures are complete'
    );
  });

  it("says which worker ended as it tore down", () => {
    expect(teardownText({ kind: "worker", worker: 2, error: "gone", count: 1 })).toBe(
      "Teardown failed · worker 2 · the figures are complete"
    );
  });

  it("claims no complete figures where they are not", () => {
    expect(teardownText({ ...session, count: 0, smokePass: true }, { figuresComplete: false })).toBe(
      'Teardown failed · fixture "session" (vu) · the smoke pass only'
    );
  });
});

describe("what is said of a load's own processes falling behind", () => {
  it("says of those that ran iterations that the latencies include their queueing", () => {
    expect(generatorBottleneckText({ loopDelayP99Ms: 90.4, overloadedWindows: 5 })).toBe(
      "The load generator may have been the bottleneck: its event loop was held up by 90 ms (p99) for 5 s, so the latencies include its own queueing; fewer virtual users, or more workers, would measure the target more truly."
    );
  });

  it("says of the main process what lags, and nothing of the latencies", () => {
    expect(mainProcessLagText({ loopDelayP99Ms: 84 })).toBe(
      "The main process fell behind merging the workers' figures (loop delay p99 84 ms); the live line and the stop checks may lag."
    );
  });
});

describe("what is said of a load that kept assertion records", () => {
  it("says it of every iteration, and nothing of a load that kept the smoke pass's alone", () => {
    expect(assertionRecordsText({ assertionRecords: "all" })).toBe(
      "Assertion records were kept in every iteration: latencies include their cost."
    );
    expect(assertionRecordsText({})).toBeUndefined();
  });
});

describe("what a load's grace left behind (D-228)", () => {
  const inLoad = (worker: number) => ({ worker, during: "load" as const });
  const inTeardown = (worker: number) => ({ worker, during: "teardown" as const });

  it("says how many iterations it abandoned, with the grace the load had", () => {
    expect(abandonedText({ abandoned: 1, graceMs: 30_000, endedWorkers: [] })).toBe(
      "1 iteration was still running when the 30 s grace ran out, and was abandoned."
    );
    expect(abandonedText({ abandoned: 3, graceMs: 5000, endedWorkers: [] })).toBe(
      "3 iterations were still running when the 5 s grace ran out, and were abandoned."
    );
    expect(abandonedText({ abandoned: 0, graceMs: 30_000, endedWorkers: [] })).toBeUndefined();
  });

  it("says at least, when a worker the grace ended during the load had some running, as its last window saw them", () => {
    expect(abandonedText({ abandoned: 1, graceMs: 30_000, endedWorkers: [inLoad(2)] })).toBe(
      "At least 1 iteration was still running when the 30 s grace ran out, and was abandoned."
    );
    expect(abandonedText({ abandoned: 4, graceMs: 30_000, endedWorkers: [inLoad(1), inTeardown(2)] })).toBe(
      "At least 4 iterations were still running when the 30 s grace ran out, and were abandoned."
    );
    // A worker ended in its tear-down had sent its figures: its count is exact.
    expect(abandonedText({ abandoned: 2, graceMs: 30_000, endedWorkers: [inTeardown(2)] })).toBe(
      "2 iterations were still running when the 30 s grace ran out, and were abandoned."
    );
  });

  it("names the workers the grace ended, whose tear-down did not finish", () => {
    expect(endedWorkersText({ graceMs: 30_000, endedWorkers: [inTeardown(2)] })).toBe(
      "Worker 2 was ended after the 30 s grace; its teardown did not finish."
    );
    expect(endedWorkersText({ graceMs: 10_000, endedWorkers: [inTeardown(1), inTeardown(3)] })).toBe(
      "Workers 1 and 3 were ended after the 10 s grace; their teardowns did not finish."
    );
    expect(endedWorkersText({ graceMs: 30_000, endedWorkers: [inTeardown(1), inTeardown(2), inTeardown(4)] })).toBe(
      "Workers 1, 2 and 4 were ended after the 30 s grace; their teardowns did not finish."
    );
    expect(endedWorkersText({ graceMs: 30_000, endedWorkers: [] })).toBeUndefined();
  });

  it("says the figures are complete unless a worker was lost or ended during the load", () => {
    expect(figuresComplete({ endedWorkers: [] })).toBe(true);
    expect(figuresComplete({ endedWorkers: [inTeardown(2)] })).toBe(true);
    expect(figuresComplete({ endedWorkers: [inTeardown(1), inLoad(2)] })).toBe(false);
    expect(figuresComplete({ endedWorkers: [], stoppedBy: { worker: 2, error: "it ended" } })).toBe(false);
    expect(figuresComplete({ endedWorkers: [], stoppedBy: { limit: "duration", durationMs: 1000 } })).toBe(true);
  });

  it("says a worker ended with iterations still running lost its figures since its last report, and never ran its teardown", () => {
    expect(endedWorkersText({ graceMs: 30_000, endedWorkers: [inLoad(2)] })).toBe(
      "Worker 2 was ended after the 30 s grace with iterations still running: its figures since its last report are lost, and its teardown did not run."
    );
    expect(endedWorkersText({ graceMs: 5000, endedWorkers: [inLoad(1), inLoad(3)] })).toBe(
      "Workers 1 and 3 were ended after the 5 s grace with iterations still running: their figures since their last reports are lost, and their teardowns did not run."
    );
  });

  it("words a mixed set apart, those ended with iterations running first", () => {
    expect(endedWorkersText({ graceMs: 30_000, endedWorkers: [inTeardown(1), inLoad(2)] })).toBe(
      "Worker 2 was ended after the 30 s grace with iterations still running: its figures since its last report are lost, and its teardown did not run. " +
        "Worker 1 was ended after the 30 s grace; its teardown did not finish."
    );
    expect(endedWorkersText({ graceMs: 10_000, endedWorkers: [inLoad(1), inTeardown(2), inLoad(4), inTeardown(5)] })).toBe(
      "Workers 1 and 4 were ended after the 10 s grace with iterations still running: their figures since their last reports are lost, and their teardowns did not run. " +
        "Workers 2 and 5 were ended after the 10 s grace; their teardowns did not finish."
    );
    // Only the ones with iterations running make the count a lower bound.
    expect(abandonedText({ abandoned: 2, graceMs: 30_000, endedWorkers: [inTeardown(1), inLoad(2)] })).toMatch(/^At least 2 /u);
  });

});
