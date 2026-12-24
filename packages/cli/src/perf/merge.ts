/**
 * Figures from several places as one (design performance-mode PF26): each worker sends what it measured since its last
 * send, and the main process adds it to the run's totals. Histograms merge by adding counts, so nothing is lost.
 */
import { LatencyHistogram, type LatencyHistogramJSON } from "./histogram";
import {
  inStepOrder,
  type BucketParts,
  type LoadFigures,
  type OperationFigures,
  type PeriodFigures,
  type ScenarioFigures,
  type StepFigures,
  type StepOperationFigures,
} from "./measurements";
import { loadScenarioId } from "./load-runtime";

/** Which scenario figures belong to: its feature's file and full name (D-196 identity). */
const idOf = (entry: { readonly scenario: string; readonly uri?: string }): string =>
  loadScenarioId({ uri: entry.uri, fullName: entry.scenario });

/** Figures with nothing in them: where a merge starts. */

export const EMPTY_FIGURES: LoadFigures = { scenarios: [], steps: [], operations: [], errors: {}, unattributed: 0 };

const histograms = (a: LatencyHistogramJSON, b: LatencyHistogramJSON): LatencyHistogramJSON =>
  LatencyHistogram.fromJSON(a).merge(LatencyHistogram.fromJSON(b)).toJSON();

const counts = (a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): Record<string, number> => {
  const sum: Record<string, number> = { ...a };
  for (const [key, count] of Object.entries(b)) sum[key] = (sum[key] ?? 0) + count;
  return sum;
};

/** Merges keyed entries, keeping the order each key was first seen in. */
function byKey<T>(a: readonly T[], b: readonly T[], key: (entry: T) => string, join: (one: T, other: T) => T): T[] {
  const merged = new Map<string, T>(a.map((entry) => [key(entry), entry]));
  for (const entry of b) {
    const known = merged.get(key(entry));
    merged.set(key(entry), known === undefined ? entry : join(known, entry));
  }
  return [...merged.values()];
}

const stepCalls = (a: readonly StepOperationFigures[], b: readonly StepOperationFigures[]): StepOperationFigures[] =>
  byKey(a, b, (call) => call.key, (one, other) => ({ key: one.key, count: one.count + other.count, totalMs: one.totalMs + other.totalMs }));

const scenario = (one: ScenarioFigures, other: ScenarioFigures): ScenarioFigures => ({
  ...one,
  latency: histograms(one.latency, other.latency),
  service: histograms(one.service, other.service),
  errors: one.errors + other.errors,
  late: one.late + other.late,
});

/** Two steps' bucket parts as one: each bucket's part times added. */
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
  return Object.fromEntries(Object.entries(merged).sort(([x], [y]) => Number(x) - Number(y)));
};

const step = (one: StepFigures, other: StepFigures): StepFigures => {
  const latency = histograms(one.latency, other.latency);
  const totalMs = one.totalMs + other.totalMs;
  return {
    ...one,
    latency,
    totalMs,
    meanMs: latency.count > 0 ? totalMs / latency.count : 0,
    operations: stepCalls(one.operations, other.operations),
    ...withParts(partsOf(one.bucketParts, other.bucketParts)),
    errors: one.errors + other.errors,
  };
};

const withParts = (parts: Record<string, BucketParts> | undefined): { bucketParts?: Record<string, BucketParts> } =>
  parts === undefined ? {} : { bucketParts: parts };

const operation = (one: OperationFigures, other: OperationFigures): OperationFigures => ({
  key: one.key,
  latency: histograms(one.latency, other.latency),
  outcomes: counts(one.outcomes, other.outcomes),
});

/** A period's entry of two workers as one: its latencies and its errors added. */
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

/** `a` and `b` as one: what either measured, added. Neither is changed. */
export function mergeFigures(a: LoadFigures, b: LoadFigures): LoadFigures {
  return {
    scenarios: byKey(a.scenarios, b.scenarios, idOf, scenario),
    steps: inStepOrder(byKey(a.steps, b.steps, (entry) => `${idOf(entry)}\u0000${entry.index}`, step), (entry) => entry),
    operations: byKey(a.operations, b.operations, (entry) => entry.key, operation),
    errors: counts(a.errors, b.errors),
    unattributed: a.unattributed + b.unattributed,
    ...(a.periods || b.periods ? { periods: byKey(a.periods ?? [], b.periods ?? [], (entry) => entry.name, period) } : {}),
  };
}
