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

const read = new WeakMap<Run, LoadSummaryRecord | undefined>();

/** The load summary the run carries, or `undefined` when it carries none (or one that does not read). */
export function loadSummaryOf(run: Run): LoadSummaryRecord | undefined {
  // The header asks on every draw: one run is read once.
  if (!read.has(run)) {
    read.set(run, readSummary(run));
  }
  return read.get(run);
}

function readSummary(run: Run): LoadSummaryRecord | undefined {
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
  /** The operations the record folds (D-217): how many, and their time a step. Absent when it folds none. */
  readonly other?: { readonly operations: number; readonly meanMs: number; readonly callsPerStep: number } | undefined;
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
  const folded = step.otherOperations;
  const other =
    folded && runs > 0
      ? { operations: folded.operations, meanMs: folded.totalMs / runs, callsPerStep: folded.count / runs }
      : undefined;
  const inRequests = operations.reduce((sum, part) => sum + part.meanMs, 0) + (other?.meanMs ?? 0);
  // Calls the client timed a little past the step's own clock leave nothing outside, never less.
  const outsideMs = Math.max(0, step.meanMs - inRequests);
  return {
    meanMs: step.meanMs,
    operations,
    ...(other ? { other } : {}),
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

/** A flag: a checkable fact, and whether it is a failure or only worth a look. */
export interface Flag {
  readonly text: string;
  readonly tone: "fail" | "warn";
}

/**
 * What is wrong with a scenario, each a fact a reader can check against the figures: a count, or a figure against a
 * declared bound. Empty when nothing is.
 */
export function scenarioFlagList(record: LoadSummaryRecord, scenario: string): Flag[] {
  const entry = record.scenarios.find((each) => each.scenario === scenario);
  const steps = stepsOf(record, scenario).filter((step) => !step.setUp);
  const failed = thresholdsOf(record, scenario).filter((outcome) => !outcome.passed).length;
  const outside = steps.filter((step) => breakdownOf(step).outsideShare >= OUTSIDE_REQUESTS_FLAG).length;
  const flags: Flag[] = [];
  if (failed > 0) flags.push({ text: plural(failed, "failed threshold"), tone: "fail" });
  if (entry && entry.errors > 0) flags.push({ text: plural(entry.errors, "error"), tone: "fail" });
  if (entry && entry.late > 0) flags.push({ text: plural(entry.late, "late start"), tone: "warn" });
  if (outside > 0) {
    flags.push({
      text:
        outside === 1
          ? "1 step with half or more of its time outside requests"
          : `${outside} steps with half or more of their time outside requests`,
      tone: "warn",
    });
  }
  return flags;
}

export const scenarioFlags = (record: LoadSummaryRecord, scenario: string): string[] =>
  scenarioFlagList(record, scenario).map((flag) => flag.text);

/**
 * How badly a scenario needs attention, for ordering a list worst first (D-217): its failed thresholds, then the share
 * of its iterations that failed, then its other flags. Larger is worse; compare with {@link worstFirst}.
 */
export function severityOf(record: LoadSummaryRecord, scenario: string): readonly number[] {
  const entry = record.scenarios.find((each) => each.scenario === scenario);
  const flags = scenarioFlagList(record, scenario);
  const failed = thresholdsOf(record, scenario).filter((outcome) => !outcome.passed).length;
  const runs = entry?.latency.count ?? 0;
  return [failed, runs > 0 ? (entry?.errors ?? 0) / runs : 0, flags.filter((flag) => flag.tone === "warn").length];
}

/** Orders scenarios worst first by {@link severityOf}, then by their share of the mix. */
export function worstFirst(record: LoadSummaryRecord): (a: string, b: string) => number {
  const severity = new Map(record.scenarios.map((entry) => [entry.scenario, severityOf(record, entry.scenario)]));
  const share = new Map(record.scenarios.map((entry) => [entry.scenario, entry.share ?? 0]));
  return (a, b) => {
    const [one, other] = [severity.get(a) ?? [], severity.get(b) ?? []];
    for (let at = 0; at < Math.max(one.length, other.length); at += 1) {
      const by = (other[at] ?? 0) - (one[at] ?? 0);
      if (by !== 0) return by;
    }
    return (share.get(b) ?? 0) - (share.get(a) ?? 0);
  };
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
export function stepFlagList(record: LoadSummaryRecord, step: Step): Flag[] {
  const flags: Flag[] = [];
  for (const outcome of record.thresholds) {
    if (outcome.passed) continue;
    if (outcome.target === "step" && step.definition !== undefined && outcome.name === step.definition) {
      flags.push({ text: againstBound(outcome), tone: "fail" });
    } else if (outcome.target === "operation" && step.operations.some((call) => call.key === outcome.name)) {
      flags.push({ text: `${outcome.name} ${againstBound(outcome)}`, tone: "fail" });
    }
  }
  if (step.errors > 0) flags.push({ text: plural(step.errors, "error"), tone: "fail" });
  const { outsideShare } = breakdownOf(step);
  if (!step.setUp && outsideShare >= OUTSIDE_REQUESTS_FLAG) {
    flags.push({ text: `${Math.round(outsideShare * 100)}% of this step's time is outside requests`, tone: "warn" });
  }
  return flags;
}

export const stepFlags = (record: LoadSummaryRecord, step: Step): string[] =>
  stepFlagList(record, step).map((flag) => flag.text);

// ---- words and figures --------------------------------------------------------------------------------

/** What each level's figures measure, said beside them. */
export const MEASURES = {
  run: "all iterations",
  scenario: "from when the iteration was due",
  step: "the step's wall time",
  operation: "the request, as the client timed it",
} as const;

export const count = (value: number): string => Math.round(value).toLocaleString("en-GB");

export const plural = (value: number, one: string, many = `${one}s`): string =>
  `${count(value)} ${value === 1 ? one : many}`;

/** A share of a whole (0 to 1) as a percentage: `13%`, `<1%`. */
export const sharePercent = (share: number): string =>
  share > 0 && share < 0.01 ? "<1%" : `${Math.round(share * 100)}%`;

/** A duration a person set or waited: `30 s`, `5m`, `1m 48s`. */
export function duration(ms: number): string {
  if (ms < 1000) return fmtMs(ms);
  const seconds = Math.round(ms / 100) / 10;
  if (seconds < 60) return `${seconds} s`;
  const whole = Math.round(seconds);
  const minutes = Math.floor(whole / 60);
  return whole % 60 === 0 ? `${minutes}m` : `${minutes}m ${whole % 60}s`;
}

/** The model in a few words. */
export function describeModel(model: LoadSummaryRecord["model"]): string {
  if (model.kind === "open") {
    const top = Math.max(0, ...model.stages.map((stage) => Math.max(stage.from, stage.to)));
    return `open model, up to ${top} arrivals/s, max ${model.maxVus} VUs`;
  }
  const parts = [`closed model, ${plural(model.vus, "VU")}`];
  if (model.durationMs !== undefined) parts.push(`for ${duration(model.durationMs)}`);
  if (model.iterations !== undefined) parts.push(`${count(model.iterations)} iterations each`);
  if (model.pacingMs !== undefined) parts.push(`${duration(model.pacingMs)} pacing`);
  return parts.join(", ");
}

/** How long the model was to run, when it says: a closed model that counts iterations does not. */
export function plannedMs(model: LoadSummaryRecord["model"]): number | undefined {
  if (model.kind === "open") {
    return model.stages.reduce((sum, stage) => sum + stage.durationMs, 0);
  }
  return model.durationMs;
}

/**
 * A stopped load on the time it was planned to run, 0 to 100: when the bound began failing and when the load stopped.
 * `undefined` when the model says no duration, or nothing stopped it.
 */
export function stopTimeline(record: LoadSummaryRecord) {
  const by = thresholdStop(record);
  const planned = plannedMs(record.model);
  if (!by || !planned) return undefined;
  const stoppedAt = Math.min(record.wallMs, planned);
  const failingFrom = Math.max(0, stoppedAt - by.failingMs);
  return {
    failingFrom,
    stoppedAt,
    planned,
    from: (failingFrom / planned) * 100,
    at: (stoppedAt / planned) * 100,
  };
}

/** A threshold's figure: `1.55 s`, or `not measured`. */
export const measuredOf = (outcome: LoadThresholdOutcome): string =>
  outcome.measured === undefined ? "not measured" : formatFigure(outcome.metric, outcome.measured);

/** How far the wrong side of its bound a failed figure is, in words; `undefined` when that is no percentage. */
export function overText(outcome: LoadThresholdOutcome): string | undefined {
  const by = overshootOf(outcome);
  if (by === undefined || !Number.isFinite(by)) return undefined;
  if (outcome.comparison === ">" || outcome.comparison === ">=") {
    return `${Math.round((1 - (outcome.measured as number) / outcome.figure) * 100)}% under the bound`;
  }
  return outcome.comparison === "=" ? undefined : `${Math.round(by * 100)}% over the bound`;
}

type Stop = NonNullable<LoadSummaryRecord["stoppedBy"]>;

/** The `stopOnFail` threshold that stopped the load, when one did. */
export const thresholdStop = (record: LoadSummaryRecord): Exclude<Stop, { worker: number }> | undefined => {
  const by = record.stoppedBy;
  return by !== undefined && !("worker" in by) ? by : undefined;
};

/** The worker that ended before its share was done and so stopped the load (D-214), when one did. */
export const workerStop = (record: LoadSummaryRecord): Extract<Stop, { worker: number }> | undefined => {
  const by = record.stoppedBy;
  return by !== undefined && "worker" in by ? by : undefined;
};

/** Whether an outcome is the threshold that stopped the load. */
export const stoppedTheLoad = (record: LoadSummaryRecord, outcome: LoadThresholdOutcome): boolean => {
  const by = thresholdStop(record);
  return (
    by !== undefined &&
    by.target === outcome.target &&
    by.name === outcome.name &&
    by.metric === outcome.metric &&
    by.bound === outcome.bound
  );
};

export interface Verdict {
  readonly tone: "pass" | "fail" | "stop" | "neutral";
  readonly label: string;
  readonly headline: string;
  /** How many scenarios have anything flagged: the passing verdict offers them. */
  readonly flagged: number;
  readonly line: string;
}

const whatFailed = (outcome: LoadThresholdOutcome): string => {
  const who =
    outcome.target === "run"
      ? "run"
      : outcome.target === "step"
      ? `step “${outcome.name}”`
      : outcome.name;
  return `${who} ${againstBound(outcome)}`;
};

export function verdictOf(record: LoadSummaryRecord): Verdict {
  const failed = failedWorstFirst(record.thresholds);
  const total = record.thresholds.length;
  const flagged = flaggedScenarios(record).length;
  const line = [
    `${plural(record.iterations, "iteration")} of ${plural(record.scenarios.length, "scenario")} in ${duration(record.wallMs)}`,
    describeModel(record.model),
    ...(record.arrivals ? [`${plural(record.arrivals.dropped, "arrival")} dropped`] : []),
    record.environment,
    record.targets.join(", "),
  ].join(" · ");
  const verdict = (tone: Verdict["tone"], label: string, headline: string): Verdict => ({
    tone,
    label,
    headline,
    flagged,
    line,
  });
  const lost = workerStop(record);
  if (lost) {
    const planned = plannedMs(record.model);
    const at = `${duration(record.wallMs)}${planned === undefined ? "" : ` of ${duration(planned)}`}`;
    return verdict("stop", "Stopped early", `Worker ${lost.worker} ended before its share was done, which stopped the load at ${at}.`);
  }
  const by = thresholdStop(record);
  if (by) {
    const outcome = record.thresholds.find((each) => stoppedTheLoad(record, each));
    const planned = plannedMs(record.model);
    const at = `${duration(record.wallMs)}${planned === undefined ? "" : ` of ${duration(planned)}`}`;
    const who = by.target === "run" ? "run" : by.name;
    const what = outcome ? whatFailed(outcome) : `${who} ${by.metric} ${by.bound}`;
    return verdict("stop", "Stopped early", `stopOnFail stopped the load at ${at}: ${what}.`);
  }
  const worst = failed[0];
  // With nothing finished there is nothing to hold a bound against.
  if (worst && (record.iterations > 0 || failed.some((outcome) => outcome.measured !== undefined))) {
    const headline =
      failed.length === 1
        ? `1 of ${total} thresholds failed: ${whatFailed(worst)}.`
        : `${failed.length} of ${total} thresholds failed. Largest overshoot: ${whatFailed(worst)}.`;
    return verdict("fail", "Failed", record.stopped ? `${headline} The load was stopped early.` : headline);
  }
  if (record.iterations === 0) {
    return verdict("neutral", "No figures", "No iteration finished, so there is nothing to judge.");
  }
  const held = total === 1 ? "The 1 threshold held" : `All ${total} thresholds held`;
  return record.stopped
    ? verdict("stop", "Stopped early", `The load was stopped before it ran its course. ${held} on what ran`)
    : verdict("pass", "Passed", held);
}

// ---- where the time goes, in figures that add up ------------------------------------------------------

/** A step's mean in whole ms, split so that the parts shown add up to the mean shown. */
export function roundedBreakdown(step: Step) {
  const breakdown = breakdownOf(step);
  const meanMs = Math.round(breakdown.meanMs);
  const operations = breakdown.operations.map((part) => ({
    key: part.key as string,
    ms: Math.round(part.meanMs),
    calls: Math.round((part.callsPerStep ?? 0) * 10) / 10,
  }));
  const other = breakdown.other && {
    operations: breakdown.other.operations,
    ms: Math.round(breakdown.other.meanMs),
    calls: Math.round(breakdown.other.callsPerStep * 10) / 10,
  };
  const outsideMs = Math.max(0, meanMs - operations.reduce((sum, part) => sum + part.ms, 0) - (other?.ms ?? 0));
  return { meanMs, operations, other, outsideMs };
}

/** A rounded step's parts as a line, by time: the top {@link NAMED_PARTS} named, the rest folded, then outside. */
export function wallLineOf(step: Step): string {
  const { operations, other, outsideMs } = roundedBreakdown(step);
  const byTime = [...operations].sort((a, b) => b.ms - a.ms);
  const named = byTime.slice(0, NAMED_PARTS);
  const rest = byTime.slice(NAMED_PARTS);
  const restCount = rest.length + (other?.operations ?? 0);
  const restMs = rest.reduce((sum, part) => sum + part.ms, 0) + (other?.ms ?? 0);
  return [
    ...named.map((part) => `${part.key} ${count(part.ms)}${part.calls > 1 ? ` (${plural(part.calls, "call")})` : ""}`),
    ...(restCount > 0 ? [`${plural(restCount, "other request")} ${count(restMs)}`] : []),
    `outside requests ${count(outsideMs)}`,
  ].join(" · ");
}

/** A scenario's mean iteration time: its steps', and the rest (the start delay and the gaps between steps). */
export function iterationBreakdown(record: LoadSummaryRecord, scenario: string) {
  const entry = record.scenarios.find((each) => each.scenario === scenario);
  const runs = entry?.latency.count ?? 0;
  if (!entry || runs === 0) return undefined;
  const meanMs = Math.round(entry.latency.sum / runs);
  // Set-up steps are part of an iteration's time, so they count here.
  const stepsMs = Math.min(
    meanMs,
    Math.round(stepsOf(record, scenario).reduce((sum, step) => sum + step.totalMs, 0) / runs)
  );
  return { meanMs, stepsMs, restMs: meanMs - stepsMs };
}

// ---- thresholds on a chart, and the lead failure ------------------------------------------------------

/** A histogram's figure for a time metric: `p95`, `mean`, `max`, `min`. */
export function statOf(histogram: LoadHistogram, scale: HistogramScale, metric: string): number | undefined {
  const percentile = /^p(\d+(?:\.\d+)?)$/.exec(metric);
  if (percentile) return percentileOf(histogram, scale, Number(percentile[1]));
  if (metric === "max") return histogram.max;
  if (metric === "min") return histogram.min;
  return histogram.count > 0 ? histogram.sum / histogram.count : undefined;
}

/** The time threshold a chart draws: an upper bound on this scenario, or on this step definition. */
export const chartBound = (
  record: LoadSummaryRecord,
  target: "scenario" | "step",
  name: string | undefined
): LoadThresholdOutcome | undefined => {
  const bounds = record.thresholds.filter(
    (outcome) =>
      name !== undefined &&
      outcome.target === target &&
      outcome.name === name &&
      metricKind(outcome.metric) === "time" &&
      (outcome.comparison === "<" || outcome.comparison === "<=")
  );
  return bounds.find((outcome) => !outcome.passed) ?? bounds[0];
};

/** The error groups, most frequent first: the masked message, how many, and the step or scenario it was in. */
export function errorGroupsOf(record: LoadSummaryRecord) {
  const places = [
    ...record.steps.map((step) => `${step.scenario} › ${step.keyword} ${step.text}`),
    ...record.scenarios.map((entry) => entry.scenario),
  ].sort((a, b) => b.length - a.length);
  return Object.entries(record.errors)
    .map(([group, total]) => {
      const where = places.find((place) => group.startsWith(`${place}: `));
      return { message: where ? group.slice(where.length + 2) : group, count: total, where: where ?? "" };
    })
    .sort((a, b) => b.count - a.count);
}

/** A place in the scenario list: a scenario, and one of its steps. */
export interface Place {
  readonly scenario: string;
  readonly step?: number | undefined;
}

/** One line of the lead card's evidence: a figure, its share of the scale, and where it takes the reader. */
export interface Evidence {
  /** A line over the text, when the card does not already say it (a step's parts leave it out). */
  readonly path?: string | undefined;
  readonly text: string;
  readonly mono?: boolean | undefined;
  readonly figure: string;
  readonly sub: string;
  /** The bar's length, 0 to 100; left out for a line without one. */
  readonly percent?: number | undefined;
  /** Where the bound falls on the bar, 0 to 100. */
  readonly tick?: number | undefined;
  readonly tone?: "pass" | "fail" | "outside" | undefined;
  readonly place?: Place | undefined;
}

export interface Lead {
  readonly context: string;
  readonly name: string;
  readonly mono: boolean;
  readonly note: string;
  /** The measured figure and the bound on one scale, 0 to 100; absent when nothing was measured. */
  readonly bar?: { readonly figure: number; readonly bound: number; readonly max: string } | undefined;
  readonly groups: readonly EvidenceGroup[];
}

export interface EvidenceGroup {
  readonly title: string;
  readonly items: readonly Evidence[];
  /** Lines folded under one that opens them (D-217): `2 other requests · 31 ms`, `6 passed`. */
  readonly folded?: { readonly label: string; readonly items: readonly Evidence[] } | undefined;
}

const within = (value: number, max: number): number => (max > 0 ? Math.min(100, (value / max) * 100) : 0);

const stepPlace = (step: Step): Place => ({ scenario: step.scenario, step: step.index });

const stepName = (step: Step): string => `${step.keyword} ${step.text}`;

/** The thresholds on the operations a step calls, as evidence. */
const requestThresholds = (record: LoadSummaryRecord, step: Step) =>
  record.thresholds.filter(
    (outcome) => outcome.target === "operation" && step.operations.some((call) => call.key === outcome.name)
  );

const errorEvidence = (record: LoadSummaryRecord, scenario?: string): Lead["groups"] => {
  const items = errorGroupsOf(record)
    .filter((group) => scenario === undefined || group.where.startsWith(scenario))
    .slice(0, 3)
    .map((group): Evidence => ({ path: group.where, text: group.message, mono: true, figure: count(group.count), sub: "errors" }));
  return items.length > 0 ? [{ title: "Errors, by count", items }] : [];
};

function stepLead(record: LoadSummaryRecord, outcome: LoadThresholdOutcome, steps: readonly Step[]) {
  const [step] = steps;
  if (!step || steps.length > 1) {
    return {
      name: outcome.name as string,
      context: `Step in ${plural(steps.length, "place")} · ${MEASURES.step}`,
      note: "",
      groups: [
        {
          title: `Steps this definition ran, ${outcome.metric} of the step`,
          items: steps.slice(0, 5).map((each): Evidence => {
            const value = statOf(each.latency, record.histogram, outcome.metric);
            return {
              path: each.scenario,
              text: stepName(each),
              figure: metricKind(outcome.metric) === "time" && value !== undefined ? fmtMs(value) : plural(each.errors, "error"),
              sub: MEASURES.step,
              place: stepPlace(each),
            };
          }),
        },
      ],
    };
  }
  const { meanMs, operations, other, outsideMs } = roundedBreakdown(step);
  const part = (name: string, ms: number, sub: string, mono: boolean, tone?: "outside"): Evidence => ({
    text: name,
    mono,
    figure: `${count(ms)} ms`,
    sub: `${sharePercent(meanMs > 0 ? ms / meanMs : 0)} · ${sub}`,
    percent: within(ms, meanMs),
    tone,
    place: stepPlace(step),
  });
  const byTime = [...operations].sort((a, b) => b.ms - a.ms);
  const callsOf = (calls: number): string => `${plural(calls, "call")} a run`;
  // The top four operations by time, and outside requests always on its own row; the rest folded (D-217).
  const shown: (Evidence & { ms: number })[] = [
    ...byTime.slice(0, NAMED_PARTS).map((each) => ({ ...part(each.key, each.ms, callsOf(each.calls), true), ms: each.ms })),
    { ...part("Outside requests", outsideMs, "test code, fixtures, assertions, waits", false, "outside"), ms: outsideMs },
  ].sort((a, b) => b.ms - a.ms);
  const rest = byTime.slice(NAMED_PARTS);
  const restItems = [
    ...rest.map((each) => part(each.key, each.ms, callsOf(each.calls), true)),
    ...(other
      ? [part(`${plural(other.operations, "more request")} the record folds`, other.ms, callsOf(other.calls), false)]
      : []),
  ];
  const restCount = rest.length + (other?.operations ?? 0);
  const restMs = rest.reduce((sum, each) => sum + each.ms, 0) + (other?.ms ?? 0);
  const requests = requestThresholds(record, step);
  const items = requests.map((each): Evidence => {
    const max = Math.max(each.figure, each.measured ?? 0) * 1.06;
    return {
      path: `Request threshold · ${each.passed ? "passed" : "failed"}`,
      text: `${each.name} ${each.metric}`,
      mono: true,
      figure: measuredOf(each),
      sub: `against ${each.bound} · the request`,
      percent: within(each.measured ?? 0, max),
      tick: within(each.figure, max),
      tone: each.passed ? "pass" : "fail",
      place: stepPlace(step),
    };
  });
  const passing =
    requests.length > 0 && requests.every((each) => each.passed)
      ? `, and its request thresholds pass: ${requests.map((each) => `${each.name} ${againstBound(each)}`).join("; ")}`
      : "";
  return {
    name: stepName(step),
    context: `Step in ${step.scenario} · ${MEASURES.step}`,
    note: `${sharePercent(breakdownOf(step).outsideShare)} of this step's mean wall time is outside requests${passing}.`,
    groups: [
      {
        title: `Where the step's time goes, mean ${count(meanMs)} ms`,
        items: shown.map(({ ms: _ms, ...each }) => each),
        ...(restCount > 0
          ? { folded: { label: `${plural(restCount, "other request")} · ${count(restMs)} ms`, items: restItems } }
          : {}),
      },
      ...(items.length > 0 ? [requestGroup(requests, items)] : []),
    ],
  };
}

/** A step's request thresholds: the failed ones shown, the passing ones folded into one line that opens them (D-217). */
function requestGroup(requests: readonly LoadThresholdOutcome[], items: readonly Evidence[]): EvidenceGroup {
  const failed = items.filter((_, at) => !requests[at]?.passed);
  const passed = items.filter((_, at) => requests[at]?.passed);
  return {
    title: "Request thresholds in this step",
    items: failed,
    ...(passed.length > 0 ? { folded: { label: `${passed.length} passed`, items: passed } } : {}),
  };
}

function scenarioLead(record: LoadSummaryRecord, outcome: LoadThresholdOutcome) {
  const name = outcome.name as string;
  const entry = record.scenarios.find((each) => each.scenario === name);
  const context = `Scenario · ${MEASURES.scenario}`;
  if (!entry || entry.latency.count === 0) return { name, context, note: "", groups: [] };
  if (metricKind(outcome.metric) !== "time") {
    return { name, context, note: "", groups: errorEvidence(record, name) };
  }
  const runs = entry.latency.count;
  const mean = entry.latency.sum / runs;
  const steps = stepsOf(record, name).filter((step) => !step.setUp);
  const calls = steps.flatMap((step) => step.operations.map((call) => ({ call, step })));
  const share = (ms: number): { figure: string; percent: number } => ({
    figure: sharePercent(mean > 0 ? ms / mean : 0),
    percent: within(ms, mean),
  });
  return {
    name,
    context,
    note: `Over ${plural(entry.latency.count, "iteration")}. A scenario's ${outcome.metric} is its own iterations', not a sum of its steps'; below is where its mean time goes.`,
    groups: [
      {
        title: `Steps, by share of mean ${fmtMs(mean)}`,
        items: [...steps]
          .sort((a, b) => b.totalMs - a.totalMs)
          .slice(0, 3)
          .map((step): Evidence => ({
            path: name,
            text: stepName(step),
            ...share(step.totalMs / runs),
            sub: `mean ${fmtMs(step.meanMs)} · the step's wall time`,
            place: stepPlace(step),
          })),
      },
      {
        title: `Requests, by share of mean ${fmtMs(mean)}`,
        items: calls
          .sort((a, b) => b.call.totalMs - a.call.totalMs)
          .slice(0, 3)
          .map(({ call, step }): Evidence => ({
            path: stepName(step),
            text: call.key,
            mono: true,
            ...share(call.totalMs / runs),
            sub: `mean ${fmtMs(call.totalMs / runs)} an iteration`,
            place: stepPlace(step),
          })),
      },
    ],
  };
}

function operationLead(record: LoadSummaryRecord, outcome: LoadThresholdOutcome) {
  const name = outcome.name as string;
  const operation = record.operations.find((each) => each.key === name);
  const timed = metricKind(outcome.metric) === "time";
  const value = (step: Step): number => statOf(step.latency, record.histogram, outcome.metric) ?? 0;
  const callers = record.steps
    .filter((step) => step.operations.some((call) => call.key === name))
    .sort((a, b) => (timed ? value(b) - value(a) : b.errors - a.errors));
  const max = Math.max(0, ...callers.map(value)) * 1.06;
  const calls = operation?.latency.count ?? 0;
  const [only] = callers;
  const from =
    callers.length === 1 && only
      ? `, all from one step: ${stepName(only)} in ${only.scenario}`
      : ` from ${plural(callers.length, "step")}`;
  const outcomes = Object.entries(operation?.outcomes ?? {})
    .map(([code, total]) => `${code} × ${count(total)}`)
    .join(" · ");
  return {
    name,
    context: `Operation · ${MEASURES.operation}`,
    note: `Over ${plural(calls, "call")}${from}.`,
    groups: [
      {
        title: timed ? `Steps calling ${name}, ${outcome.metric} of the step` : `Steps calling ${name}`,
        items: callers.slice(0, 3).map((step): Evidence => ({
          path: step.scenario,
          text: stepName(step),
          figure: timed ? fmtMs(value(step)) : plural(step.errors, "error"),
          sub: timed ? MEASURES.step : "in this step",
          percent: timed ? within(value(step), max) : undefined,
          place: stepPlace(step),
        })),
      },
      ...(operation
        ? [
            {
              title: "The request, over the whole run",
              items: [
                {
                  path: outcomes,
                  text: name,
                  mono: true,
                  figure: measuredOf(outcome),
                  sub: `against ${outcome.bound} · the request`,
                  tone: "fail" as const,
                },
              ],
            },
          ]
        : []),
    ],
  };
}

/** The evidence for one failed threshold: what the lead card draws. */
export function leadOf(record: LoadSummaryRecord, outcome: LoadThresholdOutcome): Lead {
  const { measured, figure } = outcome;
  const body =
    outcome.target === "step"
      ? stepLead(
          record,
          outcome,
          record.steps.filter((step) => step.definition !== undefined && step.definition === outcome.name)
        )
      : outcome.target === "scenario"
      ? scenarioLead(record, outcome)
      : outcome.target === "operation"
      ? operationLead(record, outcome)
      : {
          name: "Whole run",
          context: `Run · ${MEASURES.run}`,
          note: "",
          groups: metricKind(outcome.metric) === "percentage" || metricKind(outcome.metric) === "count" ? errorEvidence(record) : [],
        };
  const over = overText(outcome);
  const note = [over ? `${over}.` : "", body.note].filter(Boolean).join(" ");
  const max = Math.max(figure, measured ?? 0) * 1.06;
  return {
    ...body,
    note,
    mono: outcome.target === "operation",
    bar:
      measured === undefined || max <= 0
        ? undefined
        : { figure: within(measured, max), bound: within(figure, max), max: formatFigure(outcome.metric, max) },
  };
}

// ---- what an iteration's time is spent on, bucket by bucket (D-216) ----------------------------------

/** How many operations are named before the rest fold into "other requests" (D-217). */
export const NAMED_PARTS = 4;
/** Two mixes differ when one part's share of the time differs by this much, 0 to 1, or more. */
export const MIX_DIFFERS = 0.1;

/** Each part's mean time over some iterations of a step: their buckets' parts, summed, over how many they are. */
export interface Composition {
  readonly iterations: number;
  /** Operation key to its mean time, in ms. */
  readonly operations: ReadonlyMap<string, number>;
  /** The mean time of the operations the record folds (D-217), and how many they are. */
  readonly otherMs: number;
  readonly otherOperations: number;
  readonly outsideMs: number;
}

/**
 * The mean composition of a step's iterations in `buckets` (indices of its histogram), or `undefined` when the record
 * keeps no parts for any of them.
 */
function compositionIn(step: Step, buckets: readonly number[]): Composition | undefined {
  const parts = step.bucketParts;
  if (!parts) return undefined;
  let iterations = 0;
  let outside = 0;
  let other = 0;
  const operations = new Map<string, number>();
  for (const bucket of buckets) {
    const part = parts[String(bucket)];
    if (!part) continue;
    iterations += step.latency.buckets[String(bucket)] ?? 0;
    outside += part.outsideMs;
    other += part.otherMs ?? 0;
    for (const [key, ms] of Object.entries(part.operations)) operations.set(key, (operations.get(key) ?? 0) + ms);
  }
  if (iterations === 0) return undefined;
  return {
    iterations,
    operations: new Map([...operations].map(([key, ms]) => [key, ms / iterations])),
    otherMs: other / iterations,
    otherOperations: other > 0 ? (step.otherOperations?.operations ?? 0) : 0,
    outsideMs: outside / iterations,
  };
}

/** One part of a mix, in the order a step's legend gives. */
export interface MixPart {
  /** The operation's key; `undefined` for the time outside requests, `"other"` for the folded rest. */
  readonly key: string | undefined;
  readonly label: string;
  readonly meanMs: number;
  /** Its share of the mix's time, 0 to 1. */
  readonly share: number;
  /** Which colour it takes: `part-0` to `part-3`, `other` or `outside`. Its label and figure are always written. */
  readonly tone: string;
}

/** The step's operations by their mean time over the whole step, most first: the order every mix and legend uses. */
const operationOrder = (step: Step): string[] =>
  [...step.operations].sort((a, b) => b.totalMs - a.totalMs || a.key.localeCompare(b.key)).map((call) => call.key);

/** A composition as named parts: the top {@link NAMED_PARTS} operations, the rest folded, then outside requests. */
function partsOf(composition: Composition, order: readonly string[]): MixPart[] {
  const named = order.slice(0, NAMED_PARTS);
  const rest = [...composition.operations.keys()].filter((key) => !named.includes(key));
  const restMs = rest.reduce((sum, key) => sum + (composition.operations.get(key) ?? 0), 0) + composition.otherMs;
  const restCount = rest.length + composition.otherOperations;
  const total =
    [...composition.operations.values()].reduce((sum, ms) => sum + ms, 0) + composition.otherMs + composition.outsideMs;
  const share = (ms: number): number => (total > 0 ? ms / total : 0);
  return [
    ...named.map(
      (key, at): MixPart => {
        const ms = composition.operations.get(key) ?? 0;
        return { key, label: key, meanMs: ms, share: share(ms), tone: `part-${at}` };
      }
    ),
    ...(restCount > 0
      ? [{ key: "other", label: plural(restCount, "other request"), meanMs: restMs, share: share(restMs), tone: "other" }]
      : []),
    { key: undefined, label: "outside requests", meanMs: composition.outsideMs, share: share(composition.outsideMs), tone: "outside" },
  ];
}

/** ` · getOrder 38 ms · outside requests 96 ms`: a bar's mean composition, or nothing. */
function compositionText(means: Composition | undefined): string {
  if (!means) return "";
  const order = [...means.operations].sort(([, a], [, b]) => b - a).map(([key]) => key);
  return partsOf(means, order)
    .filter((part) => part.key === undefined || part.meanMs > 0)
    .map((part) => ` · ${part.label} ${fmtMs(part.meanMs)}`)
    .join("");
}

/** One of the two bars that compare the slow iterations with the typical ones. */
export interface MixBar {
  /** `Typical (around p50)`, `Slowest 5%` or `Over the bound`. */
  readonly label: string;
  readonly iterations: number;
  /** The mean time of these iterations, the sum of their parts, in ms. */
  readonly meanMs: number;
  /** Its length on the two bars' one time scale, 0 to 100. */
  readonly width: number;
  readonly parts: readonly MixPart[];
  /** Every figure in words, for a screen reader and for anyone who cannot tell the colours apart. */
  readonly text: string;
}

export interface TailVsTypical {
  readonly typical: MixBar;
  readonly tail: MixBar;
}

const bucketIndexOf = (scale: HistogramScale, ms: number): number =>
  Math.floor(Math.log(Math.max(ms, scale.floorMs) / scale.floorMs) / Math.log(scale.growth));

/**
 * What the slowest iterations of a step spend their time on, against the typical ones (D-216): the mean composition
 * of the iterations around p50 (p40 to p60), and of those past the bound, or past p95 when no bound is declared. Means
 * within buckets, which add up; a percentile is never split. `undefined` when the record keeps no parts, when either
 * side has no iterations, or when the two mixes match: no part's share differs by {@link MIX_DIFFERS} or more.
 */
export function tailVsTypicalOf(
  step: Step,
  scale: HistogramScale,
  bound?: LoadThresholdOutcome
): TailVsTypical | undefined {
  if (!step.bucketParts || step.latency.count === 0) return undefined;
  const buckets = bucketsOf(step.latency).map(([index]) => index);
  const [p40, p60, p95] = [40, 60, 95].map((p) => percentileOf(step.latency, scale, p) as number);
  const from = bucketIndexOf(scale, p40 as number);
  const to = bucketIndexOf(scale, p60 as number);
  const typical = compositionIn(step, buckets.filter((index) => index >= from && index <= to));
  const tail = compositionIn(
    step,
    buckets.filter((index) =>
      bound ? bucketStart(scale, index + 1) > bound.figure : index >= bucketIndexOf(scale, p95 as number)
    )
  );
  if (!typical || !tail) return undefined;
  const order = operationOrder(step);
  const typicalParts = partsOf(typical, order);
  const tailParts = partsOf(tail, order);
  const differs = tailParts.some(
    (part, at) => Math.abs(part.share - (typicalParts[at]?.share ?? 0)) >= MIX_DIFFERS
  );
  if (!differs) return undefined;
  const meanOf = (mix: readonly MixPart[]): number => mix.reduce((sum, part) => sum + part.meanMs, 0);
  const longest = Math.max(meanOf(typicalParts), meanOf(tailParts), Number.MIN_VALUE);
  const bar = (label: string, iterations: number, mix: readonly MixPart[]): MixBar => {
    const meanMs = meanOf(mix);
    return {
      label,
      iterations,
      meanMs,
      width: (meanMs / longest) * 100,
      parts: mix,
      text: `${label}: ${plural(iterations, "iteration")}, ${fmtMs(meanMs)} on average: ${mix
        .map((part) => `${part.label} ${fmtMs(part.meanMs)} (${sharePercent(part.share)})`)
        .join(", ")}.`,
    };
  };
  return {
    typical: bar("Typical (around p50)", typical.iterations, typicalParts),
    tail: bar(bound ? "Over the bound" : "Slowest 5%", tail.iterations, tailParts),
  };
}

// ---- the histogram ------------------------------------------------------------------------------------

/** How many of the record's buckets are drawn as one bar. */
export const BUCKETS_PER_BAR = 12;
const FEWEST_BARS = 8;

/** The bars a scenario's charts share: from bar `low` up to, not including, bar `high`. */
export interface ChartScale {
  readonly low: number;
  readonly high: number;
}

const barOf = (scale: HistogramScale, ms: number): number =>
  Math.floor(Math.log(ms / scale.floorMs) / Math.log(scale.growth) / BUCKETS_PER_BAR);

const barStart = (scale: HistogramScale, bar: number): number => bucketStart(scale, bar * BUCKETS_PER_BAR);

/** One time scale for a scenario's chart and its steps': every value they hold, and the bounds drawn on them. */
export function chartScaleOf(record: LoadSummaryRecord, scenario: string): ChartScale {
  const entry = record.scenarios.find((each) => each.scenario === scenario);
  const steps = stepsOf(record, scenario).filter((step) => !step.setUp);
  const bars = [...(entry ? [entry.latency] : []), ...steps.map((step) => step.latency)].flatMap((histogram) =>
    bucketsOf(histogram).map(([index]) => Math.floor(index / BUCKETS_PER_BAR))
  );
  for (const bound of [
    chartBound(record, "scenario", scenario),
    ...steps.map((step) => chartBound(record, "step", step.definition)),
  ]) {
    if (bound && bound.figure > 0) bars.push(barOf(record.histogram, bound.figure));
  }
  if (bars.length === 0) return { low: 0, high: FEWEST_BARS };
  const low = Math.min(...bars);
  return { low, high: Math.max(Math.max(...bars) + 1, low + FEWEST_BARS) };
}

export interface Bar {
  /** `95–121 ms · 76 iterations (13%)`, then the bar's mean composition when the step keeps one (D-216). */
  readonly text: string;
  readonly iterations: number;
  /** Its height against the tallest bar, 0 to 100. */
  readonly height: number;
  /** In the darker tail: past the bound, or past p95 when no bound is declared. */
  readonly tail: boolean;
}

export interface Mark {
  readonly label: string;
  /** Along the axis, 0 to 100. */
  readonly position: number;
  /** Which of the label rows it takes, so labels do not sit on each other. */
  readonly row: number;
  /** The label runs leftwards from its line, near the right edge. */
  readonly leftwards: boolean;
}

export interface Chart {
  readonly bars: readonly Bar[];
  readonly marks: readonly Mark[];
  /** Times at real bar edges. */
  readonly ticks: readonly { readonly label: string; readonly position: number }[];
  /** The bar holding the median: the one Tab reaches first. */
  readonly median: number;
  readonly summary: string;
  readonly tailWord: string;
  readonly overBound: boolean;
  readonly scaleNote: string;
}

/** `95–121 ms`, `1.04–1.32 s`: the unit is written once when both ends share it. */
const timeRange = (low: number, high: number): string => {
  const [from, to] = [fmtMs(low), fmtMs(high)];
  const unit = / m?s$/.exec(to)?.[0];
  return unit && from.endsWith(unit) && !/^<| m /.test(from + to)
    ? `${from.slice(0, -unit.length)}–${to}`
    : `${from}–${to}`;
};

/** Places labels in up to three rows, so that none sits on another's words or line. */
function placeMarks(marks: readonly { label: string; position: number }[]): Mark[] {
  const placed: { row: number; from: number; to: number; at: number }[] = [];
  return [...marks]
    .sort((a, b) => a.position - b.position)
    .map(({ label, position }) => {
      // A label's width as a share of a chart at its widest.
      const width = ((label.length * 6.6 + 8) / 640) * 100;
      const leftwards = position + width > 100;
      const from = leftwards ? position - width : position;
      const to = from + width;
      let row = 0;
      const clashes = (): boolean =>
        placed.some(
          (other) =>
            (other.row === row && other.from < to + 1 && from < other.to + 1) ||
            (other.row < row && other.at >= from - 0.5 && other.at <= to + 0.5) ||
            (other.row > row && position >= other.from - 0.5 && position <= other.to + 0.5)
        );
      while (row < 2 && clashes()) row += 1;
      placed.push({ row, from, to, at: position });
      return { label, position, row, leftwards };
    });
}

export function chartOf(
  histogram: LoadHistogram,
  scale: HistogramScale,
  shared: ChartScale,
  bound?: LoadThresholdOutcome,
  /** The step the histogram is of: its bars say what their iterations spent their time on (D-216). */
  step?: Step
): Chart {
  const size = shared.high - shared.low;
  const counts = new Array<number>(size).fill(0);
  const barParts = new Array<number[]>(size).fill([]).map((): number[] => []);
  for (const [index, total] of bucketsOf(histogram)) {
    const at = Math.min(size - 1, Math.max(0, Math.floor(index / BUCKETS_PER_BAR) - shared.low));
    counts[at] = (counts[at] as number) + total;
    (barParts[at] as number[]).push(index);
  }
  const tallest = Math.max(1, ...counts);
  const { p50, p95, p99 } = figuresOf(histogram, scale);
  const bars = counts.map((iterations, at): Bar => {
    const low = barStart(scale, shared.low + at);
    const high = barStart(scale, shared.low + at + 1);
    return {
      iterations,
      height: iterations ? Math.max(1.5, (iterations / tallest) * 100) : 0,
      tail: bound ? low >= bound.figure : p95 !== undefined && Math.sqrt(low * high) >= p95,
      text: `${timeRange(low, high)} · ${plural(iterations, "iteration")} (${sharePercent(
        histogram.count ? iterations / histogram.count : 0
      )})${compositionText(step && iterations > 0 ? compositionIn(step, barParts[at] as number[]) : undefined)}`,
    };
  });
  const position = (ms: number): number =>
    Math.max(0, Math.min(100, ((Math.log(ms / scale.floorMs) / Math.log(scale.growth) / BUCKETS_PER_BAR - shared.low) / size) * 100));
  const marked: [string, number | undefined][] = [["p50", p50], ["p95", p95], ["p99", p99], ["bound", bound?.figure]];
  const edges = [...new Set([0, Math.round(size / 3), Math.round((2 * size) / 3), size])];
  return {
    bars,
    marks: placeMarks(
      marked.flatMap(([label, ms]) => (ms === undefined ? [] : [{ label, position: position(ms) }]))
    ),
    ticks: edges.map((edge) => ({
      label: fmtMs(barStart(scale, shared.low + edge)),
      position: (edge / size) * 100,
    })),
    median: Math.max(0, Math.min(size - 1, p50 === undefined ? 0 : barOf(scale, p50) - shared.low)),
    summary:
      p50 === undefined
        ? "Nothing was recorded."
        : `p50 ${fmtMs(p50)} · p95 ${fmtMs(p95 as number)} · p99 ${fmtMs(p99 as number)}${
            bound ? ` · bound ${bound.bound}` : ""
          }. Hover or focus a bar to read its range and count.`,
    tailWord: bound ? `over the bound (${bound.bound})` : "slowest 5%, past p95",
    overBound: bound !== undefined,
    scaleNote: `Growing time scale: each bar spans ${Math.round(
      (scale.growth ** BUCKETS_PER_BAR - 1) * 100
    )}% more time than the one before`,
  };
}
