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
 * The server's spans of one trace, fetched from a tracing backend after the run and attached to the attempt whose
 * requests started it. Written by `autometa traces fetch` (`@autometa/traces-fetch`).
 */
export const TRACE_MEDIA_TYPE = "application/vnd.autometa.trace+json";

/** What one `autometa traces fetch` found, attached to the test run. */
export const TRACE_SUMMARY_MEDIA_TYPE = "application/vnd.autometa.trace-summary+json";

export const AUTOMETA_MEDIA_TYPES = [
  ACTIVITY_MEDIA_TYPE,
  ASSERTION_MEDIA_TYPE,
  FEATURE_FAILURE_MEDIA_TYPE,
  HTTP_EXCHANGE_MEDIA_TYPE,
  RUN_MEDIA_TYPE,
  SCENARIO_OUTCOME_MEDIA_TYPE,
  TRACE_MEDIA_TYPE,
  TRACE_SUMMARY_MEDIA_TYPE,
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
  /**
   * The config's `tracing.link`: where a tracing backend shows a trace, holding `{traceId}`. A report links the trace ids
   * of the run's HTTP exchanges to it. Absent when the config sets none.
   */
  readonly traceLink?: string;
}

/**
 * What became of one trace: its spans were all there (`found`), some were when the wait ended (`partial`), none were
 * (`not-found`), it was never asked for because it was not sampled (`not-sampled`), or the backend failed (`error`).
 */
export type TraceOutcome = "found" | "partial" | "not-found" | "not-sampled" | "error";

/** One span a server recorded, as a fetch keeps it: allow-listed attributes, masked and capped. */
export interface TraceRecordSpan {
  /** 16 hex digits. */
  readonly spanId: string;
  /** 16 hex digits. Absent for a root. */
  readonly parentSpanId?: string;
  readonly name: string;
  readonly service?: string;
  readonly kind?: "server" | "client" | "internal" | "producer" | "consumer";
  /** Milliseconds since the epoch, by the server's clock. */
  readonly startMs: number;
  readonly durationMs: number;
  readonly status: "unset" | "ok" | "error";
  readonly statusMessage?: string;
  readonly attributes: Readonly<Record<string, string | number | boolean>>;
}

/** One log line of a trace. Fetched only when asked for. */
export interface TraceRecordLog {
  readonly timeMs: number;
  readonly severity?: string;
  readonly message: string;
  readonly service?: string;
  readonly spanId?: string;
}

/** `application/vnd.autometa.trace+json`, version 1. */
export interface TraceRecord {
  readonly version: 1;
  /** 32 hex digits: the id the attempt's requests carried. */
  readonly traceId: string;
  /** The name of the source the spans came from, such as `otlp`. */
  readonly source: string;
  /** When they were fetched, as ISO 8601. */
  readonly fetchedAt: string;
  readonly status: TraceOutcome;
  /** For a person: why a trace has no spans, or what failed. */
  readonly note?: string;
  readonly spans: readonly TraceRecordSpan[];
  readonly logs?: readonly TraceRecordLog[];
  /** What the caps cut. Absent when nothing was. */
  readonly omitted?: { readonly spans: number; readonly logs: number };
}

/** `application/vnd.autometa.trace-summary+json`, version 1: the counts of the traces a stream now holds. */
export interface TraceSummaryRecord {
  readonly version: 1;
  readonly found: number;
  readonly partial: number;
  readonly notFound: number;
  readonly notSampled: number;
  readonly errors: number;
  /** Traces the cap left unfetched. */
  readonly capped: number;
  /** Their ids. */
  readonly cappedTraceIds?: readonly string[];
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

export function traceAttachment(record: TraceRecord): RecordAttachment {
  return { mediaType: TRACE_MEDIA_TYPE, body: JSON.stringify(record) };
}

export function traceSummaryAttachment(record: TraceSummaryRecord): RecordAttachment {
  return { mediaType: TRACE_SUMMARY_MEDIA_TYPE, body: JSON.stringify(record) };
}

/**
 * The media type of a log entry, and the helpers that build and read it (D-134 item 8). They live in `@autometa/events`,
 * where the entry is made; they are re-exported so a reader of the Messages stream finds them beside the other media
 * types, and nothing else builds or parses the string.
 */
export { LOG_MEDIA_TYPE, logMediaType, readLogEntry, type LogEntry, type LogLevel, type LogSource } from "@autometa/events";
