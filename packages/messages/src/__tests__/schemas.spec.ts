import { describe, expect, it } from "vitest";

import {
  ACTIVITY_MEDIA_TYPE,
  ASSERTION_MEDIA_TYPE,
  AUTOMETA_MEDIA_TYPES,
  HTTP_EXCHANGE_MEDIA_TYPE,
  RECORD_SCHEMAS,
  SCENARIO_OUTCOME_MEDIA_TYPE,
  activityAttachment,
  assertionAttachment,
  httpExchangeAttachment,
  isAutometaMediaType,
  scenarioOutcomeAttachment,
  type ActivityRecord,
  type AssertionRecord,
  type HttpExchangeRecord,
} from "../index.js";

/** Checks `value` against the subset of JSON Schema the record schemas use. */
function validate(schema: Record<string, unknown>, value: unknown, path = "$"): string[] {
  const errors: string[] = [];
  if ("const" in schema && value !== schema.const) {
    errors.push(`${path}: expected ${JSON.stringify(schema.const)}`);
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    errors.push(`${path}: expected one of ${JSON.stringify(schema.enum)}`);
  }
  const type = schema.type;
  if (type === "object") {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return [`${path}: expected an object`];
    }
    const record = value as Record<string, unknown>;
    for (const key of (schema.required as string[] | undefined) ?? []) {
      if (!(key in record)) errors.push(`${path}.${key}: required`);
    }
    const properties = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
    for (const [key, child] of Object.entries(record)) {
      if (properties[key]) {
        errors.push(...validate(properties[key], child, `${path}.${key}`));
      } else if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
        errors.push(...validate(schema.additionalProperties as Record<string, unknown>, child, `${path}.${key}`));
      }
    }
  } else if (type === "string" && typeof value !== "string") {
    errors.push(`${path}: expected a string`);
  } else if (type === "number" && typeof value !== "number") {
    errors.push(`${path}: expected a number`);
  } else if (type === "integer" && !Number.isInteger(value)) {
    errors.push(`${path}: expected an integer`);
  } else if (type === "boolean" && typeof value !== "boolean") {
    errors.push(`${path}: expected a boolean`);
  }
  return errors;
}

const ACTIVITY: ActivityRecord = {
  version: 1,
  id: "a1",
  kind: "http",
  name: "POST /orders",
  startedAt: 1_700_000_000_000,
  durationMs: 41,
  status: "failed",
  attempts: 2,
  parentId: "a0",
  summary: { status: 503 },
  error: { type: "Error", message: "service unavailable" },
};

const ASSERTION: AssertionRecord = {
  version: 1,
  matcher: "toBe",
  mode: "soft",
  passed: false,
  label: "order total",
  source: "src/steps/orders.steps.ts:21",
  expected: "2.50",
  failure: { message: "Expected 2.5, received 3", expected: 2.5, actual: 3 },
};

const EXCHANGE: HttpExchangeRecord = {
  version: 1,
  id: "x1",
  method: "POST",
  url: "https://api.example.test/orders",
  operationId: "createOrder",
  startedAt: 1_700_000_000_000,
  durationMs: 41,
  request: { headers: { authorization: "[redacted]" }, body: '{"drink":"espresso"}' },
  response: { status: 201, headers: { "content-type": "application/json" }, bodyTruncated: false },
};

describe("record schemas", () => {
  it("has a schema for every Autometa media type, identified by it", () => {
    expect(Object.keys(RECORD_SCHEMAS).sort()).toEqual([...AUTOMETA_MEDIA_TYPES].sort());
    for (const [mediaType, schema] of Object.entries(RECORD_SCHEMAS)) {
      expect(schema.$id).toBe(mediaType);
      expect(schema.required).toContain("version");
    }
  });

  it.each([
    [ACTIVITY_MEDIA_TYPE, ACTIVITY, activityAttachment(ACTIVITY)],
    [ASSERTION_MEDIA_TYPE, ASSERTION, assertionAttachment(ASSERTION)],
    [HTTP_EXCHANGE_MEDIA_TYPE, EXCHANGE, httpExchangeAttachment(EXCHANGE)],
    [
      SCENARIO_OUTCOME_MEDIA_TYPE,
      { version: 1, status: "skipped", reason: "skip-tag" },
      scenarioOutcomeAttachment({ version: 1, status: "skipped", reason: "skip-tag" }),
    ],
  ])("accepts a valid %s record, as serialised for attach", (mediaType, record, attachment) => {
    const schema = RECORD_SCHEMAS[mediaType] as unknown as Record<string, unknown>;
    expect(validate(schema, record)).toEqual([]);
    expect(attachment.mediaType).toBe(mediaType);
    expect(validate(schema, JSON.parse(attachment.body))).toEqual([]);
  });

  it("rejects a record missing a required field or with a wrong value", () => {
    const schema = RECORD_SCHEMAS[ACTIVITY_MEDIA_TYPE] as unknown as Record<string, unknown>;
    expect(validate(schema, { ...ACTIVITY, name: undefined, version: 2, kind: "mainframe" })).toEqual(
      expect.arrayContaining([
        expect.stringContaining("$.version"),
        expect.stringContaining("$.kind"),
      ])
    );
    expect(validate(schema, { version: 1 })).toContain("$.id: required");
  });

  it("lets a reader ignore fields it does not know", () => {
    const schema = RECORD_SCHEMAS[ASSERTION_MEDIA_TYPE] as unknown as Record<string, unknown>;
    expect(validate(schema, { ...ASSERTION, addedInVersion1_1: true })).toEqual([]);
  });

  it("recognises Autometa media types, including ones added later", () => {
    expect(isAutometaMediaType("application/vnd.autometa.labels+json")).toBe(true);
    expect(isAutometaMediaType("application/json")).toBe(false);
  });
});
