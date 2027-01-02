import { perfMetricKind } from "@autometa/config";
import type {
  LoadExemplar,
  LoadStepBand,
  LoadSummaryModel,
  LoadSummaryPeriod,
  LoadSummaryRecord,
  LoadThresholdOutcome,
} from "@autometa/messages";

import { pickExemplars } from "./exemplars";
import { bucketOf, HISTOGRAM_SCALE, LatencyHistogram, type LatencyHistogramJSON } from "./histogram";
import type { BucketParts, PeriodFigures, StepFigures } from "./measurements";
import { loadScenarioId } from "./load-runtime";
import type { LoadPeriod } from "./periods";
import type { LoadModel } from "./model";
import type { LoadOutcome } from "./outcome";
import { STOP_GRACE_MS } from "./run-load";
import { recordSeries } from "./series";
import { teardownFailuresOfLoad } from "./teardown";
import type { StoppingThreshold, ThresholdResult } from "./thresholds";

/** A group as the load ran it: what it was declared to do, and its scenarios by identity (`loadScenarioId`). */
export interface RecordedGroup {
  readonly name: string;
  readonly model: LoadModel;
  readonly startAtMs: number;
  readonly warmUpMs: number;
  readonly scenarios: readonly string[];
}

/** What a load's summary record is made from, beside what it measured. */
export interface LoadSummaryInput {
  readonly environment: string;
  readonly targets: readonly string[];
  readonly outcome: Extract<LoadOutcome, { kind: "ran" }>;
  /** Each scenario's weight in the mix, by its identity (`loadScenarioId`). */
  readonly weights: ReadonlyMap<string, number>;
  readonly thresholds: readonly ThresholdResult[];
  /** How many processes carried the load. Default: 1. */
  readonly workers?: number;
  /** How long the load waited for what was still running when it ended (D-228). Default: {@link STOP_GRACE_MS}. */
  readonly graceMs?: number;
  /** Set when every iteration recorded its assertions. Default: the smoke pass alone, which the record does not say. */
  readonly assertionRecords?: "all";
  /**
   * The load's groups (PF52), in the order config declares them: a load with one model is one, named `default`. Their
   * spans are the outcome's. A scenario's share is of its group's weights.
   */
  readonly groups: readonly RecordedGroup[];
  /** The load's periods (PF53), in the order config declares them; their figures are the outcome's. Default: none. */
  readonly periods?: readonly LoadPeriod[];
  /** What stopped the load: a `stopOnFail` threshold, a worker that ended early (its error's message), or a ceiling. */
  readonly stoppedBy?:
    | StoppingThreshold
    | { readonly worker: number; readonly error: string }
    | { readonly limit: "duration"; readonly durationMs: number };
}

const modelOf = (model: LoadModel): LoadSummaryModel =>
  model.kind === "closed"
    ? {
        kind: "closed",
        vus: model.vus,
        ...(model.iterations !== undefined ? { iterations: model.iterations } : {}),
        ...(model.durationMs !== undefined ? { durationMs: model.durationMs } : {}),
        ...(model.pacingMs !== undefined ? { pacingMs: model.pacingMs } : {}),
      }
    : {
        kind: "open",
        maxVus: model.maxVus,
        ...(model.maxQueued !== undefined ? { maxQueued: model.maxQueued } : {}),
        stages: model.stages.map(({ durationMs, from, to }) => ({ durationMs, from, to })),
      };

const thresholdOf = (result: ThresholdResult): LoadThresholdOutcome => ({
  target: result.target,
  ...(result.name !== undefined ? { name: result.name } : {}),
  ...(result.uri !== undefined ? { uri: result.uri } : {}),
  metric: result.bound.metric,
  bound: result.bound.text,
  comparison: result.bound.comparison,
  figure: result.bound.figure,
  ...(result.measured !== undefined ? { measured: result.measured } : {}),
  passed: result.passed,
  ...(result.bound.stopOnFail ? { stopOnFail: true as const } : {}),
  ...(result.period !== undefined ? { period: result.period } : {}),
});

/** How many operations a step keeps by name in the record (D-217); the rest fold into its other requests. */
export const STEP_PARTS_KEPT = 8;
/** How many buckets one bar of a chart spans, and so what a step's parts are kept per (D-217). */
export const BUCKETS_PER_BAR = 12;

type RecordHistogram = LoadSummaryRecord["steps"][number]["latency"];
type RecordStep = LoadSummaryRecord["steps"][number];

/** To 0.01 ms: the record's figures need no more, and shorter numbers keep it small. */
const hundredths = (ms: number): number => Math.round(ms * 100) / 100;

/**
 * A histogram as the record keeps it (D-217): counts from the first bucket that holds a value to the last, and its
 * sum, min and max to 0.01 ms.
 */
export function compactHistogram(histogram: LatencyHistogramJSON): RecordHistogram {
  const indices = Object.keys(histogram.buckets).map(Number);
  if (histogram.count === 0 || indices.length === 0) return { count: 0, sum: 0, counts: [] };
  const offset = Math.min(...indices);
  const counts = new Array<number>(Math.max(...indices) - offset + 1).fill(0);
  for (const [bucket, count] of Object.entries(histogram.buckets)) counts[Number(bucket) - offset] = count;
  return {
    count: histogram.count,
    sum: hundredths(histogram.sum),
    ...(histogram.min !== undefined ? { min: hundredths(histogram.min) } : {}),
    ...(histogram.max !== undefined ? { max: hundredths(histogram.max) } : {}),
    offset,
    counts,
  };
}

/** A period as the record keeps it (PF56): its window, and what it measured, histograms compact. */
function recordPeriod(period: LoadPeriod, figures: PeriodFigures | undefined): LoadSummaryPeriod {
  return {
    name: period.name,
    fromMs: period.fromMs,
    toMs: period.toMs,
    ...(period.baseline ? { baseline: true as const } : {}),
    scenarios: (figures?.scenarios ?? []).map((each) => ({
      id: loadScenarioId({ uri: each.uri, fullName: each.scenario }),
      latency: compactHistogram(each.latency),
      errors: each.errors,
    })),
    steps: (figures?.steps ?? []).map((each) => ({ ...each, latency: compactHistogram(each.latency) })),
    operations: (figures?.operations ?? []).map((each) => ({ ...each, latency: compactHistogram(each.latency) })),
  };
}

/**
 * The bound on a step's time a threshold of the whole load sets (an upper one, on a time metric): the failed one first.
 * A period's bound is not one: a step's figures here are the whole load's.
 */
function stepBound(thresholds: readonly ThresholdResult[], step: StepFigures): ThresholdResult | undefined {
  const bounds = thresholds.filter(
    (result) =>
      result.target === "step" &&
      result.period === undefined &&
      step.definition !== undefined &&
      result.name === step.definition &&
      perfMetricKind(result.bound.metric) === "time" &&
      (result.bound.comparison === "<" || result.bound.comparison === "<=")
  );
  return bounds.find((result) => !result.passed) ?? bounds[0];
}

/** A step's buckets as `[index, count, parts]`, lowest first. */
const bucketsWithParts = (step: StepFigures): [number, number, BucketParts][] =>
  Object.entries(step.bucketParts ?? {})
    .map(([bucket, parts]): [number, number, BucketParts] => [Number(bucket), step.latency.buckets[bucket] ?? 0, parts])
    .sort(([a], [b]) => a - b);

/** The parts of a set of buckets, as the record's array: `operations` in order, then other requests, then outside. */
function partsRow(kept: readonly string[], parts: readonly BucketParts[]): { row: number[]; stepMs: number } {
  const row = new Array<number>(kept.length + 2).fill(0);
  let stepMs = 0;
  for (const each of parts) {
    for (const [key, ms] of Object.entries(each.operations)) {
      const at = kept.indexOf(key);
      row[at === -1 ? kept.length : at] = (row[at === -1 ? kept.length : at] as number) + ms;
    }
    row[kept.length + 1] = (row[kept.length + 1] as number) + each.outsideMs;
    stepMs += each.stepMs;
  }
  return { row, stepMs };
}

/**
 * A step as the record keeps it (D-216, D-217):
 * - its {@link STEP_PARTS_KEPT} operations with the most time, and any a threshold names, by name; the rest fold into
 *   `otherOperations`, so a step that calls many operations keeps the record small, and every figure still adds up;
 * - its histogram as counts from the first bucket that holds a value to the last;
 * - its parts per bar of its chart, not per bucket;
 * - the exact mean parts of its typical iterations (p40 to p60) and of its slow ones (past p95, or past its bound).
 */
export function recordStep(
  step: StepFigures,
  named: ReadonlySet<string>,
  thresholds: readonly ThresholdResult[] = []
): RecordStep {
  const byTime = [...step.operations].sort((a, b) => b.totalMs - a.totalMs || a.key.localeCompare(b.key));
  const keep = new Set(byTime.slice(0, STEP_PARTS_KEPT).map((call) => call.key));
  for (const call of step.operations) if (named.has(call.key)) keep.add(call.key);
  const operations = step.operations
    .filter((call) => keep.has(call.key))
    .map((call) => ({ ...call, totalMs: hundredths(call.totalMs) }));
  const folded = step.operations.filter((call) => !keep.has(call.key));
  const kept = operations.map((call) => call.key);
  const { bucketParts: _parts, ...rest } = step;
  const buckets = bucketsWithParts(step);
  const record: RecordStep = {
    ...rest,
    totalMs: hundredths(step.totalMs),
    meanMs: hundredths(step.meanMs),
    latency: compactHistogram(step.latency),
    operations,
    ...(folded.length > 0
      ? {
          otherOperations: {
            operations: folded.length,
            count: folded.reduce((sum, call) => sum + call.count, 0),
            totalMs: hundredths(folded.reduce((sum, call) => sum + call.totalMs, 0)),
          },
        }
      : {}),
  };
  if (buckets.length === 0) return record;
  // Parts per bar: what a chart's bar reads on hover.
  const bars = new Map<number, BucketParts[]>();
  for (const [bucket, , parts] of buckets) {
    const bar = Math.floor(bucket / BUCKETS_PER_BAR);
    bars.set(bar, [...(bars.get(bar) ?? []), parts]);
  }
  const first = Math.min(...bars.keys());
  const last = Math.max(...bars.keys());
  const rows = Array.from({ length: last - first + 1 }, (_, at) => {
    const parts = bars.get(first + at);
    return parts ? partsRow(kept, parts).row.map(hundredths) : [];
  });
  // The bands, exact: from the buckets, before they are folded into bars.
  const histogram = LatencyHistogram.fromJSON(step.latency);
  const [p40, p60, p95] = [40, 60, 95].map((p) => bucketOf(histogram.percentile(p) as number));
  const bound = stepBound(thresholds, step);
  const band = (
    name: string,
    inBand: (bucket: number) => boolean,
    extra: { bound?: string } = {}
  ): LoadStepBand | undefined => {
    const chosen = buckets.filter(([bucket]) => inBand(bucket));
    const iterations = chosen.reduce((sum, [, count]) => sum + count, 0);
    if (iterations === 0) return undefined;
    const { row, stepMs } = partsRow(kept, chosen.map(([, , parts]) => parts));
    const means = row.map((ms) => hundredths(ms / iterations));
    return {
      band: name,
      ...extra,
      iterations,
      meanMs: hundredths(stepMs / iterations),
      operations: means.slice(0, kept.length),
      otherMs: means[kept.length] as number,
      outsideMs: means[kept.length + 1] as number,
    };
  };
  const startOf = (bucket: number): number => HISTOGRAM_SCALE.floorMs * HISTOGRAM_SCALE.growth ** bucket;
  const bands = [
    band("p40-p60", (bucket) => bucket >= (p40 as number) && bucket <= (p60 as number)),
    bound
      ? band("over-bound", (bucket) => startOf(bucket + 1) > bound.bound.figure, { bound: bound.bound.text })
      : band("past-p95", (bucket) => bucket >= (p95 as number)),
  ].filter((each): each is LoadStepBand => each !== undefined);
  return { ...record, parts: { offset: first, bars: rows }, ...(bands.length > 0 ? { bands } : {}) };
}

/**
 * Whether the record says what was due: for an open model always, and for paced closed models alone only when a slot
 * was dropped, so one that kept up reads as it always has.
 */
const hasArrivals = <T extends Extract<LoadOutcome, { kind: "ran" }>>(
  outcome: T
): outcome is T & { readonly arrivals: NonNullable<T["arrivals"]> } => {
  const { arrivals, paced } = outcome;
  return arrivals !== undefined && (paced === undefined || arrivals.arrived > paced.arrived || arrivals.dropped > 0);
};

/** The load-summary record (PF30): one per load, what the report and `--format json` read. */
/** The exemplars of what the load held (PF22), each scenario's typical one by its p50 over every iteration. */
function exemplarsOf(outcome: LoadSummaryInput["outcome"]): LoadExemplar[] {
  const medians = new Map(
    outcome.figures.scenarios.map((each) => [
      loadScenarioId({ uri: each.uri, fullName: each.scenario }),
      LatencyHistogram.fromJSON(each.latency).percentile(50),
    ])
  );
  return pickExemplars(outcome.exemplars ?? [], (id) => medians.get(id)).map(({ kind, exemplar }) => ({ ...exemplar, kind }));
}

export function loadSummaryOf(input: LoadSummaryInput): LoadSummaryRecord {
  const { outcome } = input;
  const exemplars = exemplarsOf(outcome);
  const totalOf = (ids: readonly string[]): number => ids.reduce((sum, id) => sum + (input.weights.get(id) ?? 0), 0);
  // A scenario's share is of its group's mix (D-220 b). What ran is in a group: the mix is the groups'.
  const placeOf = (figures: { readonly scenario: string; readonly uri?: string }): { share?: number; group: string } => {
    const id = loadScenarioId({ uri: figures.uri, fullName: figures.scenario });
    const group = input.groups.find((each) => each.scenarios.includes(id)) ?? (input.groups[0] as RecordedGroup);
    const weight = input.weights.get(id);
    const total = totalOf(group.scenarios);
    return { ...(weight === undefined || total === 0 ? {} : { share: weight / total }), group: group.name };
  };
  const groups = input.groups.map((group) => {
    const span = outcome.groups.find((each) => each.name === group.name);
    const due = group.startAtMs + group.warmUpMs;
    return {
      name: group.name,
      model: modelOf(group.model),
      startAtMs: group.startAtMs,
      warmUpMs: group.warmUpMs,
      startMs: hundredths(span?.startMs ?? due),
      endMs: hundredths(span?.endMs ?? due),
      scenarios: [...group.scenarios],
      iterations: outcome.figures.scenarios
        .filter((each) => group.scenarios.includes(loadScenarioId({ uri: each.uri, fullName: each.scenario })))
        .reduce((sum, each) => sum + each.latency.count, 0),
    };
  });
  const stoppedBy = input.stoppedBy;
  const namedOperations = new Set(
    input.thresholds.flatMap((result) => (result.target === "operation" && result.name !== undefined ? [result.name] : []))
  );
  return {
    version: 1,
    environment: input.environment,
    targets: [...input.targets],
    seed: outcome.seed,
    workers: input.workers ?? 1,
    ...(input.assertionRecords ? { assertionRecords: input.assertionRecords } : {}),
    groups,
    wallMs: outcome.wallMs,
    iterations: outcome.iterations,
    stopped: outcome.stopped,
    abandoned: outcome.abandoned ?? 0,
    graceMs: input.graceMs ?? STOP_GRACE_MS,
    endedWorkers: [...(outcome.endedWorkers ?? [])],
    ...(hasArrivals(outcome) ? { arrivals: { arrived: outcome.arrivals.arrived, dropped: outcome.arrivals.dropped } } : {}),
    histogram: { ...HISTOGRAM_SCALE, bucketsPerBar: BUCKETS_PER_BAR },
    scenarios: outcome.figures.scenarios.map((figures) => ({
      ...figures,
      latency: compactHistogram(figures.latency),
      service: compactHistogram(figures.service),
      ...placeOf(figures),
    })),
    steps: outcome.figures.steps.map((figures) => recordStep(figures, namedOperations, input.thresholds)),
    operations: outcome.figures.operations.map((figures) => ({ ...figures, latency: compactHistogram(figures.latency) })),
    errors: { ...outcome.figures.errors },
    ...(input.periods && input.periods.length > 0
      ? {
          periods: input.periods.map((period) =>
            recordPeriod(period, outcome.figures.periods?.find((each) => each.name === period.name))
          ),
        }
      : {}),
    unattributed: outcome.figures.unattributed,
    thresholds: input.thresholds.map(thresholdOf),
    ...(outcome.series
      ? {
          series: recordSeries(
            outcome.series,
            input.thresholds,
            outcome.figures.scenarios.map((each) => loadScenarioId({ uri: each.uri, fullName: each.scenario }))
          ),
        }
      : {}),
    ...(outcome.generator ? { generator: { ...outcome.generator } } : {}),
    ...(stoppedBy && "worker" in stoppedBy
      ? { stoppedBy: { worker: stoppedBy.worker, error: stoppedBy.error } }
      : stoppedBy && "limit" in stoppedBy
      ? { stoppedBy: { limit: stoppedBy.limit, durationMs: stoppedBy.durationMs } }
      : stoppedBy
      ? {
          stoppedBy: {
            target: stoppedBy.result.target,
            ...(stoppedBy.result.name !== undefined ? { name: stoppedBy.result.name } : {}),
            ...(stoppedBy.result.uri !== undefined ? { uri: stoppedBy.result.uri } : {}),
            metric: stoppedBy.result.bound.metric,
            bound: stoppedBy.result.bound.text,
            comparison: stoppedBy.result.bound.comparison,
            figure: stoppedBy.result.bound.figure,
            ...(stoppedBy.result.period !== undefined ? { period: stoppedBy.result.period } : {}),
            failingMs: stoppedBy.failingMs,
          },
        }
      : {}),
    ...(outcome.teardownFailures && outcome.teardownFailures.length > 0
      ? { teardownFailures: teardownFailuresOfLoad(outcome.teardownFailures) }
      : {}),
    ...(exemplars.length > 0 ? { exemplars } : {}),
  };
}
