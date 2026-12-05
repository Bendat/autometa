import {
  ACTIVITY_MEDIA_TYPE,
  ASSERTION_MEDIA_TYPE,
  HTTP_EXCHANGE_MEDIA_TYPE,
  SCENARIO_OUTCOME_MEDIA_TYPE,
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

const messageSchema = {
  type: "object",
  required: ["headers"],
  properties: {
    headers: { type: "object", additionalProperties: { type: "string" } },
    body: { type: "string" },
    bodyTruncated: { type: "boolean" },
  },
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
    folded: {
      type: "object",
      required: ["checked", "failed"],
      properties: { checked: { type: "integer" }, failed: { type: "integer" } },
    },
    failure: {
      type: "object",
      required: ["message"],
      properties: { message: { type: "string" }, expected: {}, actual: {} },
    },
  },
};

export const HTTP_EXCHANGE_SCHEMA: RecordSchema = {
  $schema: DRAFT,
  $id: HTTP_EXCHANGE_MEDIA_TYPE,
  title: "Autometa HTTP exchange record, version 1",
  type: "object",
  required: ["version", "id", "method", "url", "startedAt", "durationMs", "request"],
  properties: {
    version: { const: 1 },
    id: { type: "string" },
    method: { type: "string" },
    url: { type: "string" },
    operationId: { type: "string" },
    startedAt: { type: "number" },
    durationMs: { type: "number" },
    attempts: { type: "integer" },
    request: messageSchema,
    response: {
      ...messageSchema,
      required: ["headers", "status"],
      properties: { ...messageSchema.properties, status: { type: "integer" } },
    },
    error: { type: "object", required: ["message"], properties: { message: { type: "string" } } },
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
    status: { enum: ["skipped", "pending"] },
    reason: { type: "string" },
  },
};

/** Every schema, keyed by the media type it describes. */
export const RECORD_SCHEMAS: Readonly<Record<string, RecordSchema>> = {
  [ACTIVITY_MEDIA_TYPE]: ACTIVITY_SCHEMA,
  [ASSERTION_MEDIA_TYPE]: ASSERTION_SCHEMA,
  [HTTP_EXCHANGE_MEDIA_TYPE]: HTTP_EXCHANGE_SCHEMA,
  [SCENARIO_OUTCOME_MEDIA_TYPE]: SCENARIO_OUTCOME_SCHEMA,
};
