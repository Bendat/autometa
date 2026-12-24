import {
  ACTIVITY_MEDIA_TYPE,
  ASSERTION_MEDIA_TYPE,
  FEATURE_FAILURE_MEDIA_TYPE,
  RUN_MEDIA_TYPE,
  SCENARIO_OUTCOME_MEDIA_TYPE,
  TRACE_MEDIA_TYPE,
  TRACE_SUMMARY_MEDIA_TYPE,
} from "./media-types.js";

/**
 * JSON Schemas (draft 2020-12) for the records Autometa writes into the Messages stream. They are
 * the contract for readers written in other languages. Unknown properties are allowed on purpose:
 * a reader must ignore fields it does not know.
 */
export interface RecordSchema {
  readonly $schema: "https://json-schema.org/draft/2020-12/schema";
  readonly $id: string;
  readonly title: string;
  readonly type: "object";
  readonly required: readonly string[];
  readonly properties: Readonly<Record<string, unknown>>;
}

const DRAFT = "https://json-schema.org/draft/2020-12/schema" as const;

const errorSchema = {
  type: "object",
  required: ["message"],
  properties: { type: { type: "string" }, message: { type: "string" } },
} as const;

export const ACTIVITY_SCHEMA: RecordSchema = {
  $schema: DRAFT,
  $id: ACTIVITY_MEDIA_TYPE,
  title: "Autometa activity record, version 1",
  type: "object",
  required: ["version", "id", "kind", "name", "startedAt", "durationMs", "status"],
  properties: {
    version: { const: 1 },
    id: { type: "string" },
    kind: { enum: ["http", "db", "queue", "browser", "custom"] },
    name: { type: "string" },
    startedAt: { type: "number" },
    durationMs: { type: "number" },
    status: { enum: ["passed", "failed"] },
    parentId: { type: "string" },
    attempts: { type: "integer" },
    summary: { type: "object" },
    error: errorSchema,
  },
};

export const ASSERTION_SCHEMA: RecordSchema = {
  $schema: DRAFT,
  $id: ASSERTION_MEDIA_TYPE,
  title: "Autometa assertion record, version 1",
  type: "object",
  required: ["version", "matcher", "mode", "passed"],
  properties: {
    version: { const: 1 },
    matcher: { type: "string" },
    label: { type: "string" },
    mode: { enum: ["hard", "soft", "polled"] },
    passed: { type: "boolean" },
    source: { type: "string" },
    expected: { type: "string" },
    activityId: { type: "string" },
    attempts: { type: "integer" },
    compared: {
      type: "object",
      properties: {
        actual: { type: "string" },
        truncated: { type: "boolean" },
        columns: { type: "array", items: { type: "string" } },
        rows: { type: "integer" },
        cells: { type: "array", items: { type: "array", items: { type: "string" } } },
      },
    },
    lastFailure: { type: "string" },
    folded: {
      type: "object",
      required: ["checked", "failed"],
      properties: {
        checked: { type: "integer" },
        failed: { type: "integer" },
        total: { type: "integer" },
        failures: {
          type: "array",
          items: {
            type: "object",
            required: ["index", "matcher", "message"],
            properties: {
              index: { type: "integer" },
              matcher: { type: "string" },
              label: { type: "string" },
              message: { type: "string" },
            },
          },
        },
      },
    },
    withheld: { type: "boolean" },
    masked: { type: "boolean" },
    omitted: {
      type: "object",
      required: ["passed"],
      properties: { passed: { type: "integer" }, failed: { type: "integer" } },
    },
    failure: {
      type: "object",
      required: ["message"],
      properties: { message: { type: "string" }, expected: {}, actual: {}, lossy: { type: "boolean" } },
    },
  },
};

export const SCENARIO_OUTCOME_SCHEMA: RecordSchema = {
  $schema: DRAFT,
  $id: SCENARIO_OUTCOME_MEDIA_TYPE,
  title: "Autometa scenario outcome record, version 1",
  type: "object",
  required: ["version", "status"],
  properties: {
    version: { const: 1 },
    status: { enum: ["passed", "failed", "skipped", "pending", "inconclusive", "judge-error", "budget-exceeded"] },
    reason: { type: "string" },
    attempts: { type: "integer" },
    flaky: { const: true },
    repeat: {
      type: "object",
      required: ["index", "of"],
      properties: {
        index: { type: "integer" },
        of: { type: "integer" },
        passed: { type: "integer" },
        failed: { type: "integer" },
        other: { type: "integer" },
      },
    },
    quarantine: {
      type: "object",
      required: ["state", "reason", "owner", "since"],
      properties: {
        state: { enum: ["held", "passed"] },
        reason: { type: "string" },
        owner: { type: "string" },
        since: { type: "string" },
        expires: { type: "string" },
        issue: { type: "string" },
      },
    },
  },
};

export const FEATURE_FAILURE_SCHEMA: RecordSchema = {
  $schema: DRAFT,
  $id: FEATURE_FAILURE_MEDIA_TYPE,
  title: "Autometa feature failure record, version 1",
  type: "object",
  required: ["version", "uri", "message"],
  properties: {
    version: { const: 1 },
    uri: { type: "string" },
    code: { type: "string" },
    node: { type: "string" },
    message: { type: "string" },
  },
};

export const RUN_SCHEMA: RecordSchema = {
  $schema: DRAFT,
  $id: RUN_MEDIA_TYPE,
  title: "Autometa run record, version 1",
  type: "object",
  required: ["version", "environment"],
  properties: {
    version: { const: 1 },
    environment: { type: "string" },
    cli: { type: "string" },
    traceLink: { type: "string" },
  },
};

export const TRACE_SCHEMA: RecordSchema = {
  $schema: DRAFT,
  $id: TRACE_MEDIA_TYPE,
  title: "Autometa trace record, version 1",
  type: "object",
  required: ["version", "traceId", "source", "fetchedAt", "status", "spans"],
  properties: {
    version: { const: 1 },
    traceId: { type: "string", pattern: "^[0-9a-f]{32}$" },
    source: { type: "string" },
    fetchedAt: { type: "string" },
    status: { enum: ["found", "partial", "not-found", "not-sampled", "error"] },
    note: { type: "string" },
    spans: {
      type: "array",
      items: {
        type: "object",
        required: ["spanId", "name", "startMs", "durationMs", "status", "attributes"],
        properties: {
          spanId: { type: "string" },
          parentSpanId: { type: "string" },
          name: { type: "string" },
          service: { type: "string" },
          kind: { enum: ["server", "client", "internal", "producer", "consumer"] },
          startMs: { type: "number" },
          durationMs: { type: "number", minimum: 0 },
          status: { enum: ["unset", "ok", "error"] },
          statusMessage: { type: "string" },
          attributes: { type: "object" },
        },
      },
    },
    logs: {
      type: "array",
      items: {
        type: "object",
        required: ["timeMs", "message"],
        properties: {
          timeMs: { type: "number" },
          severity: { type: "string" },
          message: { type: "string" },
          service: { type: "string" },
          spanId: { type: "string" },
        },
      },
    },
    omitted: {
      type: "object",
      required: ["spans", "logs"],
      properties: { spans: { type: "integer", minimum: 0 }, logs: { type: "integer", minimum: 0 } },
    },
  },
};

export const TRACE_SUMMARY_SCHEMA: RecordSchema = {
  $schema: DRAFT,
  $id: TRACE_SUMMARY_MEDIA_TYPE,
  title: "Autometa trace summary record, version 1",
  type: "object",
  required: ["version", "found", "partial", "notFound", "notSampled", "errors", "capped"],
  properties: {
    version: { const: 1 },
    found: { type: "integer", minimum: 0 },
    partial: { type: "integer", minimum: 0 },
    notFound: { type: "integer", minimum: 0 },
    notSampled: { type: "integer", minimum: 0 },
    errors: { type: "integer", minimum: 0 },
    capped: { type: "integer", minimum: 0 },
    cappedTraceIds: { type: "array", items: { type: "string" } },
  },
};

/**
 * The schemas of the records this package owns, keyed by the media type each describes. A record
 * owned by another package (the HTTP exchange) is defined and tested there.
 */
export const RECORD_SCHEMAS: Readonly<Record<string, RecordSchema>> = {
  [ACTIVITY_MEDIA_TYPE]: ACTIVITY_SCHEMA,
  [ASSERTION_MEDIA_TYPE]: ASSERTION_SCHEMA,
  [SCENARIO_OUTCOME_MEDIA_TYPE]: SCENARIO_OUTCOME_SCHEMA,
  [FEATURE_FAILURE_MEDIA_TYPE]: FEATURE_FAILURE_SCHEMA,
  [RUN_MEDIA_TYPE]: RUN_SCHEMA,
  [TRACE_MEDIA_TYPE]: TRACE_SCHEMA,
  [TRACE_SUMMARY_MEDIA_TYPE]: TRACE_SUMMARY_SCHEMA,
};
