// A load-summary record for tests, built from latencies the way `autometa perf` buckets them.
import type { Envelope } from "@cucumber/messages";
import type { LoadHistogram, LoadSummaryRecord } from "@autometa/messages";

import { LOAD_SUMMARY_MEDIA_TYPE } from "../app/media-types.js";

export const SCALE = { floorMs: 0.001, growth: 1.0201, bucketsPerBar: 12 } as const;

/** The bucket a value falls in, on the record's scale. */
export const bucketOf = (value: number): number =>
  Math.floor(Math.log(Math.max(value, SCALE.floorMs) / SCALE.floorMs) / Math.log(SCALE.growth));

/** A histogram of these values, on the record's scale: counts from the first bucket that holds one to the last. */
export function histogramOf(values: readonly number[]): LoadHistogram {
  if (values.length === 0) return { count: 0, sum: 0, counts: [] };
  const indices = values.map(bucketOf);
  const offset = Math.min(...indices);
  const counts = new Array<number>(Math.max(...indices) - offset + 1).fill(0);
  for (const index of indices) counts[index - offset] = (counts[index - offset] as number) + 1;
  return {
    count: values.length,
    sum: values.reduce((sum, value) => sum + value, 0),
    min: Math.min(...values),
    max: Math.max(...values),
    offset,
    counts,
  };
}

/** `n` values from `low` to `high`, evenly spread. */
export const spread = (n: number, low: number, high: number): number[] =>
  Array.from({ length: n }, (_, at) => low + ((high - low) * at) / Math.max(1, n - 1));

type Group = LoadSummaryRecord["groups"][number];

/** A group of the café load, by default the one group a load with one model is. */
export function groupOf(model: Group["model"], overrides: Partial<Group> = {}): Group {
  return {
    name: "default",
    model,
    startAtMs: 0,
    warmUpMs: 0,
    startMs: 0,
    endMs: 60_000,
    scenarios: ["Order a coffee", "Read the menu"],
    iterations: 200,
    ...overrides,
  };
}

/**
 * A load of the café: "Order a coffee" orders (createOrder, payOrder) then polls until the order is ready (getOrder,
 * mostly waiting), "Read the menu" reads it. The step threshold on the poll fails; the operation thresholds pass.
 */
export function cafeLoad(overrides: Partial<LoadSummaryRecord> = {}): LoadSummaryRecord {
  const order = spread(100, 300, 500);
  const poll = spread(100, 400, 1600);
  return {
    version: 1,
    environment: "load",
    targets: ["http://127.0.0.1:4000"],
    seed: 1,
    workers: 1,
    groups: [groupOf({ kind: "closed", vus: 5, iterations: 200 })],
    wallMs: 60_000,
    iterations: 200,
    stopped: false,
    abandoned: 0,
    graceMs: 30_000,
    endedWorkers: [],
    histogram: SCALE,
    scenarios: [
      {
        scenario: "Order a coffee",
        group: "default",
        share: 0.5,
        latency: histogramOf(order.map((value, at) => value + (poll[at] as number) + 5)),
        service: histogramOf(order.map((value, at) => value + (poll[at] as number))),
        errors: 0,
        late: 0,
      },
      {
        scenario: "Read the menu",
        group: "default",
        share: 0.5,
        latency: histogramOf(spread(100, 40, 120)),
        service: histogramOf(spread(100, 38, 118)),
        errors: 2,
        late: 0,
      },
    ],
    steps: [
      {
        scenario: "Order a coffee",
        index: 0,
        keyword: "When",
        text: "I order an espresso",
        definition: "I order an espresso",
        setUp: false,
        latency: histogramOf(order),
        totalMs: order.reduce((a, b) => a + b, 0),
        meanMs: 400,
        operations: [
          { key: "createOrder", count: 100, totalMs: 28_000 },
          { key: "payOrder", count: 100, totalMs: 9_000 },
        ],
        errors: 0,
      },
      {
        scenario: "Order a coffee",
        index: 1,
        keyword: "Then",
        text: "the order is ready within 3 minutes",
        definition: "the order is ready within {int} minutes",
        setUp: false,
        latency: histogramOf(poll),
        totalMs: poll.reduce((a, b) => a + b, 0),
        meanMs: 1000,
        operations: [{ key: "getOrder", count: 400, totalMs: 20_000 }],
        errors: 0,
      },
      {
        scenario: "Read the menu",
        index: 0,
        keyword: "When",
        text: "I read the menu",
        definition: "I read the menu",
        setUp: false,
        latency: histogramOf(spread(100, 38, 118)),
        totalMs: 7800,
        meanMs: 78,
        operations: [{ key: "listMenu", count: 100, totalMs: 7000 }],
        errors: 2,
      },
    ],
    operations: [
      { key: "createOrder", latency: histogramOf(spread(100, 200, 360)), outcomes: { "201": 100 } },
      { key: "payOrder", latency: histogramOf(spread(100, 60, 120)), outcomes: { "200": 100 } },
      { key: "getOrder", latency: histogramOf(spread(400, 30, 70)), outcomes: { "200": 400 } },
      { key: "listMenu", latency: histogramOf(spread(100, 40, 100)), outcomes: { "200": 98, "500": 2 } },
    ],
    errors: { "Read the menu › When I read the menu: HTTP 500": 2 },
    unattributed: 0,
    thresholds: [
      { target: "run", metric: "errorRate", bound: "< 5%", comparison: "<", figure: 0.05, measured: 0.01, passed: true },
      { target: "scenario", name: "Order a coffee", metric: "p95", bound: "< 2.5s", comparison: "<", figure: 2500, measured: 2050, passed: true },
      {
        target: "step",
        name: "the order is ready within {int} minutes",
        metric: "p95",
        bound: "< 1s",
        comparison: "<",
        figure: 1000,
        measured: 1550,
        passed: false,
      },
      { target: "operation", name: "getOrder", metric: "p95", bound: "< 400ms", comparison: "<", figure: 400, measured: 68, passed: true },
    ],
    ...overrides,
  };
}

/** A stream of a load with no scenario of its own: the run started, the summary attached, the run finished. */
export function loadOnlyEnvelopes(record: LoadSummaryRecord, success = true): Envelope[] {
  return [
    { meta: { protocolVersion: "27.0.0", implementation: { name: "autometa", version: "1.0.0" }, runtime: { name: "node" }, os: { name: "darwin" }, cpu: { name: "arm64" } } },
    { testRunStarted: { id: "run-1", timestamp: { seconds: 1_700_000_000, nanos: 0 } } },
    {
      attachment: {
        testRunStartedId: "run-1",
        mediaType: LOAD_SUMMARY_MEDIA_TYPE,
        body: JSON.stringify(record),
        contentEncoding: "IDENTITY",
      },
    },
    { testRunFinished: { testRunStartedId: "run-1", success, timestamp: { seconds: 1_700_000_060, nanos: 0 } } },
  ] as Envelope[];
}

/** One run of a step: how long it took, and how long each operation's calls took in it. */
export interface StepRun {
  readonly ms: number;
  readonly operations: Readonly<Record<string, number>>;
}

/**
 * A step's figures from its runs, as `autometa perf` keeps them (D-216, D-217): the histogram, the calls by operation,
 * per chart bar what the runs in it spent their time on, and the exact parts of its typical runs (p40 to p60) and its
 * slow ones (past p95, or past `bound` when one is given).
 */
export function stepFiguresOf(
  runs: readonly StepRun[],
  bound?: { readonly text: string; readonly figure: number }
): Pick<LoadSummaryRecord["steps"][number], "latency" | "totalMs" | "meanMs" | "operations" | "parts" | "bands"> {
  const calls = new Map<string, { count: number; totalMs: number }>();
  for (const run of runs) {
    for (const [key, ms] of Object.entries(run.operations)) {
      const call = calls.get(key) ?? { count: 0, totalMs: 0 };
      calls.set(key, { count: call.count + 1, totalMs: call.totalMs + ms });
    }
  }
  const keys = [...calls.keys()];
  /** A run's parts in the record's order: each operation, then other requests (none here), then outside. */
  const rowOf = (run: StepRun): number[] => {
    const inCalls = Object.values(run.operations).reduce((sum, ms) => sum + ms, 0);
    return [...keys.map((key) => run.operations[key] ?? 0), 0, Math.max(0, run.ms - inCalls)];
  };
  const add = (into: number[], row: readonly number[]): number[] => row.map((ms, at) => (into[at] ?? 0) + ms);
  const bars = new Map<number, number[]>();
  for (const run of runs) {
    const bar = Math.floor(bucketOf(run.ms) / SCALE.bucketsPerBar);
    bars.set(bar, add(bars.get(bar) ?? [], rowOf(run)));
  }
  const sorted = [...runs].sort((a, b) => a.ms - b.ms);
  const rankBucket = (p: number): number => bucketOf((sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] as StepRun).ms);
  const band = (name: string, inBand: (run: StepRun) => boolean, extra: { bound?: string } = {}) => {
    const chosen = runs.filter(inBand);
    if (chosen.length === 0) return [];
    const sum = chosen.reduce((into, run) => add(into, rowOf(run)), [] as number[]);
    const means = sum.map((ms) => ms / chosen.length);
    return [
      {
        band: name,
        ...extra,
        iterations: chosen.length,
        meanMs: chosen.reduce((total, run) => total + run.ms, 0) / chosen.length,
        operations: means.slice(0, keys.length),
        otherMs: means[keys.length] as number,
        outsideMs: means[keys.length + 1] as number,
      },
    ];
  };
  const totalMs = runs.reduce((sum, run) => sum + run.ms, 0);
  const first = Math.min(...bars.keys());
  const last = Math.max(...bars.keys());
  return {
    latency: histogramOf(runs.map((run) => run.ms)),
    totalMs,
    meanMs: runs.length > 0 ? totalMs / runs.length : 0,
    operations: [...calls].map(([key, call]) => ({ key, ...call })),
    ...(runs.length > 0
      ? {
          parts: { offset: first, bars: Array.from({ length: last - first + 1 }, (_, at) => bars.get(first + at) ?? []) },
          bands: [
            ...band("p40-p60", (run) => bucketOf(run.ms) >= rankBucket(40) && bucketOf(run.ms) <= rankBucket(60)),
            ...(bound
              ? band("over-bound", (run) => SCALE.floorMs * SCALE.growth ** (bucketOf(run.ms) + 1) > bound.figure, {
                  bound: bound.text,
                })
              : band("past-p95", (run) => bucketOf(run.ms) >= rankBucket(95))),
          ],
        }
      : {}),
  };
}
