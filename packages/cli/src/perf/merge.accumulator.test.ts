// The figures kept live by the main process (PF26) against adding each delta to the whole as JSON, which is the plain
// statement of what a merge is: over random deltas, both must give the same figures, in the same order.
import { describe, expect, it } from "vitest";

import { bucketOf, LatencyHistogram, type LatencyHistogramJSON } from "./histogram";
import { loadScenarioId } from "./load-runtime";
import {
  inStepOrder,
  type BucketParts,
  type LoadFigures,
  type OperationFigures,
  type PeriodFigures,
  type ScenarioFigures,
  type StepFigures,
} from "./measurements";
import { EMPTY_FIGURES, FiguresAccumulator } from "./merge";

const idOf = (entry: { readonly scenario: string; readonly uri?: string }): string =>
  loadScenarioId({ uri: entry.uri, fullName: entry.scenario });

// The reference: nothing kept between two merges but the JSON.
const histograms = (a: LatencyHistogramJSON, b: LatencyHistogramJSON): LatencyHistogramJSON =>
  LatencyHistogram.fromJSON(a).merge(LatencyHistogram.fromJSON(b)).toJSON();

const counts = (a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): Record<string, number> => {
  const sum: Record<string, number> = { ...a };
  for (const [key, count] of Object.entries(b)) sum[key] = (sum[key] ?? 0) + count;
  return sum;
};

function byKey<T>(a: readonly T[], b: readonly T[], key: (entry: T) => string, join: (one: T, other: T) => T): T[] {
  const merged = new Map<string, T>(a.map((entry) => [key(entry), entry]));
  for (const entry of b) {
    const known = merged.get(key(entry));
    merged.set(key(entry), known === undefined ? entry : join(known, entry));
  }
  return [...merged.values()];
}

const partsOf = (a: StepFigures["bucketParts"], b: StepFigures["bucketParts"]): Record<string, BucketParts> | undefined => {
  if (a === undefined || b === undefined) return a ?? b;
  const merged: Record<string, BucketParts> = { ...a };
  for (const [bucket, parts] of Object.entries(b)) {
    const known = merged[bucket];
    merged[bucket] = known
      ? {
          operations: counts(known.operations, parts.operations),
          outsideMs: known.outsideMs + parts.outsideMs,
          stepMs: known.stepMs + parts.stepMs,
        }
      : parts;
  }
  return merged;
};

const scenario = (one: ScenarioFigures, other: ScenarioFigures): ScenarioFigures => ({
  ...one,
  latency: histograms(one.latency, other.latency),
  service: histograms(one.service, other.service),
  errors: one.errors + other.errors,
  late: one.late + other.late,
});

const step = (one: StepFigures, other: StepFigures): StepFigures => {
  const latency = histograms(one.latency, other.latency);
  const totalMs = one.totalMs + other.totalMs;
  const parts = partsOf(one.bucketParts, other.bucketParts);
  return {
    ...one,
    latency,
    totalMs,
    meanMs: latency.count > 0 ? totalMs / latency.count : 0,
    operations: byKey(one.operations, other.operations, (call) => call.key, (x, y) => ({
      key: x.key,
      count: x.count + y.count,
      totalMs: x.totalMs + y.totalMs,
    })),
    ...(parts ? { bucketParts: parts } : {}),
    errors: one.errors + other.errors,
  };
};

const operation = (one: OperationFigures, other: OperationFigures): OperationFigures => ({
  key: one.key,
  latency: histograms(one.latency, other.latency),
  outcomes: counts(one.outcomes, other.outcomes),
});

const tally = <T extends { readonly latency: LatencyHistogramJSON; readonly errors: number }>(one: T, other: T): T => ({
  ...one,
  latency: histograms(one.latency, other.latency),
  errors: one.errors + other.errors,
});

const period = (one: PeriodFigures, other: PeriodFigures): PeriodFigures => ({
  name: one.name,
  scenarios: byKey(one.scenarios, other.scenarios, idOf, tally),
  steps: byKey(one.steps, other.steps, (entry) => entry.definition, tally),
  operations: byKey(one.operations, other.operations, (entry) => entry.key, tally),
  dropped: one.dropped + other.dropped,
});

const reference = (a: LoadFigures, b: LoadFigures): LoadFigures => ({
  scenarios: byKey(a.scenarios, b.scenarios, idOf, scenario),
  steps: inStepOrder(byKey(a.steps, b.steps, (entry) => `${idOf(entry)}\u0000${entry.index}`, step), (entry) => entry),
  operations: byKey(a.operations, b.operations, (entry) => entry.key, operation),
  errors: counts(a.errors, b.errors),
  unattributed: a.unattributed + b.unattributed,
  ...(a.periods || b.periods ? { periods: byKey(a.periods ?? [], b.periods ?? [], (entry) => entry.name, period) } : {}),
});

/** A small seeded generator (mulberry32), so a failure is the same every time. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

function deltas(seed: number, count: number): LoadFigures[] {
  const next = random(seed);
  const int = (below: number) => Math.floor(next() * below);
  const chance = () => next() < 0.5;
  /** Some of `from`, in any order. */
  const some = <T>(from: readonly T[]): T[] => from.filter(chance).sort(() => next() - 0.5);
  const histogram = (): LatencyHistogramJSON => {
    const each = new LatencyHistogram();
    for (let n = int(5); n > 0; n -= 1) each.record(next() * 2000);
    return each.toJSON();
  };
  const scenarios = [
    { scenario: "Order a tea" },
    { scenario: "Order a tea", uri: "features/cafe.feature" },
    { scenario: "Order a tea", uri: "features/terrace.feature" },
    { scenario: "Pay the bill", uri: "features/cafe.feature" },
  ];
  const operations = ["createOrder", "payOrder", "readMenu"];
  const tallies = () => ({ latency: histogram(), errors: int(3) });
  return Array.from({ length: count }, (): LoadFigures => ({
    scenarios: some(scenarios).map((each) => ({ ...each, latency: histogram(), service: histogram(), errors: int(3), late: int(3) })),
    steps: inStepOrder(
      some(scenarios.flatMap((each) => [0, 1, 2].map((index) => ({ ...each, index })))),
      (entry) => entry
    ).map((each) => {
      const latency = histogram();
      const bucketParts = Object.fromEntries(
        some([5, 80, 900]).map((ms) => [
          String(bucketOf(ms)),
          { operations: Object.fromEntries(some(operations).map((key) => [key, next() * 10])), outsideMs: next() * 10, stepMs: next() * 20 },
        ])
      );
      return {
        ...each,
        keyword: "When",
        text: `step ${each.index}`,
        ...(each.index === 1 ? { definition: "I order a {word}" } : {}),
        setUp: each.index === 2,
        latency,
        totalMs: latency.sum,
        meanMs: latency.count > 0 ? latency.sum / latency.count : 0,
        operations: some(operations).map((key) => ({ key, count: 1 + int(3), totalMs: next() * 100 })),
        ...(Object.keys(bucketParts).length > 0 ? { bucketParts } : {}),
        errors: int(3),
      };
    }),
    operations: some(operations).map((key) => ({
      key,
      latency: histogram(),
      outcomes: Object.fromEntries(some(["201", "500", "TimeoutError", "AbortError"]).map((status) => [status, 1 + int(3)])),
    })),
    errors: Object.fromEntries(some(["first: Error: #", "second: Error: #", "third: Error: #"]).map((group) => [group, 1 + int(3)])),
    unattributed: int(3),
    ...(chance()
      ? {
          periods: some(["quiet", "busy"]).map((name) => ({
            name,
            scenarios: some(scenarios).map((each) => ({ ...each, ...tallies() })),
            steps: some(["I order a {word}", "I pay"]).map((definition) => ({ definition, ...tallies() })),
            operations: some(operations).map((key) => ({ key, ...tallies() })),
            dropped: int(3),
          })),
        }
      : {}),
  }));
}

/** The order of every record's keys, which a reader of the figures lists them in. */
const keyOrders = (figures: LoadFigures) => [
  Object.keys(figures.errors),
  ...figures.operations.map((each) => Object.keys(each.outcomes)),
  ...figures.steps.map((each) => Object.keys(each.bucketParts ?? {})),
];

describe("figures accumulated in place", () => {
  it("are those of merging every delta as JSON, after each one", () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const accumulator = new FiguresAccumulator();
      let expected: LoadFigures = EMPTY_FIGURES;
      for (const delta of deltas(seed, 12)) {
        expected = reference(expected, delta);
        const actual = accumulator.add(delta).figures();
        expect(actual, `seed ${seed}`).toStrictEqual(expected);
        expect(keyOrders(actual), `seed ${seed}`).toStrictEqual(keyOrders(expected));
      }
    }
  });

  it("start with nothing, and change neither a delta nor what was read before", () => {
    const accumulator = new FiguresAccumulator();
    expect(accumulator.figures()).toStrictEqual(EMPTY_FIGURES);
    const [first, second] = deltas(7, 2) as [LoadFigures, LoadFigures];
    const copies = [structuredClone(first), structuredClone(second)];
    const read = accumulator.add(first).figures();
    const asRead = structuredClone(read);
    accumulator.add(second).figures();
    expect([first, second]).toStrictEqual(copies);
    expect(read).toStrictEqual(asRead);
  });
});
