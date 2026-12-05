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
 * What one assertion checked and whether it held. Reserved; `@autometa/assertions` does not emit
 * it yet (activities and insights, AC7).
 */
export const ASSERTION_MEDIA_TYPE = "application/vnd.autometa.assertion+json";

/**
 * One HTTP exchange, with redacted headers and a bounded body. Reserved; `@autometa/http` does not
 * emit it yet (OpenAPI design, section 7.4). An HTTP exchange is also an activity of kind `http`;
 * this type keeps the shape the coverage report reads.
 */
export const HTTP_EXCHANGE_MEDIA_TYPE = "application/vnd.autometa.http-exchange+json";

/**
 * Why a scenario ended the way it did, when Cucumber Messages cannot say: the reason a scenario
 * was skipped (`tag-filter`, `skip-tag`, `skip-mode`) or left pending. Emitted by this package.
 */
export const SCENARIO_OUTCOME_MEDIA_TYPE = "application/vnd.autometa.scenario-outcome+json";

export const AUTOMETA_MEDIA_TYPES = [
  ACTIVITY_MEDIA_TYPE,
  ASSERTION_MEDIA_TYPE,
  HTTP_EXCHANGE_MEDIA_TYPE,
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
 * value written by the test, never the actual value. Full values appear only on a failure, after
 * redaction (AC7).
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
   * Present when `each()` folded repeats into one record: `{ checked: 50, failed: 2 }`.
   */
  readonly folded?: { readonly checked: number; readonly failed: number };
  /** Present on a failure only. */
  readonly failure?: {
    readonly message: string;
    readonly expected?: unknown;
    readonly actual?: unknown;
  };
}

/**
 * `application/vnd.autometa.http-exchange+json`, version 1.
 */
export interface HttpExchangeRecord {
  readonly version: 1;
  readonly id: string;
  readonly method: string;
  /** The URL with the query string redacted according to the client's rules. */
  readonly url: string;
  /** The OpenAPI operation id, when the client has a spec and the call matched an operation. */
  readonly operationId?: string;
  readonly startedAt: number;
  readonly durationMs: number;
  readonly attempts?: number;
  readonly request: HttpMessageRecord;
  readonly response?: HttpMessageRecord & { readonly status: number };
  readonly error?: { readonly message: string };
}

export interface HttpMessageRecord {
  readonly headers: Readonly<Record<string, string>>;
  /** Present when the client's capture rule kept the body. Bounded by `maxBodyBytes`. */
  readonly body?: string;
  readonly bodyTruncated?: boolean;
}

/** `application/vnd.autometa.scenario-outcome+json`, version 1. */
export interface ScenarioOutcomeRecord {
  readonly version: 1;
  readonly status: "skipped" | "pending";
  /**
   * Why. For `skipped`: `tag-filter`, `skip-tag` or `skip-mode`, or absent when a step skipped the
   * scenario itself. For `pending`: the reason given to `Pending(...)`, when there was one.
   */
  readonly reason?: string;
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

export function httpExchangeAttachment(record: HttpExchangeRecord): RecordAttachment {
  return { mediaType: HTTP_EXCHANGE_MEDIA_TYPE, body: JSON.stringify(record) };
}

export function scenarioOutcomeAttachment(record: ScenarioOutcomeRecord): RecordAttachment {
  return { mediaType: SCENARIO_OUTCOME_MEDIA_TYPE, body: JSON.stringify(record) };
}
