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
  runAttachment,
  scenarioOutcomeAttachment,
  type ActivityRecord,
  type AssertionRecord,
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

  it("lets a reader ignore fields it does not know", () => {
    expect(validateRecord(RECORD_SCHEMAS[ASSERTION_MEDIA_TYPE]!, { ...ASSERTION, addedInVersion1_1: true })).toEqual([]);
  });

  it("recognises Autometa media types, including ones added later", () => {
    expect(isAutometaMediaType("application/vnd.autometa.labels+json")).toBe(true);
    expect(isAutometaMediaType("application/json")).toBe(false);
  });
});
