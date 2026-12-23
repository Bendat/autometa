/**
 * History: one JSON line per run, and what can be read from many of them. Isomorphic: this file
 * touches no file system, so the report app and the build share it.
 *
 * A line is a {@link HistoryPoint}. It is written only from a run that was already redacted (the
 * report redacts a run as it reads it), and it names no scenario: a scenario is a hash (its
 * {@link Scenario.key}, see `identity.ts`), so a name or a step's text never reaches the file.
 */
import { coverageLabels, headlineFigure } from "./coverage-areas.js";
import type { CoverageDoc } from "./coverage.js";
import {
  failsRun,
  type Run,
  type Scenario,
  type Status,
  type StatusCounts,
} from "./types.js";

/** The version of the line. A file with another version is not read (AM3408). */
export const HISTORY_VERSION = 1;

/** The most points a history keeps when `--history-limit` is not given. */
export const DEFAULT_HISTORY_LIMIT = 30;

/**
 * One letter a status is stored as: `p` passed, `f` failed, `n` pending, `s` skipped, `i`
 * inconclusive, `j` judge-error, `b` budget-exceeded, `h` held by quarantine. A scenario that did not finish is not stored.
 */
const CODE_OF: Partial<Record<Status, string>> = {
  passed: "p",
  failed: "f",
  pending: "n",
  skipped: "s",
  inconclusive: "i",
  "judge-error": "j",
  "budget-exceeded": "b",
  held: "h",
};
const STATUS_OF: Record<string, Status> = Object.fromEntries(
  Object.entries(CODE_OF).map(([status, code]) => [code, status as Status])
);

/**
 * A scenario in one run: its status code, its duration in milliseconds and, when it ran more than
 * once, how many attempts it took. `["p", 104, 2]` passed on its second attempt.
 */
export type HistoryEntry =
  | readonly [code: string, durationMs: number]
  | readonly [code: string, durationMs: number, attempts: number];

/** One run, as one line of the history file. */
export interface HistoryPoint {
  version: typeof HISTORY_VERSION;
  /** The run's id (`testRunStarted.id`). A run is in a history once: a point with the same id and time replaces it. */
  id: string;
  /** Epoch milliseconds the run started. Points are ordered by it. */
  at: number;
  /** A short name for the run: the first seven characters of its revision, else its build number. */
  label?: string | undefined;
  branch?: string | undefined;
  /** A link to the CI run. */
  url?: string | undefined;
  /** The environment (profile) the run used. Absent when its stream records none, and in a line written before the history kept it. */
  environment?: string | undefined;
  durationMs: number;
  /** Scenarios per status; a status with none is left out. */
  totals: Partial<StatusCounts>;
  /** Scenario key to entry. A scenario that did not finish is not here. */
  scenarios: Record<string, HistoryEntry>;
  /**
   * Per coverage document, by its label (the spec's name, with its file when two share a name):
   * `[called, total]`, the operations called over the operations of the areas the run touched
   * (the figure the Coverage tab's headline gives). Absent when the report had no coverage document,
   * and in a line written before the history kept it.
   */
  coverage?: Record<string, readonly [called: number, total: number]> | undefined;
}

/** The status a code stands for. */
export const statusOfCode = (code: string): Status | undefined =>
  STATUS_OF[code];

/**
 * How many attempts a scenario took, and whether it passed after more than one.
 *
 * SEAM (retries, D-127): a scenario's attempts are counted from the Messages stream as it is: every
 * attempt is a `testCaseStarted` with its attempt number, and the report keeps the last. When the
 * runner writes the outcome of a flaky scenario as data (`flaky: true` in the scenario-outcome
 * record), read it here, in this one function, and nothing else changes.
 */
export function attemptsOf(scenario: Scenario): number {
  // A repeated scenario is one point in the history, with the attempts of every repetition.
  const repeated = scenario.marks.find((mark) => mark.kind === "repeated");
  if (repeated?.kind === "repeated") {
    return repeated.attempts;
  }
  const marked = scenario.marks.find((mark) => mark.kind === "passed-on-retry");
  return Math.max(
    scenario.attempt + 1,
    marked?.kind === "passed-on-retry" ? marked.attempts : 1
  );
}

/** A run as a history point. Only scenarios that finished are in it. `coverage` is the report's documents. */
export function toHistoryPoint(
  run: Run,
  coverage: readonly CoverageDoc[] = []
): HistoryPoint {
  const scenarios: Record<string, HistoryEntry> = {};
  for (const scenario of run.scenarios) {
    const code = scenario.done ? CODE_OF[scenario.status] : undefined;
    if (code === undefined) {
      continue;
    }
    const attempts = attemptsOf(scenario);
    const duration = Math.round(scenario.durationMs);
    scenarios[scenario.key] =
      attempts > 1 ? [code, duration, attempts] : [code, duration];
  }
  const ci = run.meta.ci;
  const label = (ci?.revision ?? ci?.buildNumber)?.slice(0, 7);
  const totals: Partial<StatusCounts> = {};
  for (const [status, count] of Object.entries(run.totals)) {
    if (count > 0 && status !== "unknown") {
      totals[status as Status] = count;
    }
  }
  return {
    version: HISTORY_VERSION,
    id: run.id,
    // A stream without `testRunStarted` has no start: it is dated when it is built.
    at: run.startedAt > 0 ? run.startedAt : Date.now(),
    ...(label ? { label } : {}),
    ...(ci?.branch ? { branch: ci.branch } : {}),
    ...(ci?.url ? { url: ci.url } : {}),
    ...(run.meta.environment ? { environment: run.meta.environment } : {}),
    durationMs: Math.round(run.durationMs),
    totals,
    scenarios,
    ...(coverage.length === 0 ? {} : { coverage: coverageOf(coverage) }),
  };
}

function coverageOf(
  docs: readonly CoverageDoc[]
): Record<string, readonly [number, number]> {
  const labels = coverageLabels(docs);
  return Object.fromEntries(
    docs.map((doc, at): [string, readonly [number, number]] => {
      const { called, total } = headlineFigure(doc);
      return [labels[at] ?? doc.spec.name, [called, total]];
    })
  );
}

// ---- the file -----------------------------------------------------------------------------------------

/** Why a history file could not be read: `version` is another version of the line, `shape` is anything else. */
export class HistoryReadError extends Error {
  constructor(readonly reason: "shape" | "version", message: string) {
    super(message);
    this.name = "HistoryReadError";
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function readEntry(value: unknown): HistoryEntry | undefined {
  if (
    Array.isArray(value) &&
    (value.length === 2 || value.length === 3) &&
    typeof value[0] === "string" &&
    STATUS_OF[value[0]] !== undefined &&
    isNumber(value[1]) &&
    (value.length === 2 || isNumber(value[2]))
  ) {
    return value as unknown as HistoryEntry;
  }
  return undefined;
}

/** One line of the file as a point, or a {@link HistoryReadError} that says what is wrong with it. */
export function readHistoryPoint(value: unknown): HistoryPoint {
  if (!isRecord(value)) {
    throw new HistoryReadError("shape", "it is not a JSON object");
  }
  if (value.version !== HISTORY_VERSION) {
    throw new HistoryReadError(
      "version",
      `it is ${
        value.version === undefined
          ? "a line with no version"
          : `version ${JSON.stringify(value.version)}`
      }, and this report reads version ${HISTORY_VERSION}`
    );
  }
  const { id, at, durationMs, totals, scenarios } = value;
  if (typeof id !== "string") {
    throw new HistoryReadError("shape", "id is missing or is not text");
  }
  if (!isNumber(at)) {
    throw new HistoryReadError("shape", "at is missing or is not a number");
  }
  if (!isNumber(durationMs)) {
    throw new HistoryReadError(
      "shape",
      "durationMs is missing or is not a number"
    );
  }
  if (!isRecord(totals) || !Object.values(totals).every(isNumber)) {
    throw new HistoryReadError(
      "shape",
      "totals is missing or is not a count per status"
    );
  }
  if (!isRecord(scenarios)) {
    throw new HistoryReadError(
      "shape",
      "scenarios is missing or is not an object"
    );
  }
  for (const [key, entry] of Object.entries(scenarios)) {
    if (readEntry(entry) === undefined) {
      throw new HistoryReadError(
        "shape",
        `scenarios["${key}"] is not [status code, duration, attempts?]`
      );
    }
  }
  const text = (field: unknown): string | undefined =>
    typeof field === "string" ? field : undefined;
  const coverage = readCoverageFigures(value.coverage);
  return {
    version: HISTORY_VERSION,
    id,
    at,
    ...(text(value.label) ? { label: text(value.label) } : {}),
    ...(text(value.branch) ? { branch: text(value.branch) } : {}),
    ...(text(value.url) ? { url: text(value.url) } : {}),
    ...(text(value.environment) ? { environment: text(value.environment) } : {}),
    durationMs,
    totals: totals as Partial<StatusCounts>,
    scenarios: scenarios as Record<string, HistoryEntry>,
    ...(coverage === undefined ? {} : { coverage }),
  };
}

function readCoverageFigures(
  value: unknown
): Record<string, readonly [number, number]> | undefined {
  if (value === undefined) {
    return undefined;
  }
  const wrong = new HistoryReadError(
    "shape",
    "coverage is not a [called, total] pair of numbers for each spec"
  );
  if (!isRecord(value)) {
    throw wrong;
  }
  for (const figure of Object.values(value)) {
    if (
      !Array.isArray(figure) ||
      figure.length !== 2 ||
      !isNumber(figure[0]) ||
      !isNumber(figure[1])
    ) {
      throw wrong;
    }
  }
  return value as Record<string, readonly [number, number]>;
}

/**
 * The points in a history file's text: one JSON object a line, blank lines ignored. A line that is
 * not a point throws a {@link HistoryReadError} that names the line.
 */
export function parseHistory(text: string): HistoryPoint[] {
  const points: HistoryPoint[] = [];
  for (const [index, line] of text.split("\n").entries()) {
    if (line.trim() === "") {
      continue;
    }
    try {
      points.push(readHistoryPoint(JSON.parse(line)));
    } catch (cause) {
      if (cause instanceof HistoryReadError) {
        throw new HistoryReadError(
          cause.reason,
          `line ${index + 1}: ${cause.message}`
        );
      }
      throw new HistoryReadError(
        "shape",
        `line ${index + 1} is not JSON: ${(cause as Error).message}`
      );
    }
  }
  return points;
}

/** The text of a history file: one point a line, oldest first, ending in a newline. */
export const serializeHistory = (points: readonly HistoryPoint[]): string =>
  points.length === 0
    ? ""
    : `${points.map((point) => JSON.stringify(point)).join("\n")}\n`;

/**
 * The history with one more point. A point with the same id and time replaces the one already there
 * (building the same run twice records it once). The points are in the order of their times, and only
 * the newest `limit` are kept.
 */
export function mergeHistory(
  existing: readonly HistoryPoint[],
  point: HistoryPoint,
  limit: number = DEFAULT_HISTORY_LIMIT
): HistoryPoint[] {
  const merged = existing
    .filter(
      (candidate) => candidate.id !== point.id || candidate.at !== point.at
    )
    .concat(point)
    .sort((a, b) => a.at - b.at);
  return merged.slice(Math.max(0, merged.length - limit));
}

/**
 * The points a report compares its run with: the runs in `existing` that started before `point`
 * (the newest ones, so that with the run itself there are at most `limit`), then `point`, always
 * last. The file's own order is {@link mergeHistory}'s, which sorts by start; this one never lets a
 * run that started later stand after the run the report is of, and never drops that run, so a
 * report rebuilt for an old run, or of a run that finished out of order, still reads "this run" as
 * the newest point. A run with the same id and start as `point` is the run itself, not before it.
 */
export function historyBefore(
  existing: readonly HistoryPoint[],
  point: HistoryPoint,
  limit: number = DEFAULT_HISTORY_LIMIT
): HistoryPoint[] {
  const before = existing
    .filter(
      (candidate) =>
        candidate.at <= point.at &&
        (candidate.id !== point.id || candidate.at !== point.at)
    )
    .sort((a, b) => a.at - b.at);
  return before.slice(Math.max(0, before.length - (limit - 1))).concat(point);
}

/**
 * The points as a report carries them: scenarios the run no longer has are left out, because the
 * report can only show what is in the run. The file keeps them.
 */
export function forReport(
  points: readonly HistoryPoint[],
  keys: ReadonlySet<string>
): HistoryPoint[] {
  return points.map((point) => ({
    ...point,
    scenarios: Object.fromEntries(
      Object.entries(point.scenarios).filter(([key]) => keys.has(key))
    ),
  }));
}

// ---- reading many points ------------------------------------------------------------------------------

/**
 * A scenario's statuses over the points, oldest first, one character a point: a status code, or `-`
 * where the scenario was not in that run.
 */
export interface Series {
  codes: string;
  durations: number[];
  /** Attempts a run took, 1 where it ran once or not at all. */
  attempts: number[];
}

/** Scenario key to its {@link Series} over `points`. */
export function buildSeries(
  points: readonly HistoryPoint[]
): Map<string, Series> {
  const series = new Map<string, Series>();
  points.forEach((point, at) => {
    for (const [key, entry] of Object.entries(point.scenarios)) {
      let one = series.get(key);
      if (one === undefined) {
        one = {
          codes: "-".repeat(at),
          durations: new Array<number>(at).fill(0),
          attempts: new Array<number>(at).fill(1),
        };
        series.set(key, one);
      }
      one.codes += entry[0];
      one.durations.push(entry[1]);
      one.attempts.push(entry[2] ?? 1);
    }
    for (const one of series.values()) {
      if (one.codes.length < at + 1) {
        one.codes += "-";
        one.durations.push(0);
        one.attempts.push(1);
      }
    }
  });
  return series;
}

/** Counts as a pass for flakiness. */
const isPass = (code: string): boolean => code === "p";
/**
 * Counts as a failure for flakiness: it fails the run (failed, or ended with no verdict), or it would have and a
 * quarantine entry held it. The scenario still failed, and a flaky one is often why it is quarantined.
 */
const isFail = (code: string): boolean => {
  const status = STATUS_OF[code];
  return status !== undefined && (status === "held" || failsRun(status));
};

export interface Flakiness {
  /** Runs the scenario passed or failed in. Pending, skipped and absent runs do not count. */
  runs: number;
  failures: number;
  /** Changes between pass and fail from one such run to the next, and two for each run that passed after a failed attempt. */
  flips: number;
  /** Runs that passed after a failed attempt. */
  retried: number;
  /** Flips per change, 0 to 1: how much of the history is a flip. */
  score: number;
  flaky: boolean;
  /** How many runs in a row, up to the newest, it has failed. Absent when the newest run did not fail. */
  failingFor?: number | undefined;
  /** The index of the newest run it passed in. */
  lastPass?: number | undefined;
}

/**
 * Flaky: at least two flips in the history, that is a scenario that went from pass to fail and back, or
 * the other way round, within the runs the history holds. One flip is a break, or a fix.
 */
export const FLAKY_FLIPS = 2;

export function flakiness(series: Series): Flakiness {
  const { codes, attempts } = series;
  let runs = 0;
  let failures = 0;
  let flips = 0;
  let retried = 0;
  let changes = 0;
  let previous: string | undefined;
  let lastPass: number | undefined;
  for (let at = 0; at < codes.length; at++) {
    const code = codes[at] as string;
    const pass = isPass(code);
    if (!pass && !isFail(code)) {
      continue;
    }
    runs++;
    if (pass) {
      lastPass = at;
    } else {
      failures++;
    }
    if (previous !== undefined) {
      changes++;
      if (isPass(previous) !== pass) {
        flips++;
      }
    }
    if (pass && (attempts[at] ?? 1) > 1) {
      retried++;
      flips += 2;
      changes += 2;
    }
    previous = code;
  }
  let failingFor: number | undefined;
  if (codes.length > 0 && isFail(codes[codes.length - 1] as string)) {
    failingFor = 0;
    for (let at = codes.length - 1; at >= 0; at--) {
      const code = codes[at] as string;
      if (code === "-") {
        continue;
      }
      if (!isFail(code)) {
        break;
      }
      failingFor++;
    }
  }
  const score = changes > 0 ? flips / changes : 0;
  return {
    runs,
    failures,
    flips,
    retried,
    score,
    flaky: flips >= FLAKY_FLIPS,
    failingFor,
    lastPass,
  };
}

/**
 * What history says about a scenario that is failing now, in the words the report uses: it broke in
 * the newest run ("new since last run"), or it has been broken for a while ("failing for 3 runs").
 * A scenario with nothing earlier to compare with, or one that is not failing, has no note.
 */
export function historyNote(flaky: Flakiness): string | undefined {
  if (flaky.failingFor === undefined || flaky.runs < 2) {
    return undefined;
  }
  if (flaky.failingFor === 1 && flaky.lastPass !== undefined) {
    return "new since last run";
  }
  if (flaky.failingFor > 1) {
    return `failing for ${flaky.failingFor} runs`;
  }
  return undefined;
}

/** What the History tab and the charts read of the points' totals. */
export interface Trend {
  at: number[];
  /** Percent of scenarios that passed. */
  passRate: number[];
  failed: number[];
  /** Seconds. */
  duration: number[];
}

const sum = (totals: Partial<StatusCounts>): number =>
  Object.values(totals).reduce((total, count) => total + (count ?? 0), 0);

export const passRateOf = (totals: Partial<StatusCounts>): number => {
  const all = sum(totals);
  return all === 0 ? 0 : (100 * (totals.passed ?? 0)) / all;
};

export function trend(points: readonly HistoryPoint[]): Trend {
  return {
    at: points.map((point) => point.at),
    passRate: points.map((point) => passRateOf(point.totals)),
    failed: points.map((point) => point.totals.failed ?? 0),
    duration: points.map((point) => point.durationMs / 1000),
  };
}

/**
 * The run with a `flaky` mark on every scenario its history calls flaky. The mark is drawn wherever
 * a scenario's marks are (the tree row and the scenario page).
 */
export function markFlaky(run: Run, points: readonly HistoryPoint[]): Run {
  if (points.length < 2) {
    return run;
  }
  const series = buildSeries(points);
  return {
    ...run,
    scenarios: run.scenarios.map((scenario) => {
      const found = series.get(scenario.key);
      const flaky = found === undefined ? undefined : flakiness(found);
      return flaky?.flaky
        ? {
            ...scenario,
            marks: [
              ...scenario.marks,
              { kind: "flaky", flips: flaky.flips, runs: flaky.runs },
            ],
          }
        : scenario;
    }),
  };
}

// ---- coverage over the runs ---------------------------------------------------------------------------

/** A spec's coverage over the runs that kept it: the share called of each, and the change since the run before. */
export interface CoverageTrend {
  /** Percent called, oldest run first. At least two. */
  percents: number[];
  /** Whole points between the last two runs' rounded figures: what the headline says, so the words add up. */
  delta: number;
}

/**
 * The coverage of the document `label` over the points, oldest first. A point without a figure for it
 * (a run built before the history kept one, or without that spec) and a figure over no operations are
 * left out; with fewer than two points left there is no trend.
 */
export function coverageTrend(
  points: readonly HistoryPoint[],
  label: string
): CoverageTrend | undefined {
  const percents = points.flatMap((point): number[] => {
    const figure = point.coverage?.[label];
    return figure === undefined || figure[1] === 0
      ? []
      : [(100 * figure[0]) / figure[1]];
  });
  const last = percents.at(-1);
  const before = percents.at(-2);
  if (last === undefined || before === undefined) {
    return undefined;
  }
  return { percents, delta: Math.round(last) - Math.round(before) };
}
