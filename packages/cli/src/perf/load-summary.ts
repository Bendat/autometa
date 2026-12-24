import type { LoadSummaryModel, LoadSummaryRecord, LoadThresholdOutcome } from "@autometa/messages";

import { HISTOGRAM_SCALE } from "./histogram";
import type { StepFigures } from "./measurements";
import type { LoadModel, LoadOutcome } from "./run-load";
import type { StoppingThreshold, ThresholdResult } from "./thresholds";

/** What a load's summary record is made from, beside what it measured. */
export interface LoadSummaryInput {
  readonly environment: string;
  readonly targets: readonly string[];
  readonly model: LoadModel;
  readonly warmUpMs: number;
  readonly outcome: Extract<LoadOutcome, { kind: "ran" }>;
  /** Each scenario's weight in the mix, by its full name. */
  readonly weights: ReadonlyMap<string, number>;
  readonly thresholds: readonly ThresholdResult[];
  /** How many processes carried the load. Default: 1. */
  readonly workers?: number;
  /** What stopped the load: a `stopOnFail` threshold, or a worker that ended early (its error's message). */
  readonly stoppedBy?: StoppingThreshold | { readonly worker: number; readonly error: string };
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
  metric: result.bound.metric,
  bound: result.bound.text,
  comparison: result.bound.comparison,
  figure: result.bound.figure,
  ...(result.measured !== undefined ? { measured: result.measured } : {}),
  passed: result.passed,
  ...(result.bound.stopOnFail ? { stopOnFail: true as const } : {}),
});

/** How many operations a step keeps by name in the record (D-217); the rest fold into its other requests. */
export const STEP_PARTS_KEPT = 8;

/**
 * A step as the record keeps it (D-217): its {@link STEP_PARTS_KEPT} operations with the most time, and any a threshold
 * names, by name; the rest fold into `otherOperations`, in its calls and in each bucket's parts. So a step that calls
 * many operations keeps the record small, and every figure still adds up.
 */
export function capStep(step: StepFigures, named: ReadonlySet<string>): LoadSummaryRecord["steps"][number] {
  const byTime = [...step.operations].sort((a, b) => b.totalMs - a.totalMs || a.key.localeCompare(b.key));
  const kept = new Set(byTime.slice(0, STEP_PARTS_KEPT).map((call) => call.key));
  for (const call of step.operations) if (named.has(call.key)) kept.add(call.key);
  const folded = step.operations.filter((call) => !kept.has(call.key));
  if (folded.length === 0) return { ...step };
  const bucketParts =
    step.bucketParts &&
    Object.fromEntries(
      Object.entries(step.bucketParts).map(([bucket, parts]) => {
        const operations = Object.entries(parts.operations);
        const otherMs = operations.filter(([key]) => !kept.has(key)).reduce((sum, [, ms]) => sum + ms, 0);
        return [
          bucket,
          {
            operations: Object.fromEntries(operations.filter(([key]) => kept.has(key))),
            outsideMs: parts.outsideMs,
            ...(otherMs > 0 ? { otherMs } : {}),
          },
        ];
      })
    );
  return {
    ...step,
    operations: step.operations.filter((call) => kept.has(call.key)),
    otherOperations: {
      operations: folded.length,
      count: folded.reduce((sum, call) => sum + call.count, 0),
      totalMs: folded.reduce((sum, call) => sum + call.totalMs, 0),
    },
    ...(bucketParts ? { bucketParts } : {}),
  };
}

/** The load-summary record (PF30): one per load, what the report and `--format json` read. */
export function loadSummaryOf(input: LoadSummaryInput): LoadSummaryRecord {
  const { outcome } = input;
  const total = [...input.weights.values()].reduce((sum, weight) => sum + weight, 0);
  const shareOf = (scenario: string): { share?: number } => {
    const weight = input.weights.get(scenario);
    return weight === undefined || total === 0 ? {} : { share: weight / total };
  };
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
    model: modelOf(input.model),
    warmUpMs: input.warmUpMs,
    wallMs: outcome.wallMs,
    iterations: outcome.iterations,
    stopped: outcome.stopped,
    ...(outcome.arrivals ? { arrivals: { arrived: outcome.arrivals.arrived, dropped: outcome.arrivals.dropped } } : {}),
    histogram: { ...HISTOGRAM_SCALE },
    scenarios: outcome.figures.scenarios.map((figures) => ({ ...figures, ...shareOf(figures.scenario) })),
    steps: outcome.figures.steps.map((figures) => capStep(figures, namedOperations)),
    operations: outcome.figures.operations.map((figures) => ({ ...figures })),
    errors: { ...outcome.figures.errors },
    unattributed: outcome.figures.unattributed,
    thresholds: input.thresholds.map(thresholdOf),
    ...(outcome.generator ? { generator: { ...outcome.generator } } : {}),
    ...(stoppedBy && "worker" in stoppedBy
      ? { stoppedBy: { worker: stoppedBy.worker, error: stoppedBy.error } }
      : stoppedBy
      ? {
          stoppedBy: {
            target: stoppedBy.result.target,
            ...(stoppedBy.result.name !== undefined ? { name: stoppedBy.result.name } : {}),
            metric: stoppedBy.result.bound.metric,
            bound: stoppedBy.result.bound.text,
            comparison: stoppedBy.result.bound.comparison,
            figure: stoppedBy.result.bound.figure,
            failingMs: stoppedBy.failingMs,
          },
        }
      : {}),
  };
}
