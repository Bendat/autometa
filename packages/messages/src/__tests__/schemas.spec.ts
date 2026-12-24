import { describe, expect, it } from "vitest";

import {
  ACTIVITY_MEDIA_TYPE,
  ASSERTION_MEDIA_TYPE,
  AUTOMETA_MEDIA_TYPES,
  FEATURE_FAILURE_MEDIA_TYPE,
  HTTP_EXCHANGE_MEDIA_TYPE,
  RECORD_SCHEMAS,
  RUN_MEDIA_TYPE,
  SCENARIO_OUTCOME_MEDIA_TYPE,
  activityAttachment,
  assertionAttachment,
  featureFailureAttachment,
  isAutometaMediaType,
  TRACE_MEDIA_TYPE,
  TRACE_SUMMARY_MEDIA_TYPE,
  runAttachment,
  scenarioOutcomeAttachment,
  traceAttachment,
  traceSummaryAttachment,
  type ActivityRecord,
  type AssertionRecord,
  type TraceRecord,
  type TraceSummaryRecord,
} from "../index.js";
import { validateRecord } from "../testing/index.js";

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

const TRACE: TraceRecord = {
  version: 1,
  traceId: "0af7651916cd43dd8448eb211c80319c",
  source: "otlp",
  fetchedAt: "2026-01-01T00:00:00.000Z",
  status: "partial",
  note: "the wait ended while spans were still arriving",
  spans: [
    {
      spanId: "00f067aa0ba902b7",
      parentSpanId: "b7ad6b7169203331",
      name: "GET /orders",
      service: "orders",
      kind: "server",
      startMs: 1,
      durationMs: 2,
      status: "error",
      statusMessage: "boom",
      attributes: { "http.response.status_code": 500 },
    },
  ],
  logs: [{ timeMs: 1, severity: "ERROR", message: "boom", service: "orders", spanId: "00f067aa0ba902b7" }],
  omitted: { spans: 1, logs: 0 },
};

const TRACE_SUMMARY: TraceSummaryRecord = {
  version: 1,
  found: 1,
  partial: 0,
  notFound: 0,
  notSampled: 0,
  errors: 0,
  capped: 1,
  cappedTraceIds: ["0af7651916cd43dd8448eb211c80319c"],
};

describe("record schemas", () => {
  it("has a schema for every media type this package owns, identified by it", () => {
    // The HTTP exchange record is owned, and its schema tested, by `@autometa/http` (D-55 item 4).
    expect(Object.keys(RECORD_SCHEMAS).sort()).toEqual(
      AUTOMETA_MEDIA_TYPES.filter((mediaType) => mediaType !== HTTP_EXCHANGE_MEDIA_TYPE).sort()
    );
    for (const [mediaType, schema] of Object.entries(RECORD_SCHEMAS)) {
      expect(schema.$id).toBe(mediaType);
      expect(schema.required).toContain("version");
    }
  });

  it.each([
    [ACTIVITY_MEDIA_TYPE, ACTIVITY, activityAttachment(ACTIVITY)],
    [ASSERTION_MEDIA_TYPE, ASSERTION, assertionAttachment(ASSERTION)],
    [
      SCENARIO_OUTCOME_MEDIA_TYPE,
      { version: 1, status: "skipped", reason: "skip-tag" },
      scenarioOutcomeAttachment({ version: 1, status: "skipped", reason: "skip-tag" }),
    ],
    [
      FEATURE_FAILURE_MEDIA_TYPE,
      { version: 1, uri: "groups/api/login.feature", code: "AM2506", node: "api", message: "AM2506: no suite tree" },
      featureFailureAttachment({ version: 1, uri: "groups/api/login.feature", code: "AM2506", node: "api", message: "AM2506: no suite tree" }),
    ],
    [RUN_MEDIA_TYPE, { version: 1, environment: "ci" }, runAttachment({ version: 1, environment: "ci" })],
    [TRACE_MEDIA_TYPE, TRACE, traceAttachment(TRACE)],
    [TRACE_SUMMARY_MEDIA_TYPE, TRACE_SUMMARY, traceSummaryAttachment(TRACE_SUMMARY)],
  ])("accepts a valid %s record, as serialised for attach", (mediaType, record, attachment) => {
    const schema = RECORD_SCHEMAS[mediaType]!;
    expect(validateRecord(schema, record)).toEqual([]);
    expect(attachment.mediaType).toBe(mediaType);
    expect(validateRecord(schema, JSON.parse(attachment.body))).toEqual([]);
  });

  it("rejects a record missing a required field or with a wrong value", () => {
    const schema = RECORD_SCHEMAS[ACTIVITY_MEDIA_TYPE]!;
    expect(validateRecord(schema, { ...ACTIVITY, name: undefined, version: 2, kind: "mainframe" })).toEqual(
      expect.arrayContaining([
        expect.stringContaining("/version"),
        expect.stringContaining("/kind"),
        "(record): must have required property 'name' (name)",
      ])
    );
    expect(validateRecord(schema, { version: 1 })).toContain("(record): must have required property 'id' (id)");
  });

  it("rejects a trace record with an outcome it does not have, or a span without its id", () => {
    const schema = RECORD_SCHEMAS[TRACE_MEDIA_TYPE]!;
    expect(validateRecord(schema, { ...TRACE, status: "lost", spans: [{ ...TRACE.spans[0], spanId: undefined }] })).toEqual(
      expect.arrayContaining([expect.stringContaining("/status"), expect.stringContaining("spanId")])
    );
  });

  it("lets a reader ignore fields it does not know", () => {
    expect(validateRecord(RECORD_SCHEMAS[ASSERTION_MEDIA_TYPE]!, { ...ASSERTION, addedInVersion1_1: true })).toEqual([]);
  });

  it("recognises Autometa media types, including ones added later", () => {
    expect(isAutometaMediaType("application/vnd.autometa.labels+json")).toBe(true);
    expect(isAutometaMediaType("application/json")).toBe(false);
  });
});
