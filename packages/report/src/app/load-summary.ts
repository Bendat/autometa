// What the Load panel shows, read from the load-summary record (`autometa perf`, PF30) that a load attaches to its run.
// Pure functions of the record: the panel draws them, and a test reads them without a page.
import type {
  LoadHistogram,
  LoadSummaryRecord,
  LoadThresholdOutcome,
} from "@autometa/messages";
import {
  abandonedText,
  count,
  duration,
  endedWorkersText,
  LEVEL_WORD,
  metricKind,
  modelLength,
  moment,
  namesIt,
  openRate,
  plural,
  scenarioIdOf,
  stepName,
} from "@autometa/messages/internal";

import { parseRedacted } from "../model/redact.js";
import { fmtMs } from "./format.js";
import { chipText, type ChipFact } from "./language.js";
import { LOAD_SUMMARY_MEDIA_TYPE } from "./media-types.js";
import { textOf } from "./text.js";
import type { Run } from "../model/types.js";

export type { LoadSummaryRecord };
// The words this panel shares with the terminal summary of `autometa perf`.
export { count, duration, LEVEL_WORD, metricKind, moment, namesIt, plural, scenarioIdOf, stepName };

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

/** The grace a load waited before the record kept it: the command's default then, as now (D-228). */
const GRACE_BEFORE_IT_WAS_KEPT_MS = 30_000;

/**
 * A version-1 record written before it kept `graceMs` and `endedWorkers`, as the fields would have said: the 30 s grace,
 * and no worker ended after it. One that has them is as it was written.
 */
function withKeptGrace(record: LoadSummaryRecord): LoadSummaryRecord {
  const older = record as Omit<LoadSummaryRecord, "graceMs" | "endedWorkers"> & Partial<Pick<LoadSummaryRecord, "graceMs" | "endedWorkers">>;
  return {
    ...older,
    graceMs: older.graceMs ?? GRACE_BEFORE_IT_WAS_KEPT_MS,
    endedWorkers: older.endedWorkers ?? [],
  };
}

function readSummary(run: Run): LoadSummaryRecord | undefined {
  for (const id of run.runAttachments) {
    const attachment = run.attachments[id];
    if (attachment?.mediaType !== LOAD_SUMMARY_MEDIA_TYPE) {
      continue;
    }
    try {
      const record = parseRedacted(textOf(attachment)) as LoadSummaryRecord;
      if (record && record.version === 1 && Array.isArray(record.scenarios)) {
        return withKeptGrace(record);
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

/** A histogram's buckets that hold a value, lowest first, as `[index, count]`. */
export const bucketsOf = (histogram: LoadHistogram): [number, number][] =>
  histogram.counts.flatMap((count, at): [number, number][] =>
    count > 0 ? [[(histogram.offset ?? 0) + at, count]] : []
  );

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

type Step = LoadSummaryRecord["steps"][number];
type ScenarioEntry = LoadSummaryRecord["scenarios"][number];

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

/** The record's entry for a scenario, by its identity. */
export const scenarioEntryOf = (record: LoadSummaryRecord, scenario: string): LoadSummaryRecord["scenarios"][number] | undefined =>
  record.scenarios.find((each) => scenarioIdOf(each) === scenario);

/** A scenario's full name, which thresholds and error groups use: a threshold names a scenario as config writes it. */
const nameOf = (record: LoadSummaryRecord, scenario: string): string => scenarioEntryOf(record, scenario)?.scenario ?? scenario;

/** The scenario entry a scenario threshold names: its resolved file first, else its full name. */
const entryNamed = (record: LoadSummaryRecord, outcome: LoadThresholdOutcome): ScenarioEntry | undefined =>
  record.scenarios.find((each) => namesIt(outcome, each.scenario, each.uri));

/** Whether a threshold is about this scenario, one of its steps, or an operation its steps call. */
const concerns = (
  outcome: LoadThresholdOutcome,
  entry: ScenarioEntry | undefined,
  steps: readonly Step[]
): boolean =>
  (outcome.target === "scenario" && entry !== undefined && namesIt(outcome, entry.scenario, entry.uri)) ||
  (outcome.target === "step" &&
    steps.some((step) => step.definition !== undefined && step.definition === outcome.name)) ||
  (outcome.target === "operation" &&
    steps.some((step) => step.operations.some((call) => call.key === outcome.name)));

/** The scenario's steps, in order. */
export const stepsOf = (record: LoadSummaryRecord, scenario: string): Step[] =>
  record.steps.filter((step) => scenarioIdOf(step) === scenario).sort((a, b) => a.index - b.index);

/** The thresholds about a scenario: its own, its steps', and those of the operations its steps call. */
export const thresholdsOf = (record: LoadSummaryRecord, scenario: string): LoadThresholdOutcome[] => {
  const steps = stepsOf(record, scenario);
  return record.thresholds.filter((outcome) => concerns(outcome, scenarioEntryOf(record, scenario), steps));
};

/**
 * A flag: a checkable fact as a chip (D-218 L2): `Failed · step p95 1.55 s`, `Errors · 9`. Red when a gate failed,
 * amber when it is only worth a look. `text` is the chip's words; `detail` says the whole fact, names included.
 */
export interface Flag extends ChipFact {
  readonly tone: "fail" | "warn";
  readonly text: string;
}

const flagOf = (fact: Omit<Flag, "text">): Flag => ({ ...fact, text: chipText(fact) });

/** The level a threshold measures, in a chip's words. */
const LEVEL: Record<LoadThresholdOutcome["target"], string> = {
  run: "run",
  scenario: "scenario",
  step: "step",
  operation: "request",
};

/** `in <period>` for a period's threshold (D-220), or nothing: what says which figures it was judged on. */
const inPeriod = (outcome: LoadThresholdOutcome): string => (outcome.period === undefined ? "" : ` in ${outcome.period}`);

/** A failed threshold as a chip: `Failed · step p95 1.55 s`; its name and bound go in `detail`, never in the chip. */
export const failedChip = (outcome: LoadThresholdOutcome): Flag =>
  flagOf({
    tone: "fail",
    kind: "Failed",
    measure: `${LEVEL[outcome.target]} ${outcome.metric}`,
    figure: outcome.measured === undefined ? "not measured" : formatFigure(outcome.metric, outcome.measured),
    detail: `${outcome.target === "run" ? "The run" : outcome.name ?? ""} ${againstBound(outcome)}${inPeriod(outcome)}`.trim(),
  });

/**
 * What is wrong with a scenario, each a fact a reader can check against the figures: its failed thresholds (its own,
 * its steps', its requests'), worst first, then its errors, late starts and steps mostly outside requests. Empty when
 * nothing is.
 */
export function scenarioFlagList(record: LoadSummaryRecord, scenario: string): Flag[] {
  const entry = scenarioEntryOf(record, scenario);
  const steps = stepsOf(record, scenario).filter((step) => !step.setUp);
  const failed = failedWorstFirst(thresholdsOf(record, scenario));
  const outside = steps.filter((step) => breakdownOf(step).outsideShare >= OUTSIDE_REQUESTS_FLAG).length;
  const flags: Flag[] = failed.map(failedChip);
  if (entry && entry.errors > 0) {
    flags.push(
      flagOf({
        tone: ungatedErrorsOf(record, entry) === 0 ? "fail" : "warn",
        kind: "Errors",
        figure: count(entry.errors),
        detail: `${plural(entry.errors, "iteration")} failed`,
      })
    );
  }
  if (entry && entry.late > 0) {
    flags.push(
      flagOf({ tone: "warn", kind: "Late starts", figure: count(entry.late), detail: `${plural(entry.late, "iteration")} started late` })
    );
  }
  if (outside > 0) {
    flags.push(
      flagOf({
        tone: "warn",
        kind: "Outside requests",
        figure: plural(outside, "step"),
        detail:
          outside === 1
            ? "1 step with half or more of its time outside requests"
            : `${outside} steps with half or more of their time outside requests`,
      })
    );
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
  const entry = scenarioEntryOf(record, scenario);
  const flags = scenarioFlagList(record, scenario);
  const failed = thresholdsOf(record, scenario).filter((outcome) => !outcome.passed).length;
  const runs = entry?.latency.count ?? 0;
  return [failed, runs > 0 ? (entry?.errors ?? 0) / runs : 0, flags.filter((flag) => flag.tone === "warn").length];
}

/** Orders scenarios worst first by {@link severityOf}, then by their share of the mix. */
export function worstFirst(record: LoadSummaryRecord): (a: string, b: string) => number {
  const severity = new Map(record.scenarios.map((entry) => [scenarioIdOf(entry), severityOf(record, scenarioIdOf(entry))]));
  const share = new Map(record.scenarios.map((entry) => [scenarioIdOf(entry), entry.share ?? 0]));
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
    .map(scenarioIdOf)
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

/** The metrics that gate errors: with one of them failed on a target, its errors are a failure, not a flag (DL18). */
const ERROR_METRICS = new Set(["errors", "errorRate"]);

/** Where an error was: the period it was due in (none outside them, or when that is not known), its scenario, its step. */
export interface ErrorPlace {
  readonly period?: string | undefined;
  readonly scenario: Pick<ScenarioEntry, "scenario" | "uri">;
  readonly definition?: string | undefined;
}

/**
 * Whether a failed errors or errorRate bound gates an error there (D-218 L1): one of the whole load or of the error's
 * period (D-220), and of the run, the error's scenario, or the step it failed in. The one rule the report reads, for one
 * error and for every count of them.
 */
export const errorsGatedAt = (record: LoadSummaryRecord, at: ErrorPlace): boolean =>
  record.thresholds.some((outcome) => gatesAt(outcome, at));

const gatesAt = (outcome: LoadThresholdOutcome, at: ErrorPlace): boolean =>
  !outcome.passed &&
  ERROR_METRICS.has(outcome.metric) &&
  (outcome.period === undefined || outcome.period === at.period) &&
  (outcome.target === "run" ||
    (outcome.target === "scenario" && namesIt(outcome, at.scenario.scenario, at.scenario.uri)) ||
    (outcome.target === "step" && at.definition !== undefined && namesIt(outcome, at.definition)));

/** A threshold's figure against its bound: `p95 1.55 s against < 1s`. */
export const againstBound = (outcome: LoadThresholdOutcome): string =>
  `${outcome.metric} ${
    outcome.measured === undefined ? "not measured" : formatFigure(outcome.metric, outcome.measured)
  } against ${outcome.bound}`;

/** What is wrong with one step, each a checkable fact as a chip: its failed thresholds first. Empty when nothing is. */
export function stepFlagList(record: LoadSummaryRecord, step: Step): Flag[] {
  const failed = failedWorstFirst(
    record.thresholds.filter(
      (outcome) =>
        (outcome.target === "step" && step.definition !== undefined && outcome.name === step.definition) ||
        (outcome.target === "operation" && step.operations.some((call) => call.key === outcome.name))
    )
  );
  const flags: Flag[] = failed.map(failedChip);
  const stepEntry = scenarioEntryOf(record, scenarioIdOf(step));
  if (step.errors > 0) {
    flags.push(
      flagOf({
        tone: stepEntry === undefined || ungatedErrorsOf(record, stepEntry, step) > 0 ? "warn" : "fail",
        kind: "Errors",
        figure: count(step.errors),
        detail: `${plural(step.errors, "iteration")} failed in this step`,
      })
    );
  }
  const { outsideShare } = breakdownOf(step);
  if (!step.setUp && outsideShare >= OUTSIDE_REQUESTS_FLAG) {
    flags.push(
      flagOf({
        tone: "warn",
        kind: "Outside requests",
        figure: `${Math.round(outsideShare * 100)}%`,
        detail: `${Math.round(outsideShare * 100)}% of this step's time is outside requests`,
      })
    );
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

/** A share of a whole (0 to 1) as a percentage: `13%`, `<1%`. */
export const sharePercent = (share: number): string =>
  share > 0 && share < 0.01 ? "<1%" : `${Math.round(share * 100)}%`;

export type LoadGroup = LoadSummaryRecord["groups"][number];
type Model = LoadGroup["model"];

/** A group in a few words, for a list of several: `feed open 200/s from 1:00`. */
function briefly({ name, model, startAtMs }: LoadGroup): string {
  const from = startAtMs > 0 ? ` from ${moment(startAtMs)}` : "";
  if (model.kind === "closed") return `${name} closed ${plural(model.vus, "user")}${from}`;
  const { top, steady } = openRate(model);
  return `${name} open ${steady ? "" : "up to "}${top}/s${from}`;
}

/** What the load ran, in a few words: its model, or for a load of several groups each of them. */
export function describeLoad({ groups }: LoadSummaryRecord): string {
  const [first] = groups;
  return groups.length === 1 && first ? describeModel(first.model) : `${groups.length} groups: ${groups.map(briefly).join(", ")}`;
}

/** The model in a few words. */
export function describeModel(model: Model): string {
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

/**
 * How long the measured load was to take, as `wallMs` counts it: from the first group to be measured to the latest
 * planned end of any. Unknown when a group has no planned length.
 */
export function plannedMs({ groups }: LoadSummaryRecord): number | undefined {
  const from: number[] = [];
  const to: number[] = [];
  for (const group of groups) {
    const length = modelLength(group.model);
    if (length === undefined) return undefined;
    from.push(group.startAtMs + group.warmUpMs);
    to.push(group.startAtMs + group.warmUpMs + length);
  }
  return from.length === 0 ? undefined : Math.max(...to) - Math.min(...from);
}

/**
 * How many iterations the load planned to run, when every group counts them: a closed model's users times the iterations
 * each was to run. Unknown when a group runs for a time, or has arrivals a second.
 */
export function plannedIterations({ groups }: LoadSummaryRecord): number | undefined {
  let planned = 0;
  for (const { model } of groups) {
    if (model.kind !== "closed" || model.iterations === undefined || model.durationMs !== undefined) return undefined;
    planned += model.vus * model.iterations;
  }
  return planned;
}

/**
 * How far a stopped load got on its plan: `2m 18s of 5m`, or the time alone with no plan. Iterations still running when
 * a schedule ends finish after it, so the time is never said to be past the plan.
 */
export function reachedOfPlanned(record: LoadSummaryRecord): { reached: string; planned?: string } {
  const planned = plannedMs(record);
  return planned === undefined
    ? { reached: duration(record.wallMs) }
    : { reached: duration(Math.min(record.wallMs, planned)), planned: duration(planned) };
}

/**
 * A stopped load on the time it was planned to run, 0 to 100: when the bound began failing and when the load stopped.
 * `undefined` when the model says no duration, or nothing stopped it.
 */
export function stopTimeline(record: LoadSummaryRecord) {
  const by = thresholdStop(record);
  const planned = plannedMs(record);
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
export const thresholdStop = (record: LoadSummaryRecord): Exclude<Stop, { worker: number } | { limit: string }> | undefined => {
  const by = record.stoppedBy;
  return by !== undefined && !("worker" in by) && !("limit" in by) ? by : undefined;
};

/** The duration limit that stopped the load before every iteration ran (PF36), when it did. */
export const limitStop = (record: LoadSummaryRecord): Extract<Stop, { limit: string }> | undefined => {
  const by = record.stoppedBy;
  return by !== undefined && "limit" in by ? by : undefined;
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
    // Two features may share a scenario's full name: its file tells their thresholds apart (AM3609).
    by.uri === outcome.uri &&
    by.metric === outcome.metric &&
    by.bound === outcome.bound &&
    by.period === outcome.period
  );
};

export interface Verdict {
  readonly tone: "pass" | "fail" | "stop" | "neutral";
  readonly label: string;
  readonly headline: string;
  /** How many scenarios have anything flagged: the passing verdict offers them. */
  readonly flagged: number;
  readonly line: string;
  /** The iterations a stopped load abandoned after its grace, said whatever the verdict (D-228): absent when none. */
  readonly abandoned?: string;
  /** The workers the grace ended, whose tear-down did not finish, said whatever the verdict (D-228): absent when none. */
  readonly ended?: string;
}

/** What failed, without its name, so a verdict's length is fixed (D-218 L3): `a step's p95`, `the run's errorRate`. */
const whoseMetric = (outcome: LoadThresholdOutcome): string =>
  `${outcome.target === "run" ? "the run" : outcome.target === "operation" ? "a request" : `a ${outcome.target}`}'s ${outcome.metric}`;

export function verdictOf(record: LoadSummaryRecord): Verdict {
  const failed = failedWorstFirst(record.thresholds);
  const total = record.thresholds.length;
  const flagged = flaggedScenarios(record).length;
  const line = [
    `${plural(record.iterations, "iteration")} of ${plural(record.scenarios.length, "scenario")} in ${duration(record.wallMs)}`,
    describeLoad(record),
    ...(record.arrivals ? [`${plural(record.arrivals.dropped, "arrival")} dropped`] : []),
    record.environment,
    record.targets.join(", "),
  ].join(" · ");
  // A stop the run exits non-zero for (a lost worker, a stopOnFail bound) is red; only an interrupt is amber (D-218).
  // What the grace left behind is said whatever the verdict, and never hidden behind another line (D-228).
  const abandoned = abandonedText(record);
  const ended = endedWorkersText(record);
  const verdict = (tone: Verdict["tone"], label: string, headline: string): Verdict => ({
    tone,
    label,
    headline,
    flagged,
    line,
    ...(abandoned ? { abandoned } : {}),
    ...(ended && ended !== headline ? { ended } : {}),
  });
  const { reached, planned } = reachedOfPlanned(record);
  const at = planned === undefined ? reached : `${reached} of ${planned}`;
  const lost = workerStop(record);
  if (lost) {
    return verdict("fail", "Failed", `Worker ${lost.worker} ended before its share was done, which stopped the load at ${at}.`);
  }
  const limit = limitStop(record);
  if (limit) {
    const planned = plannedIterations(record);
    const ran =
      planned === undefined ? plural(record.iterations, "iteration") : `${count(record.iterations)} of ${plural(planned, "iteration")}`;
    return verdict("fail", "Failed", `Stopped at the ${duration(limit.durationMs)} limit · ${ran}`);
  }
  const by = thresholdStop(record);
  if (by) {
    const outcome = record.thresholds.find((each) => stoppedTheLoad(record, each));
    const what = outcome ? whoseMetric(outcome) : whoseMetric({ ...by, passed: false } as LoadThresholdOutcome);
    return verdict("fail", "Failed", `stopOnFail stopped the load at ${at}: ${what}.`);
  }
  // With nothing finished, a bound fails unmeasured; one still measured (dropped) is judged as any other.
  const shown = record.iterations > 0 ? failed : failed.filter((outcome) => outcome.measured !== undefined);
  const unmeasured = failed.filter((outcome) => outcome.measured === undefined);
  const worstOf = (which: readonly LoadThresholdOutcome[], on = ""): string => {
    const [worst] = which;
    if (!worst) return "";
    return which.length === 1
      ? `1 of ${total} thresholds failed${on}: ${whoseMetric(worst)}.`
      : `${which.length} of ${total} thresholds failed${on}; the worst is ${whoseMetric(worst)}.`;
  };
  const passed = record.thresholds.filter((outcome) => outcome.passed).length;
  const heldOf = (on = ""): string =>
    passed === total
      ? `${total === 1 ? "The 1 threshold held" : `All ${total} thresholds held`}${on}.`
      : `${passed} of ${total} thresholds held${on}.`;
  // An interrupt exits 130 whatever its bounds say: amber, with what it left.
  if (record.stopped) {
    const measuredFailed = failed.filter((outcome) => outcome.measured !== undefined);
    return verdict(
      "stop",
      "Stopped early",
      [
        "The load was stopped before it ran its course.",
        ...(measuredFailed.length > 0 ? [worstOf(measuredFailed, " on what ran")] : passed > 0 ? [heldOf(" on what ran")] : []),
        ...(unmeasured.length > 0 ? [`${plural(unmeasured.length, "threshold")} could not be measured.`] : []),
        ...(record.teardownFailures !== undefined ? ["Teardown failed."] : []),
      ].join(" ")
    );
  }
  if (shown.length > 0) return verdict("fail", "Failed", worstOf(shown));
  // A worker the grace ended fails the run (exit 1) when nothing else did: it lost its last figures, or did not
  // finish its tear-down.
  if (ended) return verdict("fail", "Failed", ended);
  const teardown = record.teardownFailures !== undefined;
  if (record.iterations === 0) {
    if (unmeasured.length > 0) {
      const what = `No iteration finished, so ${plural(unmeasured.length, "threshold")} could not be measured`;
      return verdict("fail", "Failed", teardown ? `${what}, and teardown failed.` : `${what}.`);
    }
    if (teardown) return verdict("fail", "Failed", "No iteration finished, and teardown failed.");
    return verdict("neutral", "No figures", "No iteration finished, so there is nothing to judge.");
  }
  const held = heldOf().slice(0, -1);
  // Nothing else failed and the run still exits non-zero, so it is not passed (PF15).
  if (teardown) return verdict("fail", "Failed", total === 0 ? "Teardown failed." : `${held}, but teardown failed.`);
  return verdict("pass", "Passed", held);
}

// ---- the gate line (D-218 L3) -------------------------------------------------------------------------

/** One threshold as a gate-line row: its chip, its name (on the row, never in the chip), what it measures, its bound. */
export interface GateRow {
  readonly outcome: LoadThresholdOutcome;
  readonly chip: ChipFact;
  readonly name: string;
  readonly mono: boolean;
  /** Where it is and what it measures: `Step in Order a coffee · the step's wall time`. */
  readonly path: string;
  /** `against < 1s`. */
  readonly against: string;
  /** `0.55 s over (55%)`, for a failed row. */
  readonly over?: string | undefined;
  /** The place to open, when the record has one. */
  readonly place?: Place | undefined;
  /** A request that several steps call: each of them, to pick from ("Called by 3 steps"), in the record's order. */
  readonly callers?: readonly GateCaller[] | undefined;
}

/** A step that calls a request a threshold bounds. */
export interface GateCaller {
  readonly name: string;
  readonly scenario: string;
  readonly place: Place;
}

export interface Gate {
  /** Worst first, by overshoot. */
  readonly failed: readonly GateRow[];
  readonly held: readonly GateRow[];
  /** `scenario p95, request p95, run rate`: what the held ones measure, each once. */
  readonly heldMeasures: string;
  /** Flags across the run, amber: worth a look, not failing. */
  readonly flags: readonly Flag[];
}

/** Where a threshold's evidence is: the first step it names or calls, or its scenario. */
function placeOf(record: LoadSummaryRecord, outcome: LoadThresholdOutcome): Place | undefined {
  if (outcome.target === "scenario") {
    const entry = entryNamed(record, outcome);
    return entry ? { scenario: scenarioIdOf(entry) } : undefined;
  }
  const step = record.steps.find((each) =>
    outcome.target === "step"
      ? each.definition !== undefined && each.definition === outcome.name
      : outcome.target === "operation" && each.operations.some((call) => call.key === outcome.name)
  );
  return step ? stepPlace(step) : undefined;
}

/** The groups of a load with two or more (D-220), by name: what the scenarios narrow to and a threshold's path names. */
export const groupNamesOf = (record: LoadSummaryRecord): string[] =>
  record.groups.length > 1 ? record.groups.map((group) => group.name) : [];

/** What a threshold bounds, in a path: `Scenario in search` for a scenario of a load with groups. */
function levelOf(record: LoadSummaryRecord, outcome: LoadThresholdOutcome): string {
  const group = outcome.target === "scenario" && groupNamesOf(record).length > 0 ? entryNamed(record, outcome)?.group : undefined;
  return group === undefined ? LEVEL_WORD[outcome.target] : `${LEVEL_WORD[outcome.target]} in ${group}`;
}

function gateRow(record: LoadSummaryRecord, outcome: LoadThresholdOutcome): GateRow {
  const step =
    outcome.target === "step"
      ? record.steps.find((each) => each.definition !== undefined && each.definition === outcome.name)
      : undefined;
  return {
    outcome,
    chip: outcome.passed
      ? {
          tone: "info",
          kind: "Held",
          measure: `${LEVEL[outcome.target]} ${outcome.metric}`,
          figure: outcome.measured === undefined ? "not measured" : formatFigure(outcome.metric, outcome.measured),
          detail: `${outcome.name ?? "The run"} ${againstBound(outcome)}${inPeriod(outcome)}`,
        }
      : failedChip(outcome),
    name: step ? stepName(step) : outcome.name ?? "Whole run",
    mono: outcome.target === "operation",
    // A period's threshold says its period where another says what it measures (D-220).
    path: `${step ? `${LEVEL_WORD.step} in ${step.scenario}` : levelOf(record, outcome)} · ${
      outcome.period === undefined ? MEASURES[step ? "step" : outcome.target] : `in ${outcome.period}`
    }`,
    against: `against ${outcome.bound}`,
    ...(outcome.passed ? {} : { over: overText(outcome) }),
    place: placeOf(record, outcome),
    ...callersOf(record, outcome),
  };
}

/** The steps that call a bounded request, when there is more than one of them to choose from. */
function callersOf(record: LoadSummaryRecord, outcome: LoadThresholdOutcome): { callers?: GateCaller[] } {
  if (outcome.target !== "operation") return {};
  const callers = record.steps
    .filter((step) => !step.setUp && step.operations.some((call) => call.key === outcome.name))
    .map((step) => ({ name: stepName(step), scenario: step.scenario, place: stepPlace(step) }));
  return callers.length > 1 ? { callers } : {};
}

/** The run's flags, added up: its errors no threshold gates, its late starts, its steps mostly outside requests. */
export function runFlags(record: LoadSummaryRecord): Flag[] {
  const ungated = ungatedErrors(record);
  const late = record.scenarios.reduce((sum, entry) => sum + entry.late, 0);
  const outside = record.steps.filter((step) => !step.setUp && breakdownOf(step).outsideShare >= OUTSIDE_REQUESTS_FLAG).length;
  return [
    ...(ungated > 0 ? [flagOf({ tone: "warn", kind: "Errors", figure: count(ungated), detail: `${plural(ungated, "iteration")} failed, and no threshold gates them` })] : []),
    ...(late > 0 ? [flagOf({ tone: "warn", kind: "Late starts", figure: count(late), detail: `${plural(late, "iteration")} started late` })] : []),
    ...(outside > 0
      ? [flagOf({ tone: "warn", kind: "Outside requests", figure: plural(outside, "step"), detail: `${plural(outside, "step")} with half or more of their time outside requests` })]
      : []),
  ];
}

/**
 * Of a scenario's errors, or of one of its steps', those no failed errors bound gates, by `errorsGatedAt`'s rule. The
 * whole load's figures say each step's errors; a period's say each scenario's, and each step definition's pooled across
 * the scenarios that use it. Periods do not overlap, and an iteration fails in one step, so the scopes split the errors,
 * except where the record cannot say whose a period's pooled errors are: there only the errors it shows are gated count,
 * and none is counted twice, so a failure is never hidden.
 */
export const ungatedErrorsOf = (record: LoadSummaryRecord, entry: ScenarioEntry, step?: Step): number => {
  const id = scenarioIdOf(entry);
  const rows = stepsOf(record, id);
  const mine = step === undefined ? rows : rows.filter((each) => each.index === step.index);
  const errors = step === undefined ? entry.errors : step.errors;
  // Over the whole load: all of them, when a bound gates them as the scenario's; else those of the steps one gates.
  if (errorsGatedAt(record, { scenario: entry })) return 0;
  const wholeAt = (definition: string | undefined) => errorsGatedAt(record, { scenario: entry, definition });
  const inGatedSteps = mine.filter((each) => wholeAt(each.definition)).reduce((sum, each) => sum + each.errors, 0);
  let left = Math.max(0, errors - inGatedSteps);
  // What of the scenario's errors is outside these: its other steps', and its gated steps'.
  const outside = entry.errors - errors + inGatedSteps;
  for (const period of record.periods ?? []) {
    if (left === 0) break;
    const at = (definition?: string): ErrorPlace => ({ period: period.name, scenario: entry, definition });
    if (errorsGatedAt(record, at())) {
      // The scenario's errors while it was due, less any that may be outside these.
      const inPeriod = period.scenarios.find((each) => each.id === id)?.errors ?? 0;
      left -= Math.min(left, Math.max(0, inPeriod - outside));
      continue;
    }
    // A step's errors in the period, pooled across scenarios, less any that may be of another scenario's steps.
    for (const definition of new Set(mine.filter((each) => !wholeAt(each.definition)).map((each) => each.definition))) {
      if (definition === undefined || !errorsGatedAt(record, at(definition))) continue;
      const pooled = period.steps.find((each) => each.definition === definition)?.errors ?? 0;
      const elsewhere = record.steps
        .filter((each) => each.definition === definition && !mine.includes(each))
        .reduce((sum, each) => sum + each.errors, 0);
      left -= Math.min(left, Math.max(0, pooled - elsewhere));
    }
  }
  return left;
};

/** The load's errors no failed errors bound gates: its scenarios', each counted as its row is. */
const ungatedErrors = (record: LoadSummaryRecord): number =>
  record.scenarios.reduce((sum, entry) => sum + ungatedErrorsOf(record, entry), 0);

/** The gate line: the failed thresholds worst first, the held ones, and the run's flags (D-218 L3, DL19 to DL21). */
export function gateOf(record: LoadSummaryRecord): Gate {
  // With nothing finished, a bound fails unmeasured and the gate leaves it out; one still measured (dropped) stays.
  const failed = failedWorstFirst(record.thresholds).filter(
    (outcome) => record.iterations > 0 || outcome.measured !== undefined
  );
  const held = record.thresholds.filter((outcome) => outcome.passed);
  const measures = [...new Set(held.map((outcome) => `${LEVEL[outcome.target]} ${outcome.metric}`))];
  return {
    failed: failed.map((outcome) => gateRow(record, outcome)),
    held: held.map((outcome) => gateRow(record, outcome)),
    heldMeasures: measures.length > 4 ? `${measures.slice(0, 4).join(", ")}, …` : measures.join(", "),
    flags: runFlags(record),
  };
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
  const inRequests = operations.reduce((sum, part) => sum + part.ms, 0) + (other?.ms ?? 0);
  const outsideMs = Math.max(0, meanMs - inRequests);
  // Calls run side by side can take longer in all than the step: then nothing is outside, the parts add up to more
  // than the mean, and every share is of their sum, so none passes 100%.
  const partsMs = Math.max(meanMs, inRequests);
  return { meanMs, operations, other, outsideMs, partsMs, overlaps: inRequests > meanMs * (1 + OVERLAP) };
}

/** A rounded step's parts as a line, by time: the top {@link NAMED_PARTS} named, the rest folded, then outside. */
export function wallLineOf(step: Step): string {
  const { operations, other, outsideMs, overlaps } = roundedBreakdown(step);
  const byTime = [...operations].sort((a, b) => b.ms - a.ms);
  const named = byTime.slice(0, NAMED_PARTS);
  const rest = byTime.slice(NAMED_PARTS);
  const restCount = rest.length + (other?.operations ?? 0);
  const restMs = rest.reduce((sum, part) => sum + part.ms, 0) + (other?.ms ?? 0);
  return [
    ...named.map((part) => `${part.key} ${count(part.ms)}${part.calls > 1 ? ` (${plural(part.calls, "call")})` : ""}`),
    ...(restCount > 0 ? [`${plural(restCount, "other request")} ${count(restMs)}`] : []),
    `outside requests ${count(outsideMs)}`,
    ...(overlaps ? ["calls overlap, so the parts add up to more"] : []),
  ].join(" · ");
}

/** A scenario's mean iteration time: its steps', and the rest (the start delay and the gaps between steps). */
export function iterationBreakdown(record: LoadSummaryRecord, scenario: string) {
  const entry = scenarioEntryOf(record, scenario);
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

/**
 * The time threshold a chart draws: an upper bound on this scenario, or on this step definition. Never a period's: a
 * chart is of the whole load's figures.
 */
export const chartBound = (
  record: LoadSummaryRecord,
  target: "scenario" | "step",
  name: string | undefined,
  uri?: string
): LoadThresholdOutcome | undefined => {
  const bounds = record.thresholds.filter(
    (outcome) =>
      outcome.target === target &&
      outcome.period === undefined &&
      namesIt(outcome, name, uri) &&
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

/** A place in the scenario list: a scenario (its identity, {@link scenarioIdOf}), and one of its steps. */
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

const stepPlace = (step: Step): Place => ({ scenario: scenarioIdOf(step), step: step.index });

/** The thresholds on the operations a step calls, as evidence. */
const requestThresholds = (record: LoadSummaryRecord, step: Step) =>
  record.thresholds.filter(
    (outcome) => outcome.target === "operation" && step.operations.some((call) => call.key === outcome.name)
  );

/** Whether an error group's place is the scenario or one of its steps: not another whose name begins with its name. */
const isWithin = (where: string, scenario: string): boolean => where === scenario || where.startsWith(`${scenario} › `);

const errorEvidence = (record: LoadSummaryRecord, scenario?: string): Lead["groups"] => {
  const items = errorGroupsOf(record)
    .filter((group) => scenario === undefined || isWithin(group.where, scenario))
    .slice(0, 3)
    .map((group): Evidence => ({ path: group.where, text: group.message, mono: true, figure: count(group.count), sub: "errors" }));
  return items.length > 0 ? [{ title: "Errors, by count", items }] : [];
};

/**
 * A failed dropped bound's evidence: each group's dropped arrivals, from the load's series, most first, with when they
 * fell and the worst second; a period's bound, of that period's seconds. None from a record without a series.
 */
const dropEvidence = (record: LoadSummaryRecord, outcome: LoadThresholdOutcome): Lead["groups"] => {
  const series = record.series;
  if (!series) return [];
  const period = record.periods?.find((each) => each.name === outcome.period);
  const field = series.groupFields.indexOf("dropped");
  const points = series.points.filter((point) => period === undefined || (point.t >= period.fromMs && point.t < period.toMs));
  const byGroup = record.groups.flatMap((group, index) => {
    const drops = points
      .map((point) => ({ t: point.t, dropped: point.groups[index]?.[field] ?? 0 }))
      .filter((each) => each.dropped > 0);
    const [first] = drops;
    const last = drops.at(-1);
    if (!first || !last) return [];
    const total = drops.reduce((sum, each) => sum + each.dropped, 0);
    const worst = drops.reduce((most, each) => (each.dropped > most.dropped ? each : most), first);
    const when =
      drops.length === 1
        ? `at ${moment(first.t)}`
        : `${moment(first.t)}–${moment(last.t + series.windowMs)}, most at ${moment(worst.t)} (${count(worst.dropped)})`;
    return [{ total, item: { text: group.name, figure: count(total), sub: `dropped · ${when}` } as Evidence }];
  });
  const items = byGroup.sort((a, b) => b.total - a.total).map((each) => each.item);
  return items.length > 0 ? [{ title: "Dropped arrivals, by group", items }] : [];
};

/** The steps a step threshold's definition ran, in record order: its places. */
const placesOf = (record: LoadSummaryRecord, outcome: LoadThresholdOutcome): Step[] =>
  record.steps.filter((step) => step.definition !== undefined && step.definition === outcome.name);

/**
 * What a step bound measures of one place, as the bound judges it: the time its metric reads, its error rate (errors
 * over its runs), or its errors. `undefined` for a time or a rate with nothing run.
 */
const placeFigureOf = (record: LoadSummaryRecord, metric: string, step: Step): number | undefined => {
  if (metricKind(metric) === "time") return statOf(step.latency, record.histogram, metric);
  if (metric === "errorRate") return step.latency.count > 0 ? step.errors / step.latency.count : undefined;
  return step.errors;
};

/** A place's figure for ranking: nothing measured ranks last. */
const boundFigureOf = (record: LoadSummaryRecord, outcome: LoadThresholdOutcome, step: Step): number =>
  placeFigureOf(record, outcome.metric, step) ?? 0;

/** A step bound's places worst first by what the bound measures, so the one it failed on leads. */
const placesWorstFirst = (record: LoadSummaryRecord, outcome: LoadThresholdOutcome, steps: readonly Step[]): Step[] =>
  [...steps].sort((a, b) => boundFigureOf(record, outcome, b) - boundFigureOf(record, outcome, a));

/** The place a failed step bound is worst in, as the lead ranks it, and how many places there are. */
export interface WorstPlace {
  readonly step: Step;
  readonly of: number;
}

/**
 * The place a failed step bound is worst in (D-216): the one its lead ranks first, whose slow iterations explain the
 * failure. `undefined` when two places tie for worst, rather than guess, and when the threshold is not a step's.
 */
export function worstPlaceOf(record: LoadSummaryRecord, outcome: LoadThresholdOutcome): WorstPlace | undefined {
  if (outcome.target !== "step") return undefined;
  const places = placesOf(record, outcome);
  const [worst, next] = placesWorstFirst(record, outcome, places);
  if (!worst) return undefined;
  if (next && boundFigureOf(record, outcome, next) === boundFigureOf(record, outcome, worst)) return undefined;
  return { step: worst, of: places.length };
}

function stepLead(record: LoadSummaryRecord, outcome: LoadThresholdOutcome, steps: readonly Step[]) {
  const [step] = steps;
  if (!step || steps.length > 1) {
    // Its places worst first by what the bound measures, so the one it failed on is among those shown.
    const worst = placesWorstFirst(record, outcome, steps);
    return {
      name: outcome.name as string,
      context: `Step in ${plural(steps.length, "place")} · ${MEASURES.step}`,
      note: "",
      groups: [
        {
          title: `Steps this definition ran, ${outcome.metric} of the step`,
          items: worst.slice(0, 5).map((each): Evidence => {
            const value = placeFigureOf(record, outcome.metric, each);
            const kind = metricKind(outcome.metric);
            return {
              path: each.scenario,
              text: stepName(each),
              figure:
                value === undefined
                  ? "not measured"
                  : kind === "time"
                  ? fmtMs(value)
                  : kind === "percentage"
                  ? formatFigure(outcome.metric, value)
                  : plural(each.errors, "error"),
              sub: MEASURES.step,
              place: stepPlace(each),
            };
          }),
        },
      ],
    };
  }
  const { meanMs, operations, other, outsideMs, partsMs, overlaps } = roundedBreakdown(step);
  const part = (name: string, ms: number, sub: string, mono: boolean, tone?: "outside"): Evidence => ({
    text: name,
    mono,
    figure: `${count(ms)} ms`,
    sub: `${sharePercent(partsMs > 0 ? ms / partsMs : 0)} · ${sub}`,
    percent: within(ms, partsMs),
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
      path: `Request threshold · ${each.passed ? "passed" : "failed"}${inPeriod(each)}`,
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
      ? `, and its request thresholds pass: ${requests.map((each) => `${each.name} ${againstBound(each)}${inPeriod(each)}`).join("; ")}`
      : "";
  return {
    name: stepName(step),
    context: `Step in ${step.scenario} · ${MEASURES.step}`,
    note: `${sharePercent(breakdownOf(step).outsideShare)} of this step's mean wall time is outside requests${passing}.`,
    groups: [
      {
        title: overlaps
          ? `Where the step's time goes, mean ${count(meanMs)} ms · its calls overlap, so they add up to ${count(partsMs)} ms`
          : `Where the step's time goes, mean ${count(meanMs)} ms`,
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
  // The record keeps the file the load resolved the name to, so two scenarios of one name are never confused.
  const entry = entryNamed(record, outcome);
  const id = entry ? scenarioIdOf(entry) : name;
  const context = `Scenario · ${MEASURES.scenario}`;
  if (!entry || entry.latency.count === 0) return { name, context, note: "", groups: [] };
  if (metricKind(outcome.metric) !== "time") {
    return { name, context, note: "", groups: errorEvidence(record, name) };
  }
  const runs = entry.latency.count;
  const mean = entry.latency.sum / runs;
  const steps = stepsOf(record, id).filter((step) => !step.setUp);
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

/** Where an operation's calls came from: its steps, and outside any step. */
function fromWhere(callers: readonly Step[], inSteps: number, outside: number): string {
  const [only] = callers;
  const one = callers.length === 1 && only ? `${stepName(only)} in ${only.scenario}` : undefined;
  if (outside === 0) return one ? `, all from one step: ${one}` : ` from ${plural(callers.length, "step")}`;
  if (callers.length === 0) return ", all outside any step";
  return `: ${count(inSteps)} from ${one ? `one step, ${one}` : plural(callers.length, "step")}, and ${count(outside)} outside any step`;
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
  // A bounded operation's calls are never folded into a step's other requests: what its steps do not account for was
  // called outside any step, by hooks.
  const inSteps = callers.reduce((sum, step) => sum + (step.operations.find((call) => call.key === name)?.count ?? 0), 0);
  const outside = Math.max(0, calls - inSteps);
  const from = fromWhere(callers, inSteps, outside);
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
              title: outcome.period === undefined ? "The request, over the whole run" : `The request, in ${outcome.period}`,
              items: [
                {
                  // The record counts what each call ended with over the whole run only.
                  path: outcome.period === undefined ? outcomes : undefined,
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
      ? stepLead(record, outcome, placesOf(record, outcome))
      : outcome.target === "scenario"
      ? scenarioLead(record, outcome)
      : outcome.target === "operation"
      ? operationLead(record, outcome)
      : {
          name: "Whole run",
          context: `Run · ${MEASURES.run}`,
          note: "",
          groups:
            outcome.metric === "dropped"
              ? dropEvidence(record, outcome)
              : metricKind(outcome.metric) === "percentage" || metricKind(outcome.metric) === "count"
              ? errorEvidence(record)
              : [],
        };
  const over = overText(outcome);
  // A period's figure is its own; the record breaks time down for the whole run only.
  const periodNote =
    outcome.period === undefined ? "" : `Judged on ${outcome.period}; the breakdown below is of the whole run.`;
  const note = [over ? `${over}.` : "", periodNote, body.note].filter(Boolean).join(" ");
  const max = Math.max(figure, measured ?? 0) * 1.06;
  return {
    ...body,
    context: outcome.period === undefined ? body.context : `${body.context} · in ${outcome.period}`,
    note,
    mono: outcome.target === "operation",
    bar:
      measured === undefined || max <= 0
        ? undefined
        : { figure: within(measured, max), bound: within(figure, max), max: formatFigure(outcome.metric, max) },
  };
}

// ---- what an iteration's time is spent on (D-216) ----------------------------------------------------

/** How many operations are named before the rest fold into "other requests" (D-217). */
export const NAMED_PARTS = 4;
/** Two mixes differ when one part's share of the time differs by this much, 0 to 1, or more. */
export const MIX_DIFFERS = 0.1;
/** Parts that add up to more than the step's time by more than this share say that its calls overlap. */
const OVERLAP = 0.02;

/** Each part's mean time over some iterations of a step, and their own mean time. */
export interface Composition {
  readonly iterations: number;
  /** Operation key to its mean time, in ms. */
  readonly operations: ReadonlyMap<string, number>;
  /** The mean time of the operations the record folds (D-217), and how many they are. */
  readonly otherMs: number;
  readonly otherOperations: number;
  readonly outsideMs: number;
  /** The iterations' own mean time, in ms. */
  readonly stepMs: number;
  /** Their calls ran side by side, so the parts add up to more than `stepMs`: shares are of the parts' sum. */
  readonly overlaps: boolean;
}

const sumOf = (values: Iterable<number>): number => {
  let sum = 0;
  for (const value of values) sum += value;
  return sum;
};

/** A composition from the record's array: one figure per operation, then other requests, then outside requests. */
function compositionOf(step: Step, row: readonly number[], iterations: number, stepMs: number): Composition {
  const keys = step.operations.map((call) => call.key);
  const operations = new Map(keys.map((key, at) => [key, (row[at] ?? 0) / iterations]));
  const otherMs = (row[keys.length] ?? 0) / iterations;
  const outsideMs = (row[keys.length + 1] ?? 0) / iterations;
  return {
    iterations,
    operations,
    otherMs,
    otherOperations: otherMs > 0 ? (step.otherOperations?.operations ?? 0) : 0,
    outsideMs,
    stepMs,
    overlaps: sumOf(operations.values()) + otherMs + outsideMs > stepMs * (1 + OVERLAP),
  };
}

/**
 * The mean composition of the iterations in chart bars `from` to `to` of a step (record bar indices), or `undefined`
 * when the record keeps no parts for them. Their own time is read from the histogram, at each bucket's middle.
 */
function barComposition(step: Step, scale: HistogramScale, from: number, to: number): Composition | undefined {
  const parts = step.parts;
  if (!parts) return undefined;
  const row: number[] = [];
  for (let bar = Math.max(from, parts.offset); bar <= Math.min(to, parts.offset + parts.bars.length - 1); bar += 1) {
    (parts.bars[bar - parts.offset] ?? []).forEach((ms, at) => {
      row[at] = (row[at] ?? 0) + ms;
    });
  }
  let iterations = 0;
  let stepMs = 0;
  for (const [index, count] of bucketsOf(step.latency)) {
    const bar = Math.floor(index / BUCKETS_PER_BAR);
    if (bar < from || bar > to) continue;
    iterations += count;
    stepMs += count * scale.floorMs * scale.growth ** (index + 0.5);
  }
  if (iterations === 0 || row.length === 0) return undefined;
  return compositionOf(step, row, iterations, stepMs / iterations);
}

/** A band the record works out exactly (`p40-p60`, `past-p95`, `over-bound`), as a composition. */
function bandComposition(step: Step, name: string): (Composition & { readonly bound?: string }) | undefined {
  const band = step.bands?.find((each) => each.band === name);
  if (!band) return undefined;
  const row = [...band.operations, band.otherMs, band.outsideMs].map((ms) => ms * band.iterations);
  return {
    ...compositionOf(step, row, band.iterations, band.meanMs),
    ...(band.bound !== undefined ? { bound: band.bound } : {}),
  };
}

/** One part of a mix, in the order a step's legend gives. */
export interface MixPart {
  /** The operation's key; `undefined` for the time outside requests, `"other"` for the folded rest. */
  readonly key: string | undefined;
  readonly label: string;
  readonly meanMs: number;
  /** Its share of the parts' sum, 0 to 1: never over 1, also when calls overlap. */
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
  const restMs = sumOf(rest.map((key) => composition.operations.get(key) ?? 0)) + composition.otherMs;
  const restCount = rest.length + composition.otherOperations;
  const total = sumOf(composition.operations.values()) + composition.otherMs + composition.outsideMs;
  const share = (ms: number): number => (total > 0 ? ms / total : 0);
  return [
    ...named.map((key, at): MixPart => {
      const ms = composition.operations.get(key) ?? 0;
      return { key, label: key, meanMs: ms, share: share(ms), tone: `part-${at}` };
    }),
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
  return (
    partsOf(means, order)
      .filter((part) => part.key === undefined || part.meanMs > 0)
      .map((part) => ` · ${part.label} ${fmtMs(part.meanMs)}`)
      .join("") + (means.overlaps ? " · calls overlap" : "")
  );
}

/** One of the two bars that compare the slow iterations with the typical ones. */
export interface MixBar {
  /** `Typical (around p50)`, `Slowest 5%` or `Over the bound`. */
  readonly label: string;
  readonly iterations: number;
  /** The mean time of these iterations, in ms. */
  readonly meanMs: number;
  /** The sum of their parts' means: more than `meanMs` when their calls overlap. */
  readonly partsMs: number;
  readonly overlaps: boolean;
  /** Its length on the two bars' one scale, the parts' sum, 0 to 100. */
  readonly width: number;
  readonly parts: readonly MixPart[];
  /** Every figure in words, for a screen reader and for anyone who cannot tell the colours apart. */
  readonly text: string;
}

export interface TailVsTypical {
  readonly typical: MixBar;
  readonly tail: MixBar;
}

/**
 * What the slowest iterations of a step spend their time on, against the typical ones (D-216): the record's bands,
 * worked out exactly when it was written (p40 to p60, and past p95 or past the step's bound). Means, which add up; a
 * percentile is never split. `undefined` when the record keeps no bands, or when the two mixes match: no part's share
 * differs by {@link MIX_DIFFERS} or more. When calls overlap, the parts add up to more than the step's time: shares
 * are of their sum, so none passes 100%, the bar is drawn to the sum, and the words say so.
 */
export function tailVsTypicalOf(step: Step): TailVsTypical | undefined {
  const typical = bandComposition(step, "p40-p60");
  const tail = bandComposition(step, "over-bound") ?? bandComposition(step, "past-p95");
  if (!typical || !tail) return undefined;
  const order = operationOrder(step);
  const typicalParts = partsOf(typical, order);
  const tailParts = partsOf(tail, order);
  const differs = tailParts.some((part, at) => Math.abs(part.share - (typicalParts[at]?.share ?? 0)) >= MIX_DIFFERS);
  if (!differs) return undefined;
  const partsSum = (mix: readonly MixPart[]): number => sumOf(mix.map((part) => part.meanMs));
  const longest = Math.max(partsSum(typicalParts), partsSum(tailParts), Number.MIN_VALUE);
  const bar = (label: string, composition: Composition, mix: readonly MixPart[]): MixBar => {
    const partsMs = partsSum(mix);
    const overlap = composition.overlaps
      ? `; its calls overlap, so their parts add up to ${fmtMs(partsMs)}`
      : "";
    return {
      label,
      iterations: composition.iterations,
      meanMs: composition.stepMs,
      partsMs,
      overlaps: composition.overlaps,
      width: (partsMs / longest) * 100,
      parts: mix,
      text: `${label}: ${plural(composition.iterations, "iteration")}, ${fmtMs(composition.stepMs)} on average${overlap}: ${mix
        .map((part) => `${part.label} ${fmtMs(part.meanMs)} (${sharePercent(part.share)})`)
        .join(", ")}.`,
    };
  };
  return {
    typical: bar("Typical (around p50)", typical, typicalParts),
    tail: bar(tail.bound !== undefined ? "Over the bound" : "Slowest 5%", tail, tailParts),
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
  const entry = scenarioEntryOf(record, scenario);
  const steps = stepsOf(record, scenario).filter((step) => !step.setUp);
  const bars = [...(entry ? [entry.latency] : []), ...steps.map((step) => step.latency)].flatMap((histogram) =>
    bucketsOf(histogram).map(([index]) => Math.floor(index / BUCKETS_PER_BAR))
  );
  for (const bound of [
    chartBound(record, "scenario", nameOf(record, scenario), scenarioEntryOf(record, scenario)?.uri),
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
  /** The bound drawn failed: only then are its tail and its line red (DL17). A held bound is neutral. */
  readonly boundFailed: boolean;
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
  for (const [index, total] of bucketsOf(histogram)) {
    const at = Math.min(size - 1, Math.max(0, Math.floor(index / BUCKETS_PER_BAR) - shared.low));
    counts[at] = (counts[at] as number) + total;
  }
  // A bar at an edge also holds what lies past it, so its parts do too.
  const barsOf = (at: number): [number, number] => [
    at === 0 ? Number.NEGATIVE_INFINITY : shared.low + at,
    at === size - 1 ? Number.POSITIVE_INFINITY : shared.low + at,
  ];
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
      )})${compositionText(step && iterations > 0 ? barComposition(step, scale, ...barsOf(at)) : undefined)}`,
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
    tailWord: bound
      ? bound.passed
        ? `over the bound (${bound.bound}), which held`
        : `over the bound (${bound.bound}), which failed`
      : "slowest 5%, past p95",
    overBound: bound !== undefined,
    boundFailed: bound !== undefined && !bound.passed,
    scaleNote: `Growing time scale: each bar spans ${Math.round(
      (scale.growth ** BUCKETS_PER_BAR - 1) * 100
    )}% more time than the one before`,
  };
}
