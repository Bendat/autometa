// What the Load panel shows, read from the load-summary record (`autometa perf`, PF30) that a load attaches to its run.
// Pure functions of the record: the panel draws them, and a test reads them without a page.
import type {
  LoadHistogram,
  LoadSummaryRecord,
  LoadThresholdOutcome,
} from "@autometa/messages";

import { fmtMs } from "./format.js";
import { LOAD_SUMMARY_MEDIA_TYPE } from "./media-types.js";
import { textOf } from "./text.js";
import type { Run } from "../model/types.js";

export type { LoadSummaryRecord };

/** A step with this share of its mean time or more outside its requests is flagged. */
export const OUTSIDE_REQUESTS_FLAG = 0.5;

/** The load summary the run carries, or `undefined` when it carries none (or one that does not read). */
export function loadSummaryOf(run: Run): LoadSummaryRecord | undefined {
  for (const id of run.runAttachments) {
    const attachment = run.attachments[id];
    if (attachment?.mediaType !== LOAD_SUMMARY_MEDIA_TYPE) {
      continue;
    }
    try {
      const record = JSON.parse(textOf(attachment)) as LoadSummaryRecord;
      if (record && record.version === 1 && Array.isArray(record.scenarios)) {
        return record;
      }
    } catch {
      // A summary that does not parse is not shown: the run's attachments still list it.
    }
  }
  return undefined;
}

/** The scale every histogram of a record is on: bucket `i` holds values from `floorMs × growth^i` up to the next. */
export interface HistogramScale {
  readonly floorMs: number;
  readonly growth: number;
}

/** Where bucket `index` starts, in ms. */
export const bucketStart = (scale: HistogramScale, index: number): number =>
  scale.floorMs * scale.growth ** index;

/** A histogram's buckets, lowest first, as `[index, count]`. */
export const bucketsOf = (histogram: LoadHistogram): [number, number][] =>
  Object.entries(histogram.buckets)
    .map(([index, count]): [number, number] => [Number(index), count])
    .sort(([a], [b]) => a - b);

/**
 * The value below which `p` percent of the values fall (nearest rank), as `autometa perf` reads it: the bucket's
 * geometric middle, kept within the recorded min and max. `undefined` when nothing was recorded.
 */
export function percentileOf(
  histogram: LoadHistogram,
  scale: HistogramScale,
  p: number
): number | undefined {
  if (histogram.count === 0) {
    return undefined;
  }
  const rank = Math.max(1, Math.ceil((Math.min(Math.max(p, 0), 100) / 100) * histogram.count));
  let seen = 0;
  for (const [index, count] of bucketsOf(histogram)) {
    seen += count;
    if (seen >= rank) {
      const middle = scale.floorMs * scale.growth ** (index + 0.5);
      return Math.min(
        Math.max(middle, histogram.min ?? middle),
        histogram.max ?? middle
      );
    }
  }
  return histogram.max;
}

/** A histogram's figures: what a row shows. Percentiles are absent when nothing was recorded. */
export interface Figures {
  readonly count: number;
  readonly meanMs?: number | undefined;
  readonly p50?: number | undefined;
  readonly p95?: number | undefined;
  readonly p99?: number | undefined;
  readonly maxMs?: number | undefined;
}

export const figuresOf = (histogram: LoadHistogram, scale: HistogramScale): Figures => ({
  count: histogram.count,
  meanMs: histogram.count > 0 ? histogram.sum / histogram.count : undefined,
  p50: percentileOf(histogram, scale, 50),
  p95: percentileOf(histogram, scale, 95),
  p99: percentileOf(histogram, scale, 99),
  maxMs: histogram.max,
});

/** How far past its bound a failed figure fell, as a share of the bound (0.22 is 22% over). */
export function overshootOf(outcome: LoadThresholdOutcome): number | undefined {
  const { measured, figure, comparison } = outcome;
  if (outcome.passed || measured === undefined) {
    return undefined;
  }
  if (comparison === ">" || comparison === ">=") {
    return measured > 0 ? figure / measured - 1 : Number.POSITIVE_INFINITY;
  }
  if (comparison === "=") {
    return figure !== 0 ? Math.abs(measured - figure) / Math.abs(figure) : Number.POSITIVE_INFINITY;
  }
  return figure > 0 ? measured / figure - 1 : Number.POSITIVE_INFINITY;
}

/** The failed thresholds, furthest past their bound first; those with nothing measured last, in the record's order. */
export function failedWorstFirst(
  thresholds: readonly LoadThresholdOutcome[]
): LoadThresholdOutcome[] {
  return thresholds
    .filter((outcome) => !outcome.passed)
    .map((outcome, at) => ({ outcome, at, by: overshootOf(outcome) ?? -1 }))
    .sort((a, b) => b.by - a.by || a.at - b.at)
    .map(({ outcome }) => outcome);
}

/** What a metric's figure reads as: a time, a percentage, a count, or a rate a second. */
export const metricKind = (metric: string): "time" | "percentage" | "count" | "rate" =>
  metric === "errorRate"
    ? "percentage"
    : metric === "errors" || metric === "dropped"
    ? "count"
    : metric === "rate"
    ? "rate"
    : "time";

type Step = LoadSummaryRecord["steps"][number];

/** One part of a step's mean time: an operation's calls in it, or the time outside them. */
export interface BreakdownPart {
  /** The operation's key, or `undefined` for the time outside requests. */
  readonly key?: string | undefined;
  /** Its time a step, on average. */
  readonly meanMs: number;
  /** How many calls a step makes, on average. */
  readonly callsPerStep?: number | undefined;
}

/** Where a step's time goes, by mean: its operations' calls, then the time outside requests. The parts add up. */
export interface Breakdown {
  readonly meanMs: number;
  readonly operations: readonly BreakdownPart[];
  readonly outsideMs: number;
  /** The share of the step's mean time outside requests, 0 to 1. */
  readonly outsideShare: number;
}

export function breakdownOf(step: Step): Breakdown {
  const runs = step.latency.count;
  const operations = step.operations.map(
    (call): BreakdownPart => ({
      key: call.key,
      meanMs: runs > 0 ? call.totalMs / runs : 0,
      callsPerStep: runs > 0 ? call.count / runs : 0,
    })
  );
  const inRequests = operations.reduce((sum, part) => sum + part.meanMs, 0);
  // Calls the client timed a little past the step's own clock leave nothing outside, never less.
  const outsideMs = Math.max(0, step.meanMs - inRequests);
  return {
    meanMs: step.meanMs,
    operations,
    outsideMs,
    outsideShare: step.meanMs > 0 ? outsideMs / step.meanMs : 0,
  };
}

/** Whether a threshold is about this scenario, one of its steps, or an operation its steps call. */
const concerns = (
  outcome: LoadThresholdOutcome,
  scenario: string,
  steps: readonly Step[]
): boolean =>
  (outcome.target === "scenario" && outcome.name === scenario) ||
  (outcome.target === "step" &&
    steps.some((step) => step.definition !== undefined && step.definition === outcome.name)) ||
  (outcome.target === "operation" &&
    steps.some((step) => step.operations.some((call) => call.key === outcome.name)));

/** The scenario's steps, in order. */
export const stepsOf = (record: LoadSummaryRecord, scenario: string): Step[] =>
  record.steps.filter((step) => step.scenario === scenario).sort((a, b) => a.index - b.index);

/** The thresholds about a scenario: its own, its steps', and those of the operations its steps call. */
export const thresholdsOf = (record: LoadSummaryRecord, scenario: string): LoadThresholdOutcome[] => {
  const steps = stepsOf(record, scenario);
  return record.thresholds.filter((outcome) => concerns(outcome, scenario, steps));
};

/**
 * What is wrong with a scenario, each a fact a reader can check against the figures: a count, or a figure against a
 * declared bound. Empty when nothing is.
 */
export function scenarioFlags(record: LoadSummaryRecord, scenario: string): string[] {
  const entry = record.scenarios.find((each) => each.scenario === scenario);
  const steps = stepsOf(record, scenario).filter((step) => !step.setUp);
  const failed = thresholdsOf(record, scenario).filter((outcome) => !outcome.passed).length;
  const outside = steps.filter((step) => breakdownOf(step).outsideShare >= OUTSIDE_REQUESTS_FLAG).length;
  const flags: string[] = [];
  if (failed > 0) flags.push(`${failed} failed threshold${failed === 1 ? "" : "s"}`);
  if (entry && entry.errors > 0) flags.push(`${entry.errors} error${entry.errors === 1 ? "" : "s"}`);
  if (entry && entry.late > 0) flags.push(`${entry.late} late start${entry.late === 1 ? "" : "s"}`);
  if (outside > 0) {
    flags.push(
      outside === 1
        ? "1 step with half or more of its time outside requests"
        : `${outside} steps with half or more of their time outside requests`
    );
  }
  return flags;
}

/** The scenarios with anything flagged, in the record's order. */
export const flaggedScenarios = (record: LoadSummaryRecord): string[] =>
  record.scenarios
    .map((entry) => entry.scenario)
    .filter((scenario) => scenarioFlags(record, scenario).length > 0);

/** A metric's figure, in its own unit: `212 ms`, `0.4%`, `9`, `31.0/s`. */
export function formatFigure(metric: string, value: number): string {
  switch (metricKind(metric)) {
    case "percentage": {
      const percent = value * 100;
      return `${percent < 10 ? percent.toFixed(1) : Math.round(percent)}%`;
    }
    case "count":
      return String(Math.round(value));
    case "rate":
      return `${value.toFixed(1)}/s`;
    default:
      return fmtMs(value);
  }
}

/** A threshold's figure against its bound: `p95 1.55 s against < 1s`. */
export const againstBound = (outcome: LoadThresholdOutcome): string =>
  `${outcome.metric} ${
    outcome.measured === undefined ? "not measured" : formatFigure(outcome.metric, outcome.measured)
  } against ${outcome.bound}`;

/** What is wrong with one step, each a checkable fact. Empty when nothing is. */
export function stepFlags(record: LoadSummaryRecord, step: Step): string[] {
  const flags: string[] = [];
  for (const outcome of record.thresholds) {
    if (outcome.passed) continue;
    if (outcome.target === "step" && step.definition !== undefined && outcome.name === step.definition) {
      flags.push(againstBound(outcome));
    } else if (outcome.target === "operation" && step.operations.some((call) => call.key === outcome.name)) {
      flags.push(`${outcome.name} ${againstBound(outcome)}`);
    }
  }
  const { outsideShare } = breakdownOf(step);
  if (!step.setUp && outsideShare >= OUTSIDE_REQUESTS_FLAG) {
    flags.push(`${Math.round(outsideShare * 100)}% of this step's time is outside requests`);
  }
  if (step.errors > 0) flags.push(`${step.errors} error${step.errors === 1 ? "" : "s"}`);
  return flags;
}
