/**
 * A load over time (design performance-mode PF57, D-220): what each group did in each window of the load's clock, and
 * the p95 of what a threshold names and of each scenario. A process that runs the load counts each second
 * ({@link SeriesRecorder}); the command's process puts the seconds, its own or its workers', into windows
 * ({@link SeriesBuilder}). A window is a second wide, and wider so there are {@link MAX_SERIES_POINTS} at most.
 * Histograms are merged, never percentiles, and only the numbers reach the record. A load with a planned length has its
 * width from the start, and keeps a window's histograms for {@link SERIES_GRACE_MS} past its end; one with no planned
 * end keeps them all, since two windows can only be merged from theirs.
 */
import { perfMetricKind, type PerfConfig } from "@autometa/config";
import type { LoadSeriesGroup, LoadSummarySeries } from "@autometa/messages";

import { LatencyHistogram, type LatencyHistogramJSON } from "./histogram";
import { loadScenarioId } from "./load-runtime";
import { resolveScenario, type NamedScenario, type ThresholdResult, type Thresholds } from "./thresholds";

/** The order the record writes a group's counts in. */
const GROUP_FIELDS = ["arrivals", "completed", "errors", "dropped", "activeUsers"] as const;

/** The most windows a series has (PF21). */
export const MAX_SERIES_POINTS = 600;
/**
 * How long after a window of a planned load has ended a worker's seconds of it are still taken into its p95s: a worker
 * sends each second as it ends, and a busy one a little later. Then the p95s are read and the histograms dropped.
 */
export const SERIES_GRACE_MS = 5000;
/** Up to this many scenarios, each has a p95 line; above, the thresholds' targets alone (D-220 f). */
export const SERIES_SCENARIOS = 40;

/** The widths a window of a load of a known length is chosen from, in seconds. */
const WIDTHS = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600, 900, 1800, 3600] as const;

/**
 * How wide a window of a load planned to take `plannedMs` is: the first width that keeps it within 600 windows. A load
 * with no planned length starts at a second.
 */
export function widthFor(plannedMs?: number): number {
  const seconds = (plannedMs ?? 0) / 1000;
  const width = WIDTHS.find((each) => seconds <= each * MAX_SERIES_POINTS) ?? (WIDTHS[WIDTHS.length - 1] as number);
  return width * 1000;
}

/** What a load keeps a p95 of, by window. */
export interface SeriesPlan {
  /** The whole load's: a `run` threshold bounds a time. */
  readonly run: boolean;
  /** Whether every scenario has one; above 40, only those a threshold names. */
  readonly everyScenario: boolean;
  /** Scenarios by identity. */
  readonly scenarios: ReadonlySet<string>;
  /** Step definitions by expression. */
  readonly steps: ReadonlySet<string>;
  /** Operations by key. */
  readonly operations: ReadonlySet<string>;
}

/** What a p95 of a window is kept under. */
const RUN_KEY = "run";
const scenarioKey = (id: string): string => `scenario:${id}`;
const stepKey = (definition: string): string => `step:${definition}`;
const operationKey = (key: string): string => `operation:${key}`;

/** The plan of a load of `mix`'s scenarios: its thresholds' targets, the periods' too, and the scenarios. */
export function seriesPlanOf(thresholds: PerfConfig["thresholds"] | Thresholds, mix: readonly NamedScenario[]): SeriesPlan {
  const judged = [thresholds, ...Object.values(thresholds?.periods ?? {})];
  const named = judged
    .flatMap((each) => Object.keys(each?.scenarios ?? {}))
    .flatMap((written) => {
      const scenario = resolveScenario(written, mix);
      return scenario && scenario !== "ambiguous" ? [loadScenarioId(scenario)] : [];
    });
  const everyScenario = mix.length <= SERIES_SCENARIOS;
  return {
    run: judged.some((each) => Object.keys(each?.run ?? {}).some((metric) => perfMetricKind(metric) === "time")),
    everyScenario,
    scenarios: new Set(everyScenario ? mix.map(loadScenarioId) : named),
    steps: new Set(judged.flatMap((each) => Object.keys(each?.steps ?? {}))),
    operations: new Set(judged.flatMap((each) => Object.keys(each?.operations ?? {}))),
  };
}

/** One second of a load as a process counted it: what a worker sends (PF26). */
export interface SeriesSecond {
  /** Seconds from the load's start. */
  readonly second: number;
  /** By group's name. */
  readonly groups: Readonly<Record<string, LoadSeriesGroup>>;
  /** By what the p95 is of. */
  readonly latency: Readonly<Record<string, LatencyHistogramJSON>>;
}

type Counts = { -readonly [Key in keyof LoadSeriesGroup]: number };

const noCounts = (): Counts => ({ arrivals: 0, completed: 0, errors: 0, dropped: 0, activeUsers: 0 });

interface Second {
  readonly groups: Map<string, Counts>;
  readonly latency: Map<string, LatencyHistogram>;
}

const entryOf = <Value>(map: Map<string, Value>, key: string, make: () => Value): Value => {
  let value = map.get(key);
  if (value === undefined) {
    value = make();
    map.set(key, value);
  }
  return value;
};

const quiet = ({ groups, latency }: Second): boolean =>
  latency.size === 0 && [...groups.values()].every((counts) => Object.values(counts).every((count) => count === 0));

export interface SeriesRecorderOptions {
  readonly groups: readonly string[];
  /** The group a scenario, by identity, runs in. */
  readonly groupOf: (scenario: string) => string;
  /** How far the load's clock has got, in ms. */
  readonly now: () => number;
}

/**
 * Counts a load second by second in the process that runs it. An iteration is counted as completed, and its time kept,
 * in the second it ended in; as an arrival in the second it was due in.
 */
export class SeriesRecorder {
  private readonly seconds = new Map<number, Second>();
  /** The users running an iteration now, by group. */
  private readonly running = new Map<string, number>();
  /** The first second whose users have not been noted. */
  private unnoted = 0;

  constructor(
    private readonly plan: SeriesPlan,
    private readonly options: SeriesRecorderOptions
  ) {}

  private second(at: number): Second {
    let second = this.seconds.get(at);
    if (!second) {
      second = { groups: new Map(), latency: new Map() };
      this.seconds.set(at, second);
    }
    return second;
  }

  private countsOf(at: number, group: string): Counts {
    return entryOf(this.second(at).groups, group, noCounts);
  }

  /** Every second up to now starts with the users still running from the one before. */
  private advance(): number {
    const now = Math.floor(Math.max(0, this.options.now()) / 1000);
    for (; this.unnoted <= now; this.unnoted += 1) {
      for (const group of this.options.groups) {
        const counts = this.countsOf(this.unnoted, group);
        counts.activeUsers = Math.max(counts.activeUsers, this.running.get(group) ?? 0);
      }
    }
    return now;
  }

  private time(at: number, key: string, ms: number): void {
    entryOf(this.second(at).latency, key, () => new LatencyHistogram()).record(Math.max(0, ms));
  }

  private secondOf(ms: number): number {
    return Math.floor(Math.max(0, ms) / 1000);
  }

  /** A user of `group` starts a measured iteration. */
  started(group: string): void {
    const now = this.advance();
    const running = (this.running.get(group) ?? 0) + 1;
    this.running.set(group, running);
    const counts = this.countsOf(now, group);
    counts.activeUsers = Math.max(counts.activeUsers, running);
  }

  /** A measured iteration ended now. */
  completed(done: { readonly scenario: string; readonly latencyMs: number; readonly failed: boolean }): void {
    const now = this.advance();
    const group = this.options.groupOf(done.scenario);
    this.running.set(group, Math.max(0, (this.running.get(group) ?? 0) - 1));
    const counts = this.countsOf(now, group);
    counts.completed += 1;
    if (done.failed) counts.errors += 1;
    // Its latency is from when it was due; to the millisecond, so a due time on a second's edge stays on it.
    this.countsOf(this.secondOf(Math.round(this.options.now() - done.latencyMs)), group).arrivals += 1;
    if (this.plan.run) this.time(now, RUN_KEY, done.latencyMs);
    if (this.plan.scenarios.has(done.scenario)) this.time(now, scenarioKey(done.scenario), done.latencyMs);
  }

  /** An arrival, due at `dueMs`, found no user free. */
  dropped(group: string, dueMs: number): void {
    this.advance();
    const counts = this.countsOf(this.secondOf(Math.round(dueMs)), group);
    counts.arrivals += 1;
    counts.dropped += 1;
  }

  step(definition: string, durationMs: number): void {
    if (this.plan.steps.has(definition)) this.time(this.advance(), stepKey(definition), durationMs);
  }

  operation(key: string, durationMs: number): void {
    if (this.plan.operations.has(key)) this.time(this.advance(), operationKey(key), durationMs);
  }

  /**
   * The seconds that are over, which are then forgotten here; with `all`, at the load's end, the one under way too if
   * anything happened in it. An arrival due in a second already handed over is handed over again, with its count alone.
   */
  drain(all = false): SeriesSecond[] {
    const now = this.advance();
    // A load that ends on a second's edge has no window after it.
    const over = [...this.seconds.keys()]
      .filter((second) => second < now || (all && !quiet(this.seconds.get(second) as Second)))
      .sort((a, b) => a - b);
    return over.map((second) => {
      const { groups, latency } = this.seconds.get(second) as Second;
      this.seconds.delete(second);
      return {
        second,
        groups: Object.fromEntries(groups),
        latency: Object.fromEntries([...latency].map(([key, histogram]) => [key, histogram.toJSON()])),
      };
    });
  }
}

/** A series before the record aligns its p95s: each under what it is of. */
export interface SeriesFigures {
  readonly windowMs: number;
  readonly everyScenario: boolean;
  readonly points: readonly {
    readonly t: number;
    /** In the order of the load's groups. */
    readonly groups: readonly LoadSeriesGroup[];
    readonly p95: Readonly<Record<string, number>>;
  }[];
}

interface Window {
  /** By group: what is added, and the users of each second, which are added over the processes and not over time. */
  readonly groups: Map<string, Counts>;
  readonly users: Map<string, Map<number, number>>;
  readonly latency: Map<string, LatencyHistogram>;
  /** Its p95s, once read for good: its histograms are dropped then. */
  p95?: Readonly<Record<string, number>>;
}

const p95Of = (latency: ReadonlyMap<string, LatencyHistogram>): Record<string, number> =>
  Object.fromEntries([...latency].map(([key, histogram]) => [key, histogram.percentile(95) as number]));

const newWindow = (): Window => ({ groups: new Map(), users: new Map(), latency: new Map() });

const addCounts = (into: Counts, from: LoadSeriesGroup): void => {
  into.arrivals += from.arrivals;
  into.completed += from.completed;
  into.errors += from.errors;
  into.dropped += from.dropped;
};

const addUsers = (into: Window, group: string, second: number, users: number): void => {
  const seconds = entryOf(into.users, group, () => new Map<number, number>());
  seconds.set(second, (seconds.get(second) ?? 0) + users);
};

/** Two windows as one, the second the later. */
function joined(one: Window, other: Window): Window {
  for (const [group, counts] of other.groups) addCounts(entryOf(one.groups, group, noCounts), counts);
  for (const [group, seconds] of other.users) {
    for (const [second, users] of seconds) addUsers(one, group, second, users);
  }
  for (const [key, histogram] of other.latency) entryOf(one.latency, key, () => new LatencyHistogram()).merge(histogram);
  return one;
}

export class SeriesBuilder {
  private windows: (Window | undefined)[] = [];
  private widthMs: number;
  private readonly everyScenario: boolean;
  /** Whether the load's length is planned: its width is set, and a window's histograms go after the grace. */
  private readonly planned: boolean;
  /** The first window whose p95s have not been read for good. */
  private open = 0;
  /** The last second any process has counted. */
  private latest = 0;

  constructor(
    private readonly groups: readonly string[],
    options: { readonly plannedMs?: number | undefined; readonly everyScenario?: boolean } = {}
  ) {
    this.widthMs = widthFor(options.plannedMs);
    this.planned = options.plannedMs !== undefined;
    this.everyScenario = options.everyScenario ?? true;
  }

  /** How many windows hold histograms. */
  get held(): number {
    return this.windows.filter((window) => window && window.latency.size > 0).length;
  }

  /** The window a second is in. */
  private windowOf(second: number): number {
    const at = (): number => Math.floor((second * 1000) / this.widthMs);
    // What runs past a planned load's last window goes into it: its windows are never merged.
    if (this.planned) return Math.min(at(), MAX_SERIES_POINTS - 1);
    // Past the last window of any other, the width doubles and the windows merge in pairs.
    while (at() >= MAX_SERIES_POINTS) this.widen();
    return at();
  }

  /** Adds what a process counted: the same second from two processes adds up. */
  add(seconds: readonly SeriesSecond[]): void {
    for (const each of seconds) {
      // Before the list is read: finding the window can widen them all, which makes a new list.
      const at = this.windowOf(each.second);
      const window = (this.windows[at] ??= newWindow());
      this.latest = Math.max(this.latest, each.second);
      for (const [group, counts] of Object.entries(each.groups)) {
        addCounts(entryOf(window.groups, group, noCounts), counts);
        addUsers(window, group, each.second, counts.activeUsers);
      }
      // A time that comes after its window's p95s were read is in the counts alone.
      if (window.p95) continue;
      for (const [key, json] of Object.entries(each.latency)) {
        entryOf(window.latency, key, () => new LatencyHistogram()).merge(LatencyHistogram.fromJSON(json));
      }
    }
    if (this.planned) this.close();
  }

  /** Reads the p95s of the windows that ended the grace ago, and drops their histograms. The last takes all to the end. */
  private close(): void {
    const through = (this.latest + 1) * 1000 - SERIES_GRACE_MS;
    for (; this.open < MAX_SERIES_POINTS - 1 && (this.open + 1) * this.widthMs <= through; this.open += 1) {
      const window = (this.windows[this.open] ??= newWindow());
      window.p95 = p95Of(window.latency);
      window.latency.clear();
    }
  }

  private widen(): void {
    const merged: (Window | undefined)[] = [];
    this.windows.forEach((window, at) => {
      if (!window) return;
      const into = Math.floor(at / 2);
      const known = merged[into];
      merged[into] = known ? joined(known, window) : window;
    });
    this.windows = merged;
    this.widthMs *= 2;
  }

  /** The windows so far, none left out, each p95 read from its window's histogram. */
  figures(): SeriesFigures {
    return {
      windowMs: this.widthMs,
      everyScenario: this.everyScenario,
      points: Array.from(this.windows, (window, at) => ({
        t: at * this.widthMs,
        groups: this.groups.map((group) => ({
          ...(window?.groups.get(group) ?? noCounts()),
          activeUsers: Math.max(0, ...(window?.users.get(group)?.values() ?? [])),
        })),
        p95: window?.p95 ?? p95Of(window?.latency ?? new Map<string, LatencyHistogram>()),
      })),
    };
  }
}

/** The key of what a threshold bounds, or `undefined` for a bound on the whole load that is not on a time. */
function keyOf(result: ThresholdResult): string | undefined {
  if (result.target === "run") return perfMetricKind(result.bound.metric) === "time" ? RUN_KEY : undefined;
  const name = result.name ?? "";
  if (result.target === "scenario") return scenarioKey(loadScenarioId({ uri: result.uri, fullName: name }));
  return result.target === "step" ? stepKey(name) : operationKey(name);
}

/** To three significant figures: a histogram reads a percentile within 1% of what was recorded, no closer. */
const figureOf = (p95: Readonly<Record<string, number>>, key: string | undefined): number | null => {
  const value = key === undefined ? undefined : p95[key];
  return value === undefined ? null : Number(value.toPrecision(3));
};

/**
 * The series as the record keeps it: each group's counts as an array, and each window's p95s in the order of its
 * scenarios (`scenarios`, by identity), when the load keeps one for every scenario, and of the record's `thresholds`.
 * A threshold on one of those scenarios is pointed at it and not written again.
 */
export function recordSeries(
  series: SeriesFigures,
  thresholds: readonly ThresholdResult[],
  scenarios: readonly string[]
): LoadSummarySeries {
  const keys = thresholds.map(keyOf);
  const listed = series.everyScenario ? scenarios.map(scenarioKey) : [];
  const thresholdScenarios = keys.map((key) => {
    const at = key === undefined ? -1 : listed.indexOf(key);
    return at < 0 ? null : at;
  });
  const own = keys.filter((_, at) => thresholdScenarios[at] === null);
  return {
    windowMs: series.windowMs,
    groupFields: GROUP_FIELDS,
    thresholdScenarios,
    points: series.points.map((point) => ({
      t: point.t,
      groups: point.groups.map((group) => GROUP_FIELDS.map((field) => group[field])),
      p95: {
        thresholds: own.map((key) => figureOf(point.p95, key)),
        ...(series.everyScenario ? { scenarios: listed.map((key) => figureOf(point.p95, key)) } : {}),
      },
    })),
  };
}
