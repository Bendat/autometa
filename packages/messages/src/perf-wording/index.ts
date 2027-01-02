/**
 * The words a load's groups and periods are said in (design performance-mode PF52, PF56, D-220), shared by the terminal
 * summary of `autometa perf` and the report's Load tab: the text of each row, the order rows take and how many are
 * shown. Strings and order only, from a load-summary record: no markup, no colour, and nothing loaded beside it, so the
 * report's browser app can import it. Each surface places the words, and reads and writes its own figures.
 */
import type {
  LoadEndedWorker,
  LoadHistogram,
  LoadSummaryGroup,
  LoadSummaryModel,
  LoadSummaryPeriod,
  LoadSummaryRecord,
  LoadTeardownFailure,
  LoadThresholdOutcome,
  LoadThresholdTarget,
} from "../media-types.js";

// ---- figures and names --------------------------------------------------------------------------------

/** A whole number with its thousands: `59,800`. */
export const count = (value: number): string => Math.round(value).toLocaleString("en-GB");

/** `1 user`, `2 users`. */
export const plural = (value: number, one: string, many = `${one}s`): string => `${count(value)} ${value === 1 ? one : many}`;

/** A duration a person set or waited: `100 ms`, `30 s`, `5m`, `1m 48s`. */
export function duration(ms: number): string {
  if (ms < 1000) return ms < 1 ? "<1 ms" : `${Math.round(ms)} ms`;
  const seconds = Math.round(ms / 100) / 10;
  if (seconds < 60) return `${seconds} s`;
  const whole = Math.round(seconds);
  const minutes = Math.floor(whole / 60);
  return whole % 60 === 0 ? `${minutes}m` : `${minutes}m ${whole % 60}s`;
}

/** A moment of the load's clock as `m:ss`: `1:05`. */
export const moment = (ms: number): string => {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** What a metric's figure is: a time, a percentage, a count, or a rate a second. */
export const metricKind = (metric: string): "time" | "percentage" | "count" | "rate" =>
  metric === "errorRate"
    ? "percentage"
    : metric === "errors" || metric === "dropped"
    ? "count"
    : metric === "rate"
    ? "rate"
    : "time";

/** What a threshold bounds, as a row's path says it. */
export const LEVEL_WORD: Record<LoadThresholdTarget, string> = {
  run: "Run",
  scenario: "Scenario",
  step: "Step",
  operation: "Request",
};

/** A scenario's identity in a load (D-217): its feature's file and its full name. */
export const scenarioIdOf = (entry: { readonly scenario: string; readonly uri?: string | undefined }): string =>
  entry.uri === undefined ? entry.scenario : `${entry.uri}#${entry.scenario}`;

/**
 * Whether a threshold names this thing: by name, and for a scenario by its feature file too when both say one, so two
 * scenarios of one name in two features are never confused (AM3609).
 */
export const namesIt = (outcome: LoadThresholdOutcome, name: string | undefined, uri?: string): boolean =>
  name !== undefined &&
  outcome.name === name &&
  (outcome.target !== "scenario" || outcome.uri === undefined || uri === undefined || outcome.uri === uri);

/** A step as it reads: `When I read the menu`. */
export const stepName = (step: { readonly keyword: string; readonly text: string }): string => `${step.keyword} ${step.text}`;

// ---- groups -------------------------------------------------------------------------------------------

/** An open model's highest arrival rate, and whether it holds that rate throughout. */
export function openRate(model: Extract<LoadSummaryModel, { kind: "open" }>): { top: number; steady: boolean } {
  const top = Math.max(0, ...model.stages.map((stage) => Math.max(stage.from, stage.to)));
  return { top, steady: model.stages.every((stage) => stage.from === top && stage.to === top) };
}

/** How long a model was to run, when it says: a closed model that counts iterations does not. */
export function modelLength(model: LoadSummaryModel): number | undefined {
  if (model.kind === "open") {
    return model.stages.reduce((sum, stage) => sum + stage.durationMs, 0);
  }
  return model.durationMs;
}

/**
 * A group's row: `feed · open, 200 a second · starts 1:00 · measured from 1:15 · for 5m`. It starts when it was
 * declared to; after a warm-up it is measured from later.
 */
export function groupText({ name, model, startAtMs, warmUpMs }: LoadSummaryGroup): string {
  let shape: string;
  if (model.kind === "open") {
    const { top, steady } = openRate(model);
    shape = `open, ${steady ? "" : "up to "}${top} a second`;
  } else {
    const pacing = model.pacingMs === undefined ? "" : `, ${duration(model.pacingMs)} pacing`;
    shape = `closed, ${plural(model.vus, "user")}${pacing}`;
  }
  const length = modelLength(model);
  return [
    name,
    shape,
    `starts ${moment(startAtMs)}`,
    ...(warmUpMs > 0 ? [`measured from ${moment(startAtMs + warmUpMs)}`] : []),
    ...(model.kind === "closed" && model.iterations !== undefined ? [`${count(model.iterations)} iterations each`] : []),
    ...(length !== undefined ? [`for ${duration(length)}`] : []),
  ].join(" · ");
}

/** A group's row with what the record holds of its run: its iterations, and its errors when it had any. */
export function groupRunText(record: LoadSummaryRecord, group: LoadSummaryGroup): string {
  const errors = record.scenarios.reduce((sum, each) => (each.group === group.name ? sum + each.errors : sum), 0);
  return [groupText(group), plural(group.iterations, "iteration"), ...(errors > 0 ? [plural(errors, "error")] : [])].join(" · ");
}

// ---- latency without a schedule -----------------------------------------------------------------------

export interface ServiceTimeText {
  /** `Latency of search is service time: …`, without a name when it holds for every group. */
  readonly line: string;
  /** It holds for every group of the load. */
  readonly every: boolean;
}

/**
 * The words for the groups whose latency is their service time (PF7): in a closed model without pacing no iteration is
 * due before it starts. `undefined` when every group has a schedule.
 */
export function serviceTimeText(groups: readonly LoadSummaryGroup[]): ServiceTimeText | undefined {
  const names = groups.filter(({ model }) => model.kind === "closed" && model.pacingMs === undefined).map(({ name }) => name);
  if (names.length === 0) return undefined;
  const every = names.length === groups.length;
  const last = names[names.length - 1] as string;
  const named = names.length === 1 ? last : `${names.slice(0, -1).join(", ")} and ${last}`;
  return {
    line: `Latency${every ? "" : ` of ${named}`} is service time: a closed model without pacing has no schedule (see one suite, two modes).`,
    every,
  };
}

// ---- periods ------------------------------------------------------------------------------------------

/** How many compared targets are shown before the rest are counted, or folded. */
export const PERIOD_ROWS_SHOWN = 5;

/** How a surface reads and writes a row's figures. */
export interface PeriodFigures {
  /** A time metric (`p95`, `max`, `mean`) of a histogram, or `undefined` when nothing was recorded in it. */
  readonly measure: (histogram: LoadHistogram, metric: string) => number | undefined;
  /** A time as the surface writes it. */
  readonly format: (ms: number) => string;
}

/** One period's figures for a target beside the baseline's. */
export interface PeriodComparisonText {
  /** `API alone → API under the feed`. */
  readonly path: string;
  /** `p95 120 ms → 480 ms (×4.0)`. */
  readonly figures: string;
}

export interface PeriodRowText {
  readonly target: LoadThresholdTarget;
  /** The scenario's full name, the step's words, the operation's key, or `Whole run`. */
  readonly name: string;
  /** A scenario's feature file, when another scenario has its name. */
  readonly file?: string;
  /** `Request · API alone → API under the feed`, or the level alone when nothing is compared. */
  readonly path: string;
  /** `API alone → API under the feed`: the comparison the row leads with, when it has one. */
  readonly change?: string;
  readonly figures: string;
  /** There is no baseline: `figures` says each period's figure. */
  readonly sideBySide: boolean;
  /** The failed period thresholds on the target, in the record's order. */
  readonly failures: readonly LoadThresholdOutcome[];
  /** With a baseline and three periods or more: the comparisons that changed less than the one the row leads with. */
  readonly others: readonly PeriodComparisonText[];
}

export interface PeriodsText {
  /** `API alone 0:00-1:00 (baseline) · API under the feed 1:30-6:00`. */
  readonly line: string;
  /** In the order they are read: past a period's bound first, then the larger change against the baseline. */
  readonly rows: readonly PeriodRowText[];
}

/** A target's entry in one period. */
interface Entry {
  readonly latency: LoadHistogram;
  readonly errors: number;
}

/** Something a row compares: the whole run, a request, a step or a scenario. */
interface Compared {
  readonly target: LoadThresholdTarget;
  readonly name: string;
  readonly file?: string;
  /** `Scenario in search`, `Step in Order a coffee`, `Request`, `Run`. */
  readonly level: string;
  /** Whether a threshold is on it. */
  readonly judged: (outcome: LoadThresholdOutcome) => boolean;
  /** What it measured in a period: nothing, when nothing of it was due in the period. */
  readonly in: (period: LoadSummaryPeriod) => Entry | undefined;
}

/** Two histograms of one scale as one. */
function added(a: LoadHistogram, b: LoadHistogram): LoadHistogram {
  if (a.count === 0) return b;
  if (b.count === 0) return a;
  const offset = Math.min(a.offset ?? 0, b.offset ?? 0);
  const end = Math.max((a.offset ?? 0) + a.counts.length, (b.offset ?? 0) + b.counts.length);
  const counts = new Array<number>(end - offset).fill(0);
  for (const each of [a, b]) {
    each.counts.forEach((value, at) => {
      const into = (each.offset ?? 0) - offset + at;
      counts[into] = (counts[into] as number) + value;
    });
  }
  return {
    count: a.count + b.count,
    sum: a.sum + b.sum,
    min: Math.min(a.min ?? Number.POSITIVE_INFINITY, b.min ?? Number.POSITIVE_INFINITY),
    max: Math.max(a.max ?? 0, b.max ?? 0),
    offset,
    counts,
  };
}

/** The whole run in a period: its scenarios, added. */
const wholeIn = (period: LoadSummaryPeriod): Entry | undefined =>
  period.scenarios.length === 0
    ? undefined
    : period.scenarios.reduce<Entry>(
        (sum, each) => ({ latency: added(sum.latency, each.latency), errors: sum.errors + each.errors }),
        { latency: { count: 0, sum: 0, counts: [] }, errors: 0 }
      );

const isTime = (outcome: LoadThresholdOutcome): boolean => metricKind(outcome.metric) === "time";

/** The scenarios due in any period. */
function scenariosCompared(record: LoadSummaryRecord, periods: readonly LoadSummaryPeriod[]): Compared[] {
  const grouped = record.groups.length > 1;
  return record.scenarios
    .filter((scenario) => periods.some((period) => period.scenarios.some((each) => each.id === scenarioIdOf(scenario))))
    .map((scenario) => {
      const id = scenarioIdOf(scenario);
      // Two scenarios of one name, in two features: each says its file.
      const twin = record.scenarios.filter((each) => each.scenario === scenario.scenario).length > 1;
      const file = twin ? scenario.uri : undefined;
      const level = grouped ? `${LEVEL_WORD.scenario} in ${scenario.group}` : LEVEL_WORD.scenario;
      return {
        target: "scenario",
        name: scenario.scenario,
        ...(file === undefined ? {} : { file }),
        level: file === undefined ? level : `${level} · ${file}`,
        judged: (outcome) => outcome.target === "scenario" && namesIt(outcome, scenario.scenario, scenario.uri),
        in: (period) => period.scenarios.find((each) => each.id === id),
      };
    });
}

/** What the periods hold, in the order rows take when nothing else orders them. */
function targetsOf(record: LoadSummaryRecord, periods: readonly LoadSummaryPeriod[]): Compared[] {
  // The whole run has a row only when a threshold bounds its time: its scenarios already say the rest.
  const whole: Compared[] = record.thresholds.some((outcome) => outcome.target === "run" && isTime(outcome))
    ? [{ target: "run", name: "Whole run", level: LEVEL_WORD.run, judged: (outcome) => outcome.target === "run", in: wholeIn }]
    : [];
  const keys = [...new Set(periods.flatMap((period) => period.operations.map((each) => each.key)))];
  const operations = keys.map(
    (key): Compared => ({
      target: "operation",
      name: key,
      level: LEVEL_WORD.operation,
      judged: (outcome) => outcome.target === "operation" && outcome.name === key,
      in: (period) => period.operations.find((each) => each.key === key),
    })
  );
  const definitions = [...new Set(periods.flatMap((period) => period.steps.map((each) => each.definition)))];
  const steps = definitions.map((definition): Compared => {
    const [first, ...more] = record.steps.filter((step) => step.definition === definition);
    // A definition one step ran reads as that step's words; more than one, as the definition.
    const only = more.length === 0 ? first : undefined;
    return {
      target: "step",
      name: only ? stepName(only) : definition,
      level: only ? `${LEVEL_WORD.step} in ${only.scenario}` : LEVEL_WORD.step,
      judged: (outcome) => outcome.target === "step" && outcome.name === definition,
      in: (period) => period.steps.find((each) => each.definition === definition),
    };
  });
  return [...whole, ...operations, ...steps, ...scenariosCompared(record, periods)];
}

/** The time a row compares: that of its bound, a failed period's first, else p95. */
function metricOf(record: LoadSummaryRecord, compared: Compared): string {
  const timed = record.thresholds.filter((outcome) => compared.judged(outcome) && isTime(outcome));
  const bound =
    timed.find((outcome) => outcome.period !== undefined && !outcome.passed) ??
    timed.find((outcome) => outcome.period !== undefined) ??
    timed[0];
  return bound?.metric ?? "p95";
}

/** A period's figure for a row, and its errors. */
interface Side {
  readonly value: number | undefined;
  readonly errors: number;
}

/** `×4.0`, `×12`: how many times the baseline's. */
const timesText = (ratio: number): string => `×${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}`;

/** Larger changes first; what cannot be compared last. */
const byChange = (a: { ratio: number | undefined }, b: { ratio: number | undefined }): number =>
  (b.ratio ?? -1) - (a.ratio ?? -1);

interface Ranked {
  readonly row: PeriodRowText;
  readonly ratio: number | undefined;
}

/** A target past a period's bound first, so the cut never hides it; then the larger change. */
const byNeed = (a: Ranked, b: Ranked): number =>
  Number(b.row.failures.length > 0) - Number(a.row.failures.length > 0) || byChange(a, b);

function rank(
  record: LoadSummaryRecord,
  periods: readonly LoadSummaryPeriod[],
  compared: Compared,
  { measure, format }: PeriodFigures
): Ranked {
  const metric = metricOf(record, compared);
  const sideOf = (period: LoadSummaryPeriod): Side => {
    const entry = compared.in(period);
    return { value: entry && measure(entry.latency, metric), errors: entry?.errors ?? 0 };
  };
  const figureText = (value: number | undefined): string => (value === undefined ? "not measured" : format(value));
  const { target, name, file, level, judged } = compared;
  const facts = {
    target,
    name,
    ...(file === undefined ? {} : { file }),
    failures: record.thresholds.filter((outcome) => outcome.period !== undefined && !outcome.passed && judged(outcome)),
  };
  const baseline = periods.find((period) => period.baseline);
  if (!baseline) {
    const sides = periods.map((period) => {
      const { value, errors } = sideOf(period);
      const failed = errors > 0 ? `, ${plural(errors, "error")}` : "";
      return `${period.name} ${metric} ${figureText(value)}${failed}`;
    });
    return {
      row: { ...facts, path: level, figures: sides.join(" · "), sideBySide: true, others: [] },
      ratio: undefined,
    };
  }
  const before = sideOf(baseline);
  const changes = periods
    .filter((period) => period !== baseline)
    .map((period) => {
      const after = sideOf(period);
      const ratio =
        before.value !== undefined && after.value !== undefined && before.value > 0 ? after.value / before.value : undefined;
      const times = ratio === undefined ? "" : ` (${timesText(ratio)})`;
      const errors = before.errors + after.errors > 0 ? ` · errors ${before.errors} → ${after.errors}` : "";
      return {
        ratio,
        path: `${baseline.name} → ${period.name}`,
        figures: `${metric} ${figureText(before.value)} → ${figureText(after.value)}${times}${errors}`,
      };
    })
    .sort(byChange);
  const [lead, ...others] = changes;
  return {
    row: {
      ...facts,
      ...(lead ? { path: `${level} · ${lead.path}`, change: lead.path } : { path: level }),
      // A load of one period, the baseline, has nothing to compare it with.
      figures: lead ? lead.figures : `${metric} ${figureText(before.value)}`,
      sideBySide: false,
      others: others.map(({ path, figures }) => ({ path, figures })),
    },
    ratio: lead?.ratio,
  };
}

/** The words of a load's periods, or `undefined` for a load without any. */
export function periodsText(record: LoadSummaryRecord, figures: PeriodFigures): PeriodsText | undefined {
  const { periods } = record;
  if (!periods || periods.length === 0) return undefined;
  return {
    line: periods
      .map(({ name, fromMs, toMs, baseline }) => `${name} ${moment(fromMs)}-${moment(toMs)}${baseline ? " (baseline)" : ""}`)
      .join(" · "),
    rows: targetsOf(record, periods)
      .map((compared) => rank(record, periods, compared, figures))
      .sort(byNeed)
      .map(({ row }) => row),
  };
}

/**
 * A row as lines of plain text: `listMenu p95 120 ms → 480 ms (×4.0) · API alone → API under the feed`, then its other
 * comparisons, one a line.
 */
export function periodRowLines({ name, file, figures, change, sideBySide, others }: PeriodRowText): string[] {
  const named = file === undefined ? name : `${name} (${file})`;
  const lead = sideBySide
    ? `${named} · ${figures}`
    : [`${named} ${figures}`, ...(change === undefined ? [] : [change])].join(" · ");
  return [lead, ...others.map((other) => `${other.figures} · ${other.path}`)];
}

/** The rows shown, and the words for the rest when there are more. */
export function cutPeriodRows<T>(rows: readonly T[]): { readonly shown: readonly T[]; readonly more?: string } {
  const hidden = rows.length - PERIOD_ROWS_SHOWN;
  return hidden > 0 ? { shown: rows.slice(0, PERIOD_ROWS_SHOWN), more: `… and ${hidden} more` } : { shown: rows };
}

// ---- a tear-down that failed --------------------------------------------------------------------------

/** What failed, and in how many of the load's own virtual users (`vu`) or worker processes, save what runs once. */
const teardownParts = (failure: LoadTeardownFailure): string[] => {
  if (failure.kind === "worker") {
    return [`worker ${failure.worker}`];
  }
  if (failure.kind === "timeout") {
    return [...(failure.during ? [placeText(failure.during)] : []), plural(failure.count, "worker")];
  }
  const what = failure.kind === "fixture" ? `fixture "${failure.name}" (${failure.scope})` : `hook "${failure.name}"`;
  if (failure.count === 0) {
    return [what, "the smoke pass only"];
  }
  // What the whole run does once has no workers or users to count.
  if (failure.kind === "fixture" ? failure.scope === "run" : failure.hook === "afterRun") {
    return [what];
  }
  const unit = failure.kind === "fixture" && failure.scope === "vu" ? "user" : "worker";
  return [what, plural(failure.count, unit), ...(failure.smokePass ? ["and the smoke pass"] : [])];
};

type TeardownPlace = NonNullable<Extract<LoadTeardownFailure, { kind: "timeout" }>["during"]>;

const placeText = ({ kind, name }: TeardownPlace): string => `${kind} "${name}"`;

/**
 * What a tear-down still running when the grace ran out says (D-228): `the tear-down was still running fixture "db"
 * when the 30 s grace ran out`, the fixture or hook left out when it is not known.
 */
export const teardownTimeoutError = (graceMs: number, during?: TeardownPlace): string =>
  `the tear-down was still running ${during ? `${placeText(during)} ` : ""}when the ${duration(graceMs)} grace ran out`;

/** A worker the grace ended while it still waited on its iterations: the figures miss what it measured last. */
const endedDuringLoad = (ended: LoadEndedWorker): boolean => ended.during === "load";

/** `1`, `1 and 3`, `1, 2 and 4`. */
const listed = (numbers: readonly number[]): string =>
  numbers.length === 1 ? String(numbers[0]) : `${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`;

/**
 * Whether a load's figures hold everything its iterations measured: not when a worker was lost with its share (a
 * `stoppedBy` worker), nor when the grace ended one still waiting on its iterations (D-228).
 */
export const figuresComplete = (record: Pick<LoadSummaryRecord, "stoppedBy" | "endedWorkers">): boolean =>
  !(record.stoppedBy !== undefined && "worker" in record.stoppedBy) && !record.endedWorkers.some(endedDuringLoad);

/**
 * The iterations a load's grace abandoned (D-228): `3 iterations were still running when the 30 s grace ran out, and were
 * abandoned.`, "at least" when a worker the grace ended during the load had some, as its last window saw them. None
 * when it abandoned none.
 */
export function abandonedText(record: Pick<LoadSummaryRecord, "abandoned" | "graceMs" | "endedWorkers">): string | undefined {
  const { abandoned, graceMs, endedWorkers } = record;
  if (abandoned <= 0) return undefined;
  const iterations = `${endedWorkers.some(endedDuringLoad) ? "At least " : ""}${plural(abandoned, "iteration")}`;
  return `${iterations} ${abandoned === 1 ? "was" : "were"} still running when the ${duration(graceMs)} grace ran out, and ${
    abandoned === 1 ? "was" : "were"
  } abandoned.`;
}

/**
 * The workers a load's grace ended (D-228), those ended with iterations still running first: `Worker 2 was ended after
 * the 30 s grace with iterations still running: its figures since its last report are lost, and its teardown did not
 * run.`, then `Worker 1 was ended after the 30 s grace; its teardown did not finish.` None when it ended none.
 */
export function endedWorkersText(record: Pick<LoadSummaryRecord, "graceMs" | "endedWorkers">): string | undefined {
  const { graceMs, endedWorkers } = record;
  const grace = `after the ${duration(graceMs)} grace`;
  const numbersOf = (during: LoadEndedWorker["during"]): number[] =>
    endedWorkers.filter((each) => each.during === during).map((each) => each.worker);
  const inLoad = numbersOf("load");
  const inTeardown = numbersOf("teardown");
  const sentences = [
    ...(inLoad.length === 0
      ? []
      : inLoad.length === 1
      ? [`Worker ${listed(inLoad)} was ended ${grace} with iterations still running: its figures since its last report are lost, and its teardown did not run.`]
      : [`Workers ${listed(inLoad)} were ended ${grace} with iterations still running: their figures since their last reports are lost, and their teardowns did not run.`]),
    ...(inTeardown.length === 0
      ? []
      : inTeardown.length === 1
      ? [`Worker ${listed(inTeardown)} was ended ${grace}; its teardown did not finish.`]
      : [`Workers ${listed(inTeardown)} were ended ${grace}; their teardowns did not finish.`]),
  ];
  return sentences.length > 0 ? sentences.join(" ") : undefined;
}

/**
 * A failed tear-down in one line: `Teardown failed · fixture "session" (vu) · 200 users · the figures are complete`.
 * `figuresComplete: false` where they are not (see {@link figuresComplete}), or the load did not start.
 */
export function teardownText(failure: LoadTeardownFailure, options: { readonly figuresComplete?: boolean } = {}): string {
  return [
    failure.kind === "timeout" ? `Teardown timed out after the ${duration(failure.graceMs)} grace` : "Teardown failed",
    ...teardownParts(failure),
    ...(options.figuresComplete === false ? [] : ["the figures are complete"]),
  ].join(" · ");
}

// ---- the load's own processes falling behind (PF25) ---------------------------------------------------

type Generator = NonNullable<LoadSummaryRecord["generator"]>;

/** Of the processes that ran iterations: their delay is in the latencies they measured. */
export const generatorBottleneckText = ({ loopDelayP99Ms, overloadedWindows }: Pick<Generator, "loopDelayP99Ms" | "overloadedWindows">): string =>
  `The load generator may have been the bottleneck: its event loop was held up by ${duration(loopDelayP99Ms)} (p99) for ${duration(overloadedWindows * 1000)}, so the latencies include its own queueing; fewer virtual users, or more workers, would measure the target more truly.`;

/**
 * How late an iteration may start and still be on time. A start can be no more prompt than the generator's event loop,
 * which generator health holds healthy while its p99 delay stays under the same 50 ms: later than that, the schedule
 * itself slipped (an arrival waited for a free user, a paced user fell behind, the generator was overloaded). Either
 * way, an iteration's latency counts from when it was due.
 */
export const LATE_START_MS = 50;

/** The iterations of a scenario that started late, as the summary and the Load tab say them. */
export const lateStartsText = (late: number): string => `${plural(late, "iteration")} started more than ${duration(LATE_START_MS)} late`;

/** Of the main process of a load with workers: it runs no iteration, so no latency holds its delay. */
export const mainProcessLagText = ({ loopDelayP99Ms }: Pick<NonNullable<Generator["mainProcess"]>, "loopDelayP99Ms">): string =>
  `The main process fell behind merging the workers' figures (loop delay p99 ${duration(loopDelayP99Ms)}); the live line and the stop checks may lag.`;

// ---- assertion records kept under load ----------------------------------------------------------------

/** Said of a load that recorded every iteration's assertions, so its latencies are read as holding that cost. */
export const assertionRecordsText = ({ assertionRecords }: Pick<LoadSummaryRecord, "assertionRecords">): string | undefined =>
  assertionRecords === "all" ? "Assertion records were kept in every iteration: latencies include their cost." : undefined;
