/**
 * The media types Autometa uses for its own records in the Cucumber Messages stream.
 *
 * Cucumber Messages has no place for data Autometa alone understands (what a step did, what an
 * assertion checked). That data travels as `attachment` messages whose media type starts with
 * `application/vnd.autometa.`. Other Cucumber tools ignore such attachments, so the stream stays
 * a valid Cucumber Messages stream.
 *
 * Each record carries `version`, and a reader must ignore fields it does not know. A new
 * *version* is only needed when a field changes meaning; adding an optional field is not one.
 */
import type { HookDescriptor } from "@autometa/events";

import type { ScenarioView } from "./view/types.js";

export const AUTOMETA_MEDIA_TYPE_PREFIX = "application/vnd.autometa.";

/**
 * What a step or hook did: an HTTP call, a database query, a queue read, a block marked with
 * `activity(...)`. Reserved; the executor does not emit it yet (activities and insights, AC1).
 */
export const ACTIVITY_MEDIA_TYPE = "application/vnd.autometa.activity+json";

/**
 * What one assertion checked and whether it held. Written by `@autometa/assertions` on the step or hook the assertion ran
 * in (activities and insights, AC7).
 */
export const ASSERTION_MEDIA_TYPE = "application/vnd.autometa.assertion+json";

/**
 * One HTTP exchange: method, status, timing, attempts, the names of the parameters sent. Owned by
 * `@autometa/http`, which defines the record, its JSON Schema and the middleware that writes it
 * (`HttpExchangeRecord`, `HTTP_EXCHANGE_SCHEMA`; D-55 item 4). Only the media type lives here, so a
 * reader of the stream can recognise the attachment without depending on the HTTP client.
 */
export const HTTP_EXCHANGE_MEDIA_TYPE = "application/vnd.autometa.http-exchange+json";

/**
 * Why a scenario ended the way it did, when Cucumber Messages cannot say: the reason a scenario
 * was skipped (`tag-filter`, `skip-tag`, `skip-mode`, `no-steps`, `worker-ended`) or left pending. Emitted by this package.
 */
export const SCENARIO_OUTCOME_MEDIA_TYPE = "application/vnd.autometa.scenario-outcome+json";

/**
 * Why a feature failed before any of its scenarios ran (D-63): no suite tree to run on
 * (`AM2506`), or a feature that cannot be placed (`AM2108`). The feature has no test case, so the
 * record rides on the failed test-run hook that reports it. Emitted by this package.
 */
export const FEATURE_FAILURE_MEDIA_TYPE = "application/vnd.autometa.feature-failure+json";

/**
 * What Cucumber's `meta` has no field for about the run as a whole: the environment (profile) it used. Attached to the
 * test run (`testRunStartedId`), right after `testRunStarted`. Emitted by this package, for a host that names one.
 */
export const RUN_MEDIA_TYPE = "application/vnd.autometa.run+json";

/**
 * What a load measured (performance mode, PF30): the model as run, every histogram, the error groups and the
 * thresholds' outcomes. A load writes no test case per iteration, so the record is attached to the test run
 * (`testRunStartedId`), once, before `testRunFinished`. Emitted by `@autometa/cli`'s `autometa perf`.
 */
export const LOAD_SUMMARY_MEDIA_TYPE = "application/vnd.autometa.load-summary+json";

export const AUTOMETA_MEDIA_TYPES = [
  ACTIVITY_MEDIA_TYPE,
  ASSERTION_MEDIA_TYPE,
  FEATURE_FAILURE_MEDIA_TYPE,
  HTTP_EXCHANGE_MEDIA_TYPE,
  LOAD_SUMMARY_MEDIA_TYPE,
  RUN_MEDIA_TYPE,
  SCENARIO_OUTCOME_MEDIA_TYPE,
] as const;

export type AutometaMediaType = (typeof AUTOMETA_MEDIA_TYPES)[number];

/** True for any media type in Autometa's own namespace, including ones this version does not know. */
export function isAutometaMediaType(mediaType: string): boolean {
  return mediaType.startsWith(AUTOMETA_MEDIA_TYPE_PREFIX);
}

/** The version of every record shape defined in this package. */
export const RECORD_VERSION = 1;

/** What kind of work an activity was. */
export type ActivityKind = "http" | "db" | "queue" | "browser" | "custom";

export type ActivityStatus = "passed" | "failed";

/**
 * `application/vnd.autometa.activity+json`, version 1.
 *
 * `summary` holds a small, kind-specific object. The default for `db` is the method name,
 * duration and row count, never query parameters or rows (AC4). Everything in a record is already
 * redacted when it is written.
 */
export interface ActivityRecord {
  readonly version: 1;
  /** Unique within the run; assertions link to it through `activityId`. */
  readonly id: string;
  readonly kind: ActivityKind;
  /** For example `orders.findByStatus` or `POST /orders`. */
  readonly name: string;
  /** Milliseconds since the epoch. */
  readonly startedAt: number;
  readonly durationMs: number;
  readonly status: ActivityStatus;
  /** The activity this one ran inside, for nested `activity(...)` blocks. */
  readonly parentId?: string;
  /** How many tries it took, when more than one. */
  readonly attempts?: number;
  readonly summary?: Readonly<Record<string, unknown>>;
  /** Present on a failed activity: a redacted, size-limited message. */
  readonly error?: { readonly type?: string; readonly message: string };
}

export type AssertionMode = "hard" | "soft" | "polled";

/**
 * `application/vnd.autometa.assertion+json`, version 1.
 *
 * A passing record is small on purpose: the matcher, the label, the line and a short expected
 * value written by the test. The actual value appears in it only in `compared`, cut to 2 KB. Full
 * values appear only on a failure. All of it is redacted (AC7).
 */
export interface AssertionRecord {
  readonly version: 1;
  /** For example `toBe` or `toMatchTable`. */
  readonly matcher: string;
  /** The slot phrase or `.as(...)` label, else the expression text when known. */
  readonly label?: string;
  readonly mode: AssertionMode;
  readonly passed: boolean;
  /** `file:line` of the assertion in the test code. */
  readonly source?: string;
  /** A short expected value that makes a passing row read as a sentence. */
  readonly expected?: string;
  /** The activity the asserted value came from (AC3). */
  readonly activityId?: string;
  /** How many tries a polled assertion took. */
  readonly attempts?: number;
  /**
   * The library that made the check, when Autometa handed it over: `playwright` for a web-first locator matcher, whose
   * waiting and retrying are Playwright's own.
   */
  readonly delegate?: "playwright";
  /**
   * What a passing comparison compared, redacted: a table check's columns, row count and compared cells, or a value check's actual value
   * as text, cut to 2 KB (`truncated`).
   */
  readonly compared?: {
    readonly actual?: string;
    readonly truncated?: boolean;
    readonly columns?: readonly string[];
    /** The expected table's row count. */
    readonly rows?: number;
    /** A table's compared cells as text, a list for each row of the subject, in the order of `columns`. */
    readonly cells?: readonly (readonly string[])[];
  };
  /**
   * What a polled assertion's last attempt that did not pass failed with, when it passed on a later one. It holds no value
   * an attempt received: the matcher's sentence without its values, its name, or the kind of error the producer threw.
   */
  readonly lastFailure?: string;
  /**
   * Present when `each()` folded repeats into one record: `{ checked: 50, failed: 2 }`. `total` is how many elements
   * there are (a hard `each()` stops at the first that fails); `failures` lists the first twenty.
   */
  readonly folded?: {
    readonly checked: number;
    readonly failed: number;
    readonly total?: number;
    readonly failures?: readonly {
      readonly index: number;
      readonly matcher: string;
      readonly label?: string;
      readonly message: string;
    }[];
  };
  /** The record carries no value, such as an `@autometa/http` mapping's `check` escape. */
  readonly withheld?: boolean;
  /** A mask rule or a declared secret masked something in a value the record holds. */
  readonly masked?: boolean;
  /**
   * The step made more assertions than it lists (200): this record stands for the rest. Its `matcher` is `omitted`, and
   * `passed` is true when none of those left out failed.
   */
  readonly omitted?: { readonly passed: number; readonly failed?: number };
  /** Present on a failure only. */
  readonly failure?: {
    readonly message: string;
    readonly expected?: unknown;
    readonly actual?: unknown;
    /**
     * A limit (members, depth or size) left part of `expected` or `actual` out, so the two may read the same where the
     * values differ: `message` is then what says how.
     */
    readonly lossy?: boolean;
  };
}

/**
 * `application/vnd.autometa.scenario-outcome+json`, version 1.
 *
 * It says what the standard Messages stream cannot: Autometa's own status for the scenario. It is written for a scenario
 * that was skipped with a reason, one that ended pending, and one that ended with no verdict (`inconclusive`,
 * `judge-error` or `budget-exceeded`, which Messages has no status for: the step that ended the scenario is `FAILED`),
 * a scenario that passed on a retry (`status: "passed"`, `flaky: true`), and every repetition of a repeated scenario
 * (`repeat`: one test case for each, all with the scenario's pickle).
 * A reader treats a `status` it does not know as not passed.
 */
export interface ScenarioOutcomeRecord {
  readonly version: 1;
  readonly status: "passed" | "failed" | "skipped" | "pending" | "inconclusive" | "judge-error" | "budget-exceeded";
  /** How many attempts the scenario (or, with `repeat`, the repetition) made in all. Present when it is flaky. */
  readonly attempts?: number;
  /** The scenario passed, and an earlier attempt of it failed: Messages has a failed attempt (`willBeRetried: true`) and a passed one. */
  readonly flaky?: true;
  /**
   * Why. For `skipped`: `tag-filter`, `skip-tag`, `skip-mode`, `no-steps` or `worker-ended` (the worker that had it ended first), or absent when a step skipped the
   * scenario itself. The list can grow: treat a reason you do not know as a reason. For `pending`: the reason given to `Pending(...)`, when there was one.
   * For `inconclusive`, `judge-error` and `budget-exceeded`: the reason given to `endScenario`.
   */
  readonly reason?: string;
  /**
   * Which repetition of a repeated scenario (`test.repeat`) this test case is: `index` is zero-based and `of` is how
   * many were planned. Written on every repetition's last attempt, with the `status` of that repetition alone. The
   * scenario's last repetition also has `passed`, `failed` and `other`, the counts over every repetition that ran: the
   * scenario passed when `failed` and `other` are both 0, and failed when `failed` is above 0.
   */
  readonly repeat?: {
    readonly index: number;
    readonly of: number;
    readonly passed?: number;
    readonly failed?: number;
    readonly other?: number;
  };
  /**
   * The quarantine entry that matched the scenario (`autometa.quarantine.json`), and what came of it. `state` is `"held"`
   * when the scenario's outcome would have failed the run and the entry held it: the steps keep the statuses they had (a failed step
   * stays `FAILED`), and `testRunFinished.success` does not count it. It is `"passed"` when the scenario passed with nothing for the
   * entry to hold (`AM7005`): the entry can be removed, and under `--strict` the scenario fails instead (`status` is then
   * `failed`). A reader that does not know the field ignores it. Written on the scenario's last test case.
   */
  readonly quarantine?: {
    readonly state: "held" | "passed";
    readonly reason: string;
    readonly owner: string;
    /** `YYYY-MM-DD`. */
    readonly since: string;
    /** `YYYY-MM-DD`; the entry holds through that day. */
    readonly expires?: string;
    readonly issue?: string;
  };
}

/**
 * `application/vnd.autometa.feature-failure+json`, version 1.
 *
 * A feature that fails before its scenarios run has no pickle to hang a failure on, so the stream
 * reports it as a failed `BEFORE_TEST_RUN` hook (`testRunHookFinished`), which Cucumber's own
 * viewers display. This record, attached to that hook, gives a reader what the hook cannot: the
 * stable code and the feature it is about. The message is redacted and size-limited.
 */
export interface FeatureFailureRecord {
  readonly version: 1;
  /** The feature file, relative to the project root, with forward slashes. */
  readonly uri: string;
  /** The diagnostic code, for example `AM2506` or `AM2108`, when the failure has one. */
  readonly code?: string;
  /** The node the feature was placed on (`root`, `api`, `api/billing`), when it was placed. */
  readonly node?: string;
  readonly message: string;
}

/** `application/vnd.autometa.run+json`, version 1. */
export interface RunRecord {
  readonly version: 1;
  /** The environment (profile) the run used: `-e`, `AUTOMETA_ENVIRONMENT`, the config's selector, or `default`. */
  readonly environment: string;
  /**
   * The CLI's version, when `meta.implementation` names the release (`@autometa/autometa`) the project is on. The two can
   * differ. Absent when the project does not install the release, and `meta` then names the CLI's.
   */
  readonly cli?: string;
}

/**
 * A latency histogram in a load summary: log-sized buckets, from the first that holds a value to the last. Bucket `i`
 * holds values from `floorMs × growth^i` up to the next bucket, and is read at its geometric middle,
 * `floorMs × growth^(i + 0.5)`; the record's `histogram` gives `floorMs` and `growth`. Values are milliseconds.
 */
export interface LoadHistogram {
  readonly count: number;
  readonly sum: number;
  /** Absent when `count` is 0. */
  readonly min?: number;
  readonly max?: number;
  /** The index of the bucket `counts` starts at. Absent when `count` is 0. */
  readonly offset?: number;
  /** How many values fell in bucket `offset`, then `offset + 1`, and so on to the last that holds one. */
  readonly counts: readonly number[];
}

/**
 * What a step's iterations spent their time on, per bar of its chart (D-216, D-217): bar `b` is buckets
 * `b × bucketsPerBar` up to the next bar. Each bar is the summed time, in ms to 0.01, of each part over the bar's
 * iterations: one figure per entry of the step's `operations`, in that order, then its other requests (those
 * `otherOperations` folds), then the time outside requests. A bar with no iterations is empty. Divide by the bar's
 * count for its mean composition; means within a bar add up, and a percentile is never split into parts.
 */
export interface LoadStepParts {
  /** The index of the bar `bars` starts at. */
  readonly offset: number;
  readonly bars: readonly (readonly number[])[];
}

/**
 * The mean composition of some of a step's iterations (D-216), worked out exactly from the figures before they are
 * folded into bars: what the typical iterations spend their time on, and what the slow ones do.
 */
export interface LoadStepBand {
  /**
   * Which iterations: `p40-p60` (the typical ones), `past-p95` (the slowest 5%), or `over-bound` (those past the
   * step's time bound, when a threshold sets one). A reader skips a band it does not know.
   */
  readonly band: string;
  /** The bound, as written, for `over-bound`. */
  readonly bound?: string;
  readonly iterations: number;
  /** The mean of their step time, in ms. Their parts add up to more when calls overlap. */
  readonly meanMs: number;
  /** Each part's mean time, in ms to 0.01: one figure per entry of the step's `operations`, in that order. */
  readonly operations: readonly number[];
  readonly otherMs: number;
  readonly outsideMs: number;
}

/** The load model as run: times in ms, rates a second. */
export type LoadSummaryModel =
  | {
      readonly kind: "closed";
      readonly vus: number;
      readonly iterations?: number;
      readonly durationMs?: number;
      readonly pacingMs?: number;
    }
  | {
      readonly kind: "open";
      readonly maxVus: number;
      readonly maxQueued?: number;
      readonly stages: readonly { readonly durationMs: number; readonly from: number; readonly to: number }[];
    };

/** What a threshold bounds: the whole run, a scenario, a step definition's expression or an operation. */
export type LoadThresholdTarget = "run" | "scenario" | "step" | "operation";

/** A threshold's outcome. `measured` is in the metric's unit (ms, a fraction, a count, a rate a second). */
export interface LoadThresholdOutcome {
  readonly target: LoadThresholdTarget;
  /** The scenario's full name, step expression or operation key; absent for the run. */
  readonly name?: string;
  /** A scenario's feature file, as the load resolved its name: two features may share a full name (AM3609). */
  readonly uri?: string;
  readonly metric: string;
  /** The bound as written: `"< 300ms"`, `"< 1%"`. */
  readonly bound: string;
  /** How `measured` is compared with `figure`. */
  readonly comparison: "<" | "<=" | ">" | ">=" | "=";
  /** The bound's figure in the metric's unit, as `measured` is: `300` for `"< 300ms"`, `0.01` for `"< 1%"`. */
  readonly figure: number;
  /** Absent when nothing was measured. */
  readonly measured?: number;
  readonly passed: boolean;
  /** The bound was declared with `stopOnFail`: the load is stopped once it keeps failing. Absent otherwise. */
  readonly stopOnFail?: true;
  /** The period whose figures the bound was judged on (`perf.thresholds.periods`). Absent for the whole load's. */
  readonly period?: string;
}

/** What stopped a load before it ran its course, other than an interrupt. */
export type LoadStop =
  /** A `stopOnFail` threshold, and how long it had been failing. */
  | (Omit<LoadThresholdOutcome, "measured" | "passed" | "stopOnFail"> & { readonly failingMs: number })
  /** A worker process that ended before its share was done (AM3608), and what it said, redacted. */
  | { readonly worker: number; readonly error: string }
  /** The environment's ceiling on a load's length (`perf.limits.duration`), in ms, reached before every iteration ran. */
  | { readonly limit: "duration"; readonly durationMs: number };

/**
 * A tear-down that failed once the load had run (PF15): what failed, what it said (redacted in the process it happened
 * in), and `count`, in how many of the load's own virtual users or worker processes. Identical failures are one entry.
 */
/** A worker process the grace ended (D-228). Its tear-down did not finish. */
export interface LoadEndedWorker {
  /** Its number, from 1. */
  readonly worker: number;
  /**
   * `load`: it was still waiting on its iterations, so the figures are missing what it measured last. `teardown`: its
   * figures were in, and it was in its tear-down.
   */
  readonly during: "load" | "teardown";
}

export type LoadTeardownFailure = (
  | ((
      /** A fixture's cleanup, by the fixture's name. `vu` counts in virtual users, `run` once, the others in processes. */
      | { readonly kind: "fixture"; readonly name: string; readonly scope: "run" | "worker" | "vu" | "feature" }
      /**
       * A hook that runs when a feature, a rule, the worker or the run ends, by its name (`AfterAll`) and its kind: an
       * `afterRun` hook counts once, the others in processes.
       */
      | { readonly kind: "hook"; readonly name: string; readonly hook: HookDescriptor["kind"] }
    ) & {
      /** The untimed smoke pass failed this way too. `count` leaves it out, so it is 0 when only the smoke pass failed. */
      readonly smokePass?: true;
    })
  /** A worker process that ended, or failed, while it tore down: its figures are counted, and the others carried on. */
  | { readonly kind: "worker"; readonly worker: number }
  /**
   * A tear-down still running when the load's grace ran out (D-228), in how many processes: `during`, the fixture or
   * hook it was inside then, when that is known. The load went on to write its summary.
   */
  | {
      readonly kind: "timeout";
      readonly graceMs: number;
      readonly during?: { readonly kind: "fixture" | "hook"; readonly name: string };
    }
) & { readonly error: string; readonly count: number };

/**
 * A group of a load: scenarios with a model of their own, run beside the other groups. A load declared with one
 * `perf.model` is one group, named `default`.
 */
export interface LoadSummaryGroup {
  readonly name: string;
  readonly model: LoadSummaryModel;
  /** When it was declared to start, in ms on the load's clock, which starts before any group's warm-up. */
  readonly startAtMs: number;
  /** How long its model ran unmeasured from its start; 0 for none. */
  readonly warmUpMs: number;
  /** When its measured schedule began, on the same clock. */
  readonly startMs: number;
  /** When its last iteration ended, on the same clock; `startMs` for a group the load was stopped before. */
  readonly endMs: number;
  /** Its scenarios: each a feature's `uri`, `#` and the full name, or the full name alone without a `uri`. */
  readonly scenarios: readonly string[];
  /** Its measured iterations. */
  readonly iterations: number;
}

/**
 * A period of a load: a named window on the load's clock, and what was measured of the iterations due in it, from
 * `fromMs` up to, and not including, `toMs`. A step or an operation is kept when a threshold names it.
 */
export interface LoadSummaryPeriod {
  readonly name: string;
  readonly fromMs: number;
  readonly toMs: number;
  /** The period the others are compared with. Absent otherwise. */
  readonly baseline?: true;
  /** By identity, as a group lists them: a feature's `uri`, `#` and the full name. `latency` is from when each was due. */
  readonly scenarios: readonly { readonly id: string; readonly latency: LoadHistogram; readonly errors: number }[];
  /** By the definition's expression, pooled across the scenarios that use it. */
  readonly steps: readonly { readonly definition: string; readonly latency: LoadHistogram; readonly errors: number }[];
  /** By operation key; `errors` are the calls that ended without a 1xx to 3xx status. */
  readonly operations: readonly { readonly key: string; readonly latency: LoadHistogram; readonly errors: number }[];
}

/**
 * What one group did in one window of a load: the iterations due in it (`arrivals`, the dropped ones among them), the
 * ones that ended in it (`completed`, the failed ones among them), and the most virtual users running one at once.
 */
export interface LoadSeriesGroup {
  readonly arrivals: number;
  readonly completed: number;
  readonly errors: number;
  readonly dropped: number;
  readonly activeUsers: number;
}

/** One window of a load's series. */
export interface LoadSeriesPoint {
  /** When it opens, in ms on the load's clock. */
  readonly t: number;
  /** One entry per group, in the order of the record's `groups`: its counts in the order of the series' `groupFields`. */
  readonly groups: readonly (readonly number[])[];
  /**
   * The p95, in ms to three significant figures, of what ended in the window; `null` where nothing did. A threshold's
   * p95 is read through the series' `thresholdScenarios`.
   */
  readonly p95: {
    /**
     * One entry per threshold whose `thresholdScenarios` entry is `null`, in order: the p95 of what that threshold
     * bounds (of the whole load for a `run` bound on a time; `null` for a `run` bound on anything else).
     */
    readonly thresholds: readonly (number | null)[];
    /**
     * One entry per scenario, in the order of the record's `scenarios`. Absent for a load of more than 40 scenarios,
     * which keeps the p95 of the thresholds' targets alone.
     */
    readonly scenarios?: readonly (number | null)[];
  };
}

/**
 * A load over time: windows of one width on the load's clock, the first at 0, with none left out. A second wide, or
 * wider so there are 600 at most: the width is set before the load starts, from its planned length, or from its
 * duration limit when it has none. What runs past the 600th window is in it.
 */
export interface LoadSummarySeries {
  readonly windowMs: number;
  /** The order of each group's counts in a point. */
  readonly groupFields: readonly (keyof LoadSeriesGroup)[];
  /**
   * One entry per threshold, in the order of the record's `thresholds`: the index, in a point's `p95.scenarios`, of the
   * scenario the threshold bounds, whose p95 is its own; `null` where the threshold's is in `p95.thresholds`.
   */
  readonly thresholdScenarios: readonly (number | null)[];
  readonly points: readonly LoadSeriesPoint[];
}

/** Why an iteration was kept in full (PF22). One that is both slow and failed is `slowest`, with its `errorGroup`. */
export type LoadExemplarKind = "slowest" | "failed" | "typical";

/** One iteration of a load kept in full (PF22): its facts, and its steps, hooks, exchanges and logs. Masked. */
export interface LoadExemplar {
  /** Its scenario, as `scenarios[].scenario` and `scenarios[].uri` name it. */
  readonly scenario: string;
  readonly uri?: string;
  readonly kind: LoadExemplarKind;
  /** The key of `errors` it is counted under, when it failed. */
  readonly errorGroup?: string;
  /** The load group it ran in. */
  readonly group: string;
  /** The process that ran it, from 1, and its virtual user there, from 1. */
  readonly worker: number;
  readonly vu: number;
  /** When it was due and when it started, in ms on the load's clock. */
  readonly intendedMs: number;
  readonly startMs: number;
  /** From when it was due, and from when it started, to when it ended. */
  readonly latencyMs: number;
  readonly serviceMs: number;
  /** `failed` when it threw, else the status the executor concluded. */
  readonly outcome: string;
  /**
   * The iteration as a scenario view (D-132). Its attachments keep their text bodies, so an HTTP exchange can be
   * shown; long logs, bodies and messages are cut.
   */
  readonly view: ScenarioView;
}

/** `application/vnd.autometa.load-summary+json`, version 1. */
export interface LoadSummaryRecord {
  readonly version: 1;
  /** The environment the load ran in, whose `perf` it used. */
  readonly environment: string;
  /** The origins the load was allowed to reach. */
  readonly targets: readonly string[];
  readonly seed: number;
  /** How many processes carried the load (D-214): 1 when it ran in the command's own. */
  readonly workers: number;
  /** The load's groups, in the order config declares them (D-220): one at least. */
  readonly groups: readonly LoadSummaryGroup[];
  /** The load's periods (D-220), in the order config declares them. Absent when it declares none. */
  readonly periods?: readonly LoadSummaryPeriod[];
  /** The load over time (D-220). Absent from a record written before it was kept. */
  readonly series?: LoadSummarySeries;
  /** How long the measured load took: from the first group to be measured to the end of the last. */
  readonly wallMs: number;
  readonly iterations: number;
  /** The load was stopped before it ran its course: by an interrupt, or by `stoppedBy`. */
  readonly stopped: boolean;
  /**
   * The iterations still running when a stopped or failed load's grace ran out, and abandoned (PF11, D-228): 0 normally.
   * With a worker in `endedWorkers` during the load, at least this many: its are counted as its last window saw them.
   */
  readonly abandoned: number;
  /** How long the load waited for the iterations running when it was stopped, failed or reached its end (D-228). */
  readonly graceMs: number;
  /**
   * The workers the main process ended once the grace was over (D-228), still waiting on their iterations (`load`) or
   * in their tear-down (`teardown`), each once, by number in order: none normally. Their tear-down did not finish.
   */
  readonly endedWorkers: readonly LoadEndedWorker[];
  /**
   * The iterations that were due on a schedule, and how many never ran: an open model's arrivals that found no free
   * virtual user, and a paced closed model's slots left unrun when its duration ended. A paced closed model that ran
   * every slot, with no open model beside it, has none.
   */
  readonly arrivals?: { readonly arrived: number; readonly dropped: number };
  /** How to read every histogram's buckets. */
  readonly histogram: {
    readonly floorMs: number;
    readonly growth: number;
    /** How many buckets one bar of a chart spans: what a step's `parts` are kept per. */
    readonly bucketsPerBar: number;
  };
  /** Per scenario: `latency` from when each iteration was due, `service` from when it started. */
  readonly scenarios: readonly {
    /** Its full name: the feature's, the rule's and the outline's titles, then its own. */
    readonly scenario: string;
    /**
     * Its feature's file, as the plan names it. A scenario is its `uri` and its `scenario` together: two of one name
     * in two features are two entries. Absent when the executor named no file.
     */
    readonly uri?: string;
    /** Its share of its group's mix, 0 to 1. */
    readonly share?: number;
    /** The group it ran in. */
    readonly group: string;
    readonly latency: LoadHistogram;
    readonly service: LoadHistogram;
    readonly errors: number;
    /** Iterations that started more than 50 ms after they were due: later than timer jitter explains. */
    readonly late: number;
  }[];
  /** Per step, in the scenario it ran in; pooled across scenarios by `definition`. */
  readonly steps: readonly {
    readonly scenario: string;
    /** Its scenario's feature file: with `scenario`, which scenario it belongs to. */
    readonly uri?: string;
    readonly index: number;
    readonly keyword: string;
    readonly text: string;
    /** The matched definition's expression. */
    readonly definition?: string;
    /** The definition says `{ perf: "setup" }`. */
    readonly setUp: boolean;
    /** The step's wall time, iteration by iteration. */
    readonly latency: LoadHistogram;
    /** The step's wall time over every iteration, and its mean, in ms. */
    readonly totalMs: number;
    readonly meanMs: number;
    /**
     * The HTTP calls made in this step, by operation key: how many, and how long in all as the client timed them. The
     * step's `totalMs` less theirs is its time outside requests (test code, fixtures, assertions, waits).
     */
    readonly operations: readonly { readonly key: string; readonly count: number; readonly totalMs: number }[];
    /**
     * The operations a step calls beyond the eight with the most time (and any a threshold names), folded (D-217): how
     * many operations, their calls and their time. Absent when the step called no more. `parts` and `bands` count
     * their time as other requests.
     */
    readonly otherOperations?: { readonly operations: number; readonly count: number; readonly totalMs: number };
    /** What its iterations spent their time on, per bar of its chart. Absent for a set-up step. */
    readonly parts?: LoadStepParts;
    /** Its typical iterations' parts, and its slow ones'. Absent for a set-up step. */
    readonly bands?: readonly LoadStepBand[];
    readonly errors: number;
  }[];
  /** Per operation: `operationId`, else `METHOD template`, else the step and method. */
  readonly operations: readonly {
    readonly key: string;
    readonly latency: LoadHistogram;
    /** Status code, or the error class of a call with no response, to how many calls ended so. */
    readonly outcomes: Readonly<Record<string, number>>;
  }[];
  /** Failed iterations by where they failed and what was thrown, numbers and ids masked, to how many. */
  readonly errors: Readonly<Record<string, number>>;
  /** HTTP calls recorded while no iteration was open. */
  readonly unattributed: number;
  readonly thresholds: readonly LoadThresholdOutcome[];
  /**
   * The load generator's own health (PF25): its event loop's worst p99 delay over one-second windows, the longest
   * run of windows at 50 ms or more, whether that run reached 5 s (the generator may have been the bottleneck), and
   * the CPU the load took, in ms. For a load with workers the delay and its windows are those of the processes that
   * ran iterations, and the main process's are in `mainProcess`; `cpuMs` is of them all.
   */
  readonly generator?: {
    readonly windows: number;
    readonly loopDelayP99Ms: number;
    readonly overloadedWindows: number;
    readonly overloaded: boolean;
    readonly cpuMs: number;
    /**
     * The same of the main process of a load with workers, which runs no iteration: it merges their figures, so its
     * delay holds up the live line and the stop checks and no latency measured. Absent without workers.
     */
    readonly mainProcess?: {
      readonly loopDelayP99Ms: number;
      readonly overloadedWindows: number;
      readonly overloaded: boolean;
    };
  };
  /**
   * Every iteration recorded its assertions, not the smoke pass's alone (`perf.assertionRecords`), so the latencies
   * include the cost. Absent by default.
   */
  readonly assertionRecords?: "all";
  /** What stopped the load: a `stopOnFail` threshold, a worker that ended early, or the duration limit. */
  readonly stoppedBy?: LoadStop;
  /** The tear-downs that failed after the load: its figures are whole. Absent when every one passed, never empty. */
  readonly teardownFailures?: readonly LoadTeardownFailure[];
  /** The iterations kept in full (PF22): the slowest, the first failures of each error group, and a typical one. */
  readonly exemplars?: readonly LoadExemplar[];
}

/** The body and media type of an attachment that carries one of Autometa's records. */
export interface RecordAttachment {
  readonly mediaType: AutometaMediaType;
  readonly body: string;
}

/**
 * Each helper serialises a record into the body and media type to pass to `attach`:
 * `const { body, mediaType } = activityAttachment(record); await attach(body, mediaType)`.
 */
export function activityAttachment(record: ActivityRecord): RecordAttachment {
  return { mediaType: ACTIVITY_MEDIA_TYPE, body: JSON.stringify(record) };
}

export function assertionAttachment(record: AssertionRecord): RecordAttachment {
  return { mediaType: ASSERTION_MEDIA_TYPE, body: JSON.stringify(record) };
}

export function scenarioOutcomeAttachment(record: ScenarioOutcomeRecord): RecordAttachment {
  return { mediaType: SCENARIO_OUTCOME_MEDIA_TYPE, body: JSON.stringify(record) };
}

export function featureFailureAttachment(record: FeatureFailureRecord): RecordAttachment {
  return { mediaType: FEATURE_FAILURE_MEDIA_TYPE, body: JSON.stringify(record) };
}

export function runAttachment(record: RunRecord): RecordAttachment {
  return { mediaType: RUN_MEDIA_TYPE, body: JSON.stringify(record) };
}

export function loadSummaryAttachment(record: LoadSummaryRecord): RecordAttachment {
  return { mediaType: LOAD_SUMMARY_MEDIA_TYPE, body: JSON.stringify(record) };
}

/**
 * The media type of a log entry, and the helpers that build and read it (D-134 item 8). They live in `@autometa/events`,
 * where the entry is made; they are re-exported so a reader of the Messages stream finds them beside the other media
 * types, and nothing else builds or parses the string.
 */
export { LOG_MEDIA_TYPE, logMediaType, readLogEntry, type LogEntry, type LogLevel, type LogSource } from "@autometa/events";
