// A load over time (D-220 PF57-PF58), from the record's series: what the two panels draw, worked out here so the chart
// only draws it. Windows are of the load's clock, the first at 0.
import type { LoadSeriesGroup, LoadSeriesPoint, LoadSummaryRecord, LoadSummarySeries } from "@autometa/messages";

import { fmtMs } from "./format.js";
import { groupNamesOf, metricKind, moment, percentileOf, plural } from "./load-summary.js";

/** The most ungated scenarios drawn: what there are colours for. */
const SCENARIO_LINES = 4;

export interface SeriesLine {
  /** Its direct label. */
  readonly name: string;
  /** One entry per window; `undefined` where there is nothing to draw. */
  readonly values: readonly (number | undefined)[];
  /** An open group's planned rate, window by window. */
  readonly planned?: readonly (number | undefined)[];
}

export interface SeriesBound {
  readonly label: string;
  /** In ms. */
  readonly value: number;
  readonly fromMs: number;
  readonly toMs: number;
  readonly failed: boolean;
}

export interface SeriesView {
  readonly windowMs: number;
  /** How many windows. */
  readonly count: number;
  /** Whether it shows without being asked for: a load of several groups, or with periods. */
  readonly open: boolean;
  readonly rate: { readonly lines: readonly SeriesLine[] };
  readonly latency: { readonly lines: readonly SeriesLine[]; readonly bounds: readonly SeriesBound[]; readonly note?: string };
  readonly periods: readonly { readonly name: string; readonly fromMs: number; readonly toMs: number }[];
  readonly starts: readonly { readonly name: string; readonly atMs: number }[];
  /** The windows with errors or dropped arrivals. */
  readonly flags: readonly { readonly at: number; readonly text: string }[];
  /** What each window says, for the keyboard and a pointer. */
  readonly readings: readonly string[];
}

type Group = LoadSummaryRecord["groups"][number];
type Threshold = LoadSummaryRecord["thresholds"][number];

/**
 * A threshold's p95 in a window, by its place in the record's `thresholds`: that of the scenario the series points it
 * at, or else its own, in order among the thresholds that are pointed nowhere.
 */
export function thresholdP95(
  { thresholdScenarios }: LoadSummarySeries,
  threshold: number
): (point: LoadSeriesPoint) => number | undefined {
  const scenario = thresholdScenarios[threshold] ?? null;
  const own = thresholdScenarios.slice(0, threshold).filter((each) => each === null).length;
  return (point) => (scenario === null ? point.p95.thresholds[own] : point.p95.scenarios?.[scenario]) ?? undefined;
}

/** One of a group's counts in a window. */
function countOf({ groupFields }: LoadSummarySeries, point: LoadSeriesPoint, group: number, field: keyof LoadSeriesGroup): number {
  return point.groups[group]?.[groupFields.indexOf(field)] ?? 0;
}

/** The last part of a scenario's full name: its own, without the feature's and the rule's. */
const ownName = (scenario: string): string => scenario.split(" › ").at(-1) ?? scenario;

/** Each name's short form, or the whole where two would read the same. */
function shortened(names: readonly string[]): string[] {
  const short = names.map(ownName);
  return short.map((name, at) => (short.indexOf(name) === short.lastIndexOf(name) ? name : (names[at] as string)));
}

const rateText = (rate: number): string => `${rate >= 10 ? Math.round(rate) : Number(rate.toFixed(1))}/s`;

/** The mean rate an open model plans over the part of `[from, to)` it runs in; `undefined` outside its schedule. */
function plannedOver({ model, startAtMs, warmUpMs }: Group, from: number, to: number): number | undefined {
  if (model.kind !== "open") return undefined;
  let start = startAtMs + warmUpMs;
  let area = 0;
  let span = 0;
  for (const stage of model.stages) {
    const end = start + stage.durationMs;
    const [a, b] = [Math.max(from, start), Math.min(to, end)];
    if (b > a) {
      const at = (time: number): number => stage.from + ((stage.to - stage.from) * (time - start)) / stage.durationMs;
      area += ((at(a) + at(b)) / 2) * (b - a);
      span += b - a;
    }
    start = end;
  }
  return span > 0 ? Math.round((area / span) * 100) / 100 : undefined;
}

/**
 * What a group completed a second in `[from, to)`: over the part of the window it was measured in, and over a quarter
 * of a window at least, so a sliver at its edge does not spike.
 */
function completedRate(group: Group, completed: number, from: number, to: number): number | undefined {
  const measured = Math.min(to, group.endMs) - Math.max(from, group.startMs);
  if (measured <= 0 && completed === 0) return undefined;
  const windowMs = to - from;
  return (completed * 1000) / Math.max(measured, windowMs / 4);
}

/** The bounds on a time: what gets a p95 line. */
const timed = (record: LoadSummaryRecord): { threshold: Threshold; at: number }[] =>
  record.thresholds
    .map((threshold, at) => ({ threshold, at }))
    .filter(({ threshold }) => metricKind(threshold.metric) === "time");

const targetKey = ({ target, name, uri }: Threshold): string => JSON.stringify([target, name, uri]);

/** The p95 panel: a line a gated target; with none gated, the scenarios, the slowest of many. */
function latencyOf(record: LoadSummaryRecord, series: LoadSummarySeries, endMs: number): SeriesView["latency"] {
  const { points } = series;
  const bounded = timed(record);
  const targets = [...new Map([...bounded].reverse().map((each) => [targetKey(each.threshold), each])).values()].reverse();
  if (targets.length > 0) {
    // Only a scenario's name has a feature's and a rule's before its own.
    const scenarios = targets.flatMap(({ threshold }) => (threshold.target === "scenario" ? [threshold.name ?? ""] : []));
    const own = new Map(shortened(scenarios).map((name, at) => [scenarios[at], name]));
    const nameOf = ({ target, name = "" }: Threshold): string =>
      target === "run" ? "whole load" : target === "scenario" ? (own.get(name) as string) : name;
    return {
      lines: targets.map(({ threshold, at }) => ({
        name: nameOf(threshold),
        values: points.map(thresholdP95(series, at)),
      })),
      bounds: bounded.flatMap(({ threshold }) => {
        const period = record.periods?.find((each) => each.name === threshold.period);
        // A period the load ended before it reached has no windows to draw its bound over.
        if (period && period.fromMs >= endMs) return [];
        const metric = threshold.metric === "p95" ? "" : `${threshold.metric} `;
        return [
          {
            label: `${nameOf(threshold)} ${metric}${threshold.bound}`,
            value: threshold.figure,
            fromMs: period?.fromMs ?? 0,
            toMs: period ? Math.min(period.toMs, endMs) : endMs,
            failed: !threshold.passed,
          },
        ];
      }),
    };
  }
  if (!points.some((point) => point.p95.scenarios)) {
    return { lines: [], bounds: [], note: "Above 40 scenarios, a p95 over time is kept only for what a threshold bounds." };
  }
  const slowest = record.scenarios
    .map((scenario, at) => ({ scenario, at, p95: percentileOf(scenario.latency, record.histogram, 95) ?? 0 }))
    .sort((a, b) => b.p95 - a.p95 || a.at - b.at)
    .slice(0, SCENARIO_LINES)
    .sort((a, b) => a.at - b.at);
  const names = shortened(slowest.map(({ scenario }) => scenario.scenario));
  const total = record.scenarios.length;
  return {
    lines: slowest.map(({ at }, index) => ({
      name: names[index] as string,
      values: points.map((point) => point.p95.scenarios?.[at] ?? undefined),
    })),
    bounds: [],
    ...(total > SCENARIO_LINES
      ? { note: `The ${SCENARIO_LINES} slowest of ${total} scenarios. A threshold on a target gives it a line of its own.` }
      : {}),
  };
}

/** One group's words in a window's reading. */
function groupReading(record: LoadSummaryRecord, at: number, index: number, rate: number | undefined): string {
  const group = record.groups[index] as Group;
  const series = record.series as LoadSummarySeries;
  const point = series.points[at] as LoadSeriesPoint;
  const count = (field: keyof LoadSeriesGroup): number => countOf(series, point, index, field);
  const name = record.groups.length > 1 ? `${group.name} ` : "";
  const quiet = count("completed") === 0 && count("activeUsers") === 0 && count("arrivals") === 0;
  if (quiet && point.t + series.windowMs <= group.startMs) return `${name}not started`;
  if (quiet && point.t >= group.endMs) return `${name}ended`;
  const what = group.model.kind === "open" ? rateText(rate ?? 0) : plural(count("activeUsers"), "user");
  const flagged = [
    ...(count("errors") ? [plural(count("errors"), "error")] : []),
    ...(count("dropped") ? [`${count("dropped")} dropped`] : []),
  ];
  return `${name}${[what, ...flagged].join(", ")}`;
}

export function seriesOf(record: LoadSummaryRecord): SeriesView | undefined {
  const series = record.series;
  if (!series || series.points.length < 2) return undefined;
  const { windowMs, points } = series;
  const endMs = points.length * windowMs;
  const rates = record.groups.map((group, index) => {
    const values = points.map((point) =>
      completedRate(group, countOf(series, point, index, "completed"), point.t, point.t + windowMs)
    );
    const planned = points.map((point) => plannedOver(group, point.t, point.t + windowMs));
    return {
      name: record.groups.length > 1 ? group.name : "completed",
      values,
      ...(group.model.kind === "open" ? { planned } : {}),
    };
  });
  const latency = latencyOf(record, series, endMs);
  const flags = points.flatMap((point, at) => {
    const total = (field: keyof LoadSeriesGroup): number =>
      record.groups.reduce((sum, _, index) => sum + countOf(series, point, index, field), 0);
    const errors = total("errors");
    const dropped = total("dropped");
    const words = [...(errors ? [plural(errors, "error")] : []), ...(dropped ? [`${dropped} dropped`] : [])];
    return words.length > 0 ? [{ at, text: `${words.join(", ")} at ${moment(point.t)}` }] : [];
  });
  /** The period most of a window is in: the one its middle falls in. */
  const periodOf = (middle: number): string[] =>
    (record.periods ?? [])
      .filter(({ fromMs, toMs }) => middle >= fromMs && middle < toMs)
      .map(({ name }) => `in ${name}`);
  const readings = points.map((point, at) =>
    [
      `${moment(point.t)}–${moment(point.t + windowMs)}`,
      ...periodOf(point.t + windowMs / 2),
      ...record.groups.map((_, index) => groupReading(record, at, index, rates[index]?.values[at])),
      ...latency.lines.map((line) => {
        const value = line.values[at];
        return `${line.name} p95 ${value === undefined ? "–" : fmtMs(value)}`;
      }),
    ].join(" · ")
  );
  return {
    windowMs,
    count: points.length,
    open: record.groups.length > 1 || (record.periods?.length ?? 0) > 0,
    rate: { lines: rates },
    latency,
    // Cut at the load's end; one it ended before reaching is not drawn (a stopped load's, say).
    periods: (record.periods ?? [])
      .filter(({ fromMs }) => fromMs < endMs)
      .map(({ name, fromMs, toMs }) => ({ name, fromMs, toMs: Math.min(toMs, endMs) })),
    starts: groupNamesOf(record).length > 0 ? record.groups.map(({ name, startAtMs }) => ({ name, atMs: startAtMs })) : [],
    flags,
    readings,
  };
}
