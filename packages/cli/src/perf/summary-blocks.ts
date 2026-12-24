/**
 * The groups and periods blocks of a load's terminal summary (design performance-mode PF52, PF56, D-220), read from the
 * load-summary record, as the report reads it. The words and the order are those of the report's Run details rows and
 * Periods card (`@autometa/report`, `app/load-summary.ts` and `app/load-periods.ts`), copied here since the cli does not
 * depend on the report: change them together. Figures are written as the rest of the terminal summary writes them.
 */
import { perfMetricKind } from "@autometa/config";
import type { LoadHistogram, LoadSummaryRecord, LoadThresholdOutcome } from "@autometa/messages";

import { formatMs } from "./format-ms";
import { LatencyHistogram } from "./histogram";
import { loadScenarioId } from "./load-runtime";
import { formatClock } from "./model";

type Group = LoadSummaryRecord["groups"][number];
type Period = NonNullable<LoadSummaryRecord["periods"]>[number];
type Scenario = LoadSummaryRecord["scenarios"][number];

/** How many compared targets are listed before the rest are counted, as the report's card shows before its fold. */
const PERIOD_ROWS_SHOWN = 5;

const count = (value: number): string => value.toLocaleString("en-GB");
const plural = (value: number, one: string): string => `${count(value)} ${value === 1 ? one : `${one}s`}`;

// ---- groups -------------------------------------------------------------------------------------------

/** A length or pacing as the report's rows write it: `100 ms`, `30 s`, `5m`, `1m 48s`. */
function lengthText(ms: number): string {
  if (ms < 1000) return ms < 1 ? "<1 ms" : `${Math.round(ms)} ms`;
  const seconds = Math.round(ms / 100) / 10;
  if (seconds < 60) return `${seconds} s`;
  const whole = Math.round(seconds);
  const minutes = Math.floor(whole / 60);
  return whole % 60 === 0 ? `${minutes}m` : `${minutes}m ${whole % 60}s`;
}

/** A group's row in the report's Run details: what it ran, when it started, when it was measured from and how long. */
function groupFacts({ name, model, startAtMs, warmUpMs }: Group): string[] {
  let shape: string;
  let length: number | undefined;
  if (model.kind === "open") {
    const top = Math.max(0, ...model.stages.map((stage) => Math.max(stage.from, stage.to)));
    const steady = model.stages.every((stage) => stage.from === top && stage.to === top);
    shape = `open, ${steady ? "" : "up to "}${top} a second`;
    length = model.stages.reduce((sum, stage) => sum + stage.durationMs, 0);
  } else {
    const pacing = model.pacingMs === undefined ? "" : `, ${lengthText(model.pacingMs)} pacing`;
    shape = `closed, ${plural(model.vus, "user")}${pacing}`;
    length = model.durationMs;
  }
  return [
    name,
    shape,
    `starts ${formatClock(startAtMs)}`,
    ...(warmUpMs > 0 ? [`measured from ${formatClock(startAtMs + warmUpMs)}`] : []),
    ...(model.kind === "closed" && model.iterations !== undefined ? [`${count(model.iterations)} iterations each`] : []),
    ...(length !== undefined ? [`for ${lengthText(length)}`] : []),
  ];
}

/** The `Groups` block: a line a group, with what it ran and failed. Nothing for a load of one group. */
export function groupLines(record: LoadSummaryRecord): string[] {
  if (record.groups.length < 2) return [];
  return [
    "Groups",
    ...record.groups.map((group) => {
      const errors = record.scenarios.reduce((sum, each) => (each.group === group.name ? sum + each.errors : sum), 0);
      const facts = [...groupFacts(group), plural(group.iterations, "iteration"), ...(errors > 0 ? [plural(errors, "error")] : [])];
      return `  ${facts.join(" · ")}`;
    }),
  ];
}

// ---- periods ------------------------------------------------------------------------------------------

/** What a target measured in a period. */
interface Entry {
  readonly latency: LatencyHistogram;
  readonly errors: number;
}

/** Something a row compares: the whole run, a request, a step or a scenario. */
interface Compared {
  readonly name: string;
  /** Whether a threshold is on it. */
  readonly judged: (outcome: LoadThresholdOutcome) => boolean;
  /** Nothing, when nothing of it was due in the period. */
  readonly in: (period: Period) => Entry | undefined;
}

const entryOf = (entry: { readonly latency: LoadHistogram; readonly errors: number } | undefined): Entry | undefined =>
  entry && { latency: LatencyHistogram.fromCounts(entry.latency), errors: entry.errors };

/** The whole run in a period: its scenarios, added. */
const wholeIn = (period: Period): Entry | undefined =>
  period.scenarios.length === 0
    ? undefined
    : {
        latency: period.scenarios.reduce(
          (all, each) => all.merge(LatencyHistogram.fromCounts(each.latency)),
          new LatencyHistogram()
        ),
        errors: period.scenarios.reduce((sum, each) => sum + each.errors, 0),
      };

const isTime = (outcome: LoadThresholdOutcome): boolean => perfMetricKind(outcome.metric) === "time";

/** The scenarios due in any period. Two of one name, in two features, each say their file. */
function scenariosCompared(record: LoadSummaryRecord, periods: readonly Period[]): Compared[] {
  const idOf = (scenario: Scenario): string => loadScenarioId({ uri: scenario.uri, fullName: scenario.scenario });
  return record.scenarios
    .filter((scenario) => periods.some((period) => period.scenarios.some((each) => each.id === idOf(scenario))))
    .map((scenario) => {
      const twin = scenario.uri !== undefined && record.scenarios.filter((each) => each.scenario === scenario.scenario).length > 1;
      return {
        name: twin ? `${scenario.scenario} (${scenario.uri})` : scenario.scenario,
        judged: (outcome) =>
          outcome.target === "scenario" &&
          outcome.name === scenario.scenario &&
          (outcome.uri === undefined || scenario.uri === undefined || outcome.uri === scenario.uri),
        in: (period) => entryOf(period.scenarios.find((each) => each.id === idOf(scenario))),
      };
    });
}

/** What the periods hold, in the order rows take when nothing else orders them. */
function targetsOf(record: LoadSummaryRecord, periods: readonly Period[]): Compared[] {
  // The whole run has a row only when a threshold bounds its time: its scenarios already say the rest.
  const whole: Compared[] = record.thresholds.some((outcome) => outcome.target === "run" && isTime(outcome))
    ? [{ name: "Whole run", judged: (outcome) => outcome.target === "run", in: wholeIn }]
    : [];
  const keys = [...new Set(periods.flatMap((period) => period.operations.map((each) => each.key)))];
  const operations = keys.map(
    (key): Compared => ({
      name: key,
      judged: (outcome) => outcome.target === "operation" && outcome.name === key,
      in: (period) => entryOf(period.operations.find((each) => each.key === key)),
    })
  );
  const definitions = [...new Set(periods.flatMap((period) => period.steps.map((each) => each.definition)))];
  const steps = definitions.map((definition): Compared => {
    const [first, ...more] = record.steps.filter((step) => step.definition === definition);
    return {
      // A definition one step ran reads as that step's words; more than one, as the definition.
      name: first && more.length === 0 ? `${first.keyword} ${first.text}` : definition,
      judged: (outcome) => outcome.target === "step" && outcome.name === definition,
      in: (period) => entryOf(period.steps.find((each) => each.definition === definition)),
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

/** A time metric's figure (`p95`, `max`, `mean`), or `undefined` when nothing was measured. */
function timeOf(latency: LatencyHistogram, metric: string): number | undefined {
  if (metric === "max") return latency.max;
  return metric.startsWith("p") ? latency.percentile(Number(metric.slice(1))) : latency.mean;
}

/** A period's figure for a row, and its errors. */
interface Side {
  readonly value: number | undefined;
  readonly errors: number;
}

const sideOf = (compared: Compared, period: Period, metric: string): Side => {
  const entry = compared.in(period);
  return { value: entry && timeOf(entry.latency, metric), errors: entry?.errors ?? 0 };
};

const figureText = (value: number | undefined): string => (value === undefined ? "not measured" : formatMs(value));

/** `×4.0`, `×12`: how many times the baseline's. */
const timesText = (ratio: number): string => `×${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}`;

/** Larger changes first; what cannot be compared last. */
const byChange = (a: { ratio: number | undefined }, b: { ratio: number | undefined }): number =>
  (b.ratio ?? -1) - (a.ratio ?? -1);

interface Row {
  /** A period threshold on it failed. */
  readonly failed: boolean;
  readonly line: string;
  /** With a baseline and three periods or more: the comparisons that changed less than the one the row leads with. */
  readonly others: readonly string[];
  readonly ratio: number | undefined;
}

/** A target past a period's bound first, so the cut never hides it; then the larger change. */
const byNeed = (a: Row, b: Row): number => Number(b.failed) - Number(a.failed) || byChange(a, b);

function rowOf(record: LoadSummaryRecord, periods: readonly Period[], compared: Compared): Row {
  const metric = metricOf(record, compared);
  const failed = record.thresholds.some(
    (outcome) => outcome.period !== undefined && !outcome.passed && compared.judged(outcome)
  );
  const baseline = periods.find((period) => period.baseline);
  if (!baseline) {
    const sides = periods.map((period) => {
      const { value, errors } = sideOf(compared, period, metric);
      const failures = errors > 0 ? `, ${plural(errors, "error")}` : "";
      return `${period.name} ${metric} ${figureText(value)}${failures}`;
    });
    return { failed, line: [compared.name, ...sides].join(" · "), others: [], ratio: undefined };
  }
  const before = sideOf(compared, baseline, metric);
  const changes = periods
    .filter((period) => period !== baseline)
    .map((period) => {
      const after = sideOf(compared, period, metric);
      const ratio =
        before.value !== undefined && after.value !== undefined && before.value > 0 ? after.value / before.value : undefined;
      const times = ratio === undefined ? "" : ` (${timesText(ratio)})`;
      const errors = before.errors + after.errors > 0 ? ` · errors ${before.errors} → ${after.errors}` : "";
      return {
        ratio,
        text: `${metric} ${figureText(before.value)} → ${figureText(after.value)}${times}${errors} · ${baseline.name} → ${period.name}`,
      };
    })
    .sort(byChange);
  const [lead, ...others] = changes;
  return {
    failed,
    // A load of one period, the baseline, has nothing to compare it with.
    line: `${compared.name} ${lead ? lead.text : `${metric} ${figureText(before.value)}`}`,
    others: others.map((other) => other.text),
    ratio: lead?.ratio,
  };
}

/**
 * The `Periods` block: nothing for a load without periods. A target past a period's bound first, with the threshold
 * lines' `✗`. With a baseline, then the worst change first; without one, each period's figures side by side.
 */
export function periodLines(record: LoadSummaryRecord): string[] {
  const { periods } = record;
  if (!periods || periods.length === 0) return [];
  const rows = targetsOf(record, periods).map((compared) => rowOf(record, periods, compared));
  // With no baseline nothing has a change, so only the failed rows move.
  const ordered = rows.sort(byNeed);
  const windows = periods.map(
    ({ name, fromMs, toMs, baseline }) => `${name} ${formatClock(fromMs)}-${formatClock(toMs)}${baseline ? " (baseline)" : ""}`
  );
  const more = ordered.length - PERIOD_ROWS_SHOWN;
  return [
    "Periods",
    `  ${windows.join(" · ")}`,
    ...ordered
      .slice(0, PERIOD_ROWS_SHOWN)
      .flatMap((row) => [`  ${row.failed ? "✗" : " "} ${row.line}`, ...row.others.map((other) => `      ${other}`)]),
    ...(more > 0 ? [`  … and ${more} more`] : []),
  ];
}
