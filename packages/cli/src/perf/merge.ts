/**
 * Figures from several places as one (design performance-mode PF26): each worker sends what it measured since its last
 * send, and the main process adds it to the run's totals. Histograms merge by adding counts, so nothing is lost.
 */
import { LatencyHistogram, type LatencyHistogramJSON } from "./histogram";
import type { LoadFigures, OperationFigures, ScenarioFigures, StepFigures, StepOperationFigures } from "./measurements";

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

const step = (one: StepFigures, other: StepFigures): StepFigures => {
  const latency = histograms(one.latency, other.latency);
  const totalMs = one.totalMs + other.totalMs;
  return {
    ...one,
    latency,
    totalMs,
    meanMs: latency.count > 0 ? totalMs / latency.count : 0,
    operations: stepCalls(one.operations, other.operations),
    errors: one.errors + other.errors,
  };
};

const operation = (one: OperationFigures, other: OperationFigures): OperationFigures => ({
  key: one.key,
  latency: histograms(one.latency, other.latency),
  outcomes: counts(one.outcomes, other.outcomes),
});

/** `a` and `b` as one: what either measured, added. Neither is changed. */
export function mergeFigures(a: LoadFigures, b: LoadFigures): LoadFigures {
  return {
    scenarios: byKey(a.scenarios, b.scenarios, (entry) => entry.scenario, scenario),
    steps: byKey(a.steps, b.steps, (entry) => `${entry.scenario}\u0000${entry.index}`, step).sort((x, y) =>
      x.scenario === y.scenario ? x.index - y.index : 0
    ),
    operations: byKey(a.operations, b.operations, (entry) => entry.key, operation),
    errors: counts(a.errors, b.errors),
    unattributed: a.unattributed + b.unattributed,
  };
}
