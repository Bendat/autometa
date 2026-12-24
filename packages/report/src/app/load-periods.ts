// The Periods card (performance-mode PF56, D-220): what each target measured in each period, compared with the baseline
// when one is declared. Pure functions of the record, as `load-summary.ts` is.
import type { LoadHistogram, LoadSummaryRecord, LoadThresholdOutcome } from "@autometa/messages";

import type { ChipFact } from "./language.js";
import {
  failedChip,
  failedWorstFirst,
  formatFigure,
  groupNamesOf,
  LEVEL_WORD,
  metricKind,
  moment,
  namesIt,
  plural,
  scenarioIdOf,
  statOf,
  stepName,
} from "./load-summary.js";

type Period = NonNullable<LoadSummaryRecord["periods"]>[number];
type Target = LoadThresholdOutcome["target"];

/** One period's figures for a target beside the baseline's: `p95 120 ms → 480 ms (×4.0)`. */
export interface Comparison {
  /** `API alone → API under the feed`. */
  readonly path: string;
  readonly figures: string;
}

export interface PeriodRow {
  readonly name: string;
  readonly mono: boolean;
  /** `Request · API alone → API under the feed`, or the level alone with no baseline. */
  readonly path: string;
  readonly figures: string;
  /** A period threshold on it failed: only then is the row red (D-218). */
  readonly failed: boolean;
  /** The worst failed period threshold on it. */
  readonly chip?: ChipFact;
  /** With a baseline and three periods or more: the comparisons that changed less than the one the row leads with. */
  readonly others: readonly Comparison[];
}

export interface PeriodsCard {
  /** `API alone 0:00-1:00 (baseline) · API under the feed 1:30-6:00`. */
  readonly line: string;
  readonly rows: readonly PeriodRow[];
}

/** A target's entry in one period. */
interface Entry {
  readonly latency: LoadHistogram;
  readonly errors: number;
}

/** Something a row compares: a scenario, a step or operation a threshold names, or the whole run. */
interface Compared {
  readonly target: Target;
  readonly name: string;
  readonly mono: boolean;
  /** `Scenario in search`, `Step in Order a coffee`, `Request`, `Run`. */
  readonly level: string;
  /** Whether a threshold is on it. */
  readonly judged: (outcome: LoadThresholdOutcome) => boolean;
  /** What it measured in a period: nothing, when nothing of it was due in the period. */
  readonly in: (period: Period) => Entry | undefined;
}

/** Two histograms of one scale as one. */
function added(a: LoadHistogram, b: LoadHistogram): LoadHistogram {
  if (a.count === 0) return b;
  if (b.count === 0) return a;
  const offset = Math.min(a.offset ?? 0, b.offset ?? 0);
  const end = Math.max((a.offset ?? 0) + a.counts.length, (b.offset ?? 0) + b.counts.length);
  const counts = new Array<number>(end - offset).fill(0);
  for (const each of [a, b]) {
    each.counts.forEach((count, at) => {
      const into = (each.offset ?? 0) - offset + at;
      counts[into] = (counts[into] as number) + count;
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
const wholeIn = (period: Period): Entry | undefined =>
  period.scenarios.length === 0
    ? undefined
    : period.scenarios.reduce<Entry>(
        (sum, each) => ({ latency: added(sum.latency, each.latency), errors: sum.errors + each.errors }),
        { latency: { count: 0, sum: 0, counts: [] }, errors: 0 }
      );

/** What the periods hold, in the order rows take when nothing else orders them. */
function targetsOf(record: LoadSummaryRecord, periods: readonly Period[]): Compared[] {
  const targets: Compared[] = [];
  const bounds = record.thresholds;
  // The whole run has a row only when a threshold bounds its time: its scenarios already say the rest.
  if (bounds.some((outcome) => outcome.target === "run" && metricKind(outcome.metric) === "time")) {
    targets.push({
      target: "run",
      name: "Whole run",
      mono: false,
      level: LEVEL_WORD.run,
      judged: (outcome) => outcome.target === "run",
      in: wholeIn,
    });
  }
  const keys = [...new Set(periods.flatMap((period) => period.operations.map((each) => each.key)))];
  for (const key of keys) {
    targets.push({
      target: "operation",
      name: key,
      mono: true,
      level: LEVEL_WORD.operation,
      judged: (outcome) => outcome.target === "operation" && outcome.name === key,
      in: (period) => period.operations.find((each) => each.key === key),
    });
  }
  const definitions = [...new Set(periods.flatMap((period) => period.steps.map((each) => each.definition)))];
  for (const definition of definitions) {
    const uses = record.steps.filter((step) => step.definition === definition);
    const [first] = uses;
    targets.push({
      target: "step",
      // A definition one step ran reads as that step's words; more than one, as the definition.
      name: first && uses.length === 1 ? stepName(first) : definition,
      mono: false,
      level: first && uses.length === 1 ? `${LEVEL_WORD.step} in ${first.scenario}` : LEVEL_WORD.step,
      judged: (outcome) => outcome.target === "step" && outcome.name === definition,
      in: (period) => period.steps.find((each) => each.definition === definition),
    });
  }
  const grouped = groupNamesOf(record).length > 0;
  for (const scenario of record.scenarios) {
    const id = scenarioIdOf(scenario);
    if (!periods.some((period) => period.scenarios.some((each) => each.id === id))) continue;
    // Two scenarios of one name, in two features: each says its file.
    const twin = record.scenarios.filter((each) => each.scenario === scenario.scenario).length > 1 && scenario.uri !== undefined;
    const level = grouped ? `${LEVEL_WORD.scenario} in ${scenario.group}` : LEVEL_WORD.scenario;
    targets.push({
      target: "scenario",
      name: scenario.scenario,
      mono: false,
      level: twin ? `${level} · ${scenario.uri}` : level,
      judged: (outcome) => outcome.target === "scenario" && namesIt(outcome, scenario.scenario, scenario.uri),
      in: (period) => period.scenarios.find((each) => each.id === id),
    });
  }
  return targets;
}

/** The time a row compares: that of its bound, a failed period's first, else p95. */
function metricOf(record: LoadSummaryRecord, compared: Compared): string {
  const timed = record.thresholds.filter((outcome) => compared.judged(outcome) && metricKind(outcome.metric) === "time");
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

const sideOf = (record: LoadSummaryRecord, compared: Compared, period: Period, metric: string): Side => {
  const entry = compared.in(period);
  return {
    value: entry ? statOf(entry.latency, record.histogram, metric) : undefined,
    errors: entry?.errors ?? 0,
  };
};

const figureText = (metric: string, value: number | undefined): string =>
  value === undefined ? "not measured" : formatFigure(metric, value);

/** `×4.0`, `×12`: how many times the baseline's. */
const timesText = (ratio: number): string => `×${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}`;

/** How many times the baseline's figure, when both sides have one. Higher is worse: these are times. */
const ratioOf = (before: Side, after: Side): number | undefined =>
  before.value !== undefined && after.value !== undefined && before.value > 0 ? after.value / before.value : undefined;

/** Larger changes first; what cannot be compared last. */
const byChange = (a: { ratio: number | undefined }, b: { ratio: number | undefined }): number =>
  (b.ratio ?? -1) - (a.ratio ?? -1);

interface Ranked extends PeriodRow {
  readonly ratio: number | undefined;
}

/** A target past a period's bound first, so the cut never hides it; then the larger change. */
const byNeed = (a: Ranked, b: Ranked): number => Number(b.failed) - Number(a.failed) || byChange(a, b);

function rowOf(record: LoadSummaryRecord, periods: readonly Period[], compared: Compared): Ranked {
  const metric = metricOf(record, compared);
  const failures = failedWorstFirst(
    record.thresholds.filter((outcome) => outcome.period !== undefined && compared.judged(outcome))
  );
  const [worst] = failures;
  const row = {
    name: compared.name,
    mono: compared.mono,
    failed: worst !== undefined,
    ...(worst ? { chip: failedChip(worst) } : {}),
  };
  const baseline = periods.find((period) => period.baseline);
  if (!baseline) {
    const sides = periods.map((period) => {
      const { value, errors } = sideOf(record, compared, period, metric);
      const failed = errors > 0 ? `, ${plural(errors, "error")}` : "";
      return `${period.name} ${metric} ${figureText(metric, value)}${failed}`;
    });
    return { ...row, path: compared.level, figures: sides.join(" · "), others: [], ratio: undefined };
  }
  const before = sideOf(record, compared, baseline, metric);
  const changes = periods
    .filter((period) => period !== baseline)
    .map((period) => {
      const after = sideOf(record, compared, period, metric);
      const ratio = ratioOf(before, after);
      const times = ratio === undefined ? "" : ` (${timesText(ratio)})`;
      const errors = before.errors + after.errors > 0 ? ` · errors ${before.errors} → ${after.errors}` : "";
      return {
        ratio,
        path: `${baseline.name} → ${period.name}`,
        figures: `${metric} ${figureText(metric, before.value)} → ${figureText(metric, after.value)}${times}${errors}`,
      };
    })
    .sort(byChange);
  const [lead, ...others] = changes;
  return {
    ...row,
    path: lead ? `${compared.level} · ${lead.path}` : compared.level,
    // A load of one period, the baseline, has nothing to compare it with.
    figures: lead ? lead.figures : `${metric} ${figureText(metric, before.value)}`,
    others: others.map(({ path, figures }) => ({ path, figures })),
    ratio: lead?.ratio,
  };
}

/**
 * The Periods card, or `undefined` for a load without periods. A target past a period's bound first. With a baseline,
 * then the worst change first; without one, each period's figures side by side.
 */
export function periodsOf(record: LoadSummaryRecord): PeriodsCard | undefined {
  const { periods } = record;
  if (!periods || periods.length === 0) return undefined;
  const rows = targetsOf(record, periods).map((compared) => rowOf(record, periods, compared));
  // With no baseline nothing has a change, so only the failed rows move.
  const ordered = rows.sort(byNeed);
  return {
    line: periods
      .map(({ name, fromMs, toMs, baseline }) => `${name} ${moment(fromMs)}-${moment(toMs)}${baseline ? " (baseline)" : ""}`)
      .join(" · "),
    rows: ordered.map(({ ratio: _ratio, ...row }) => row),
  };
}
