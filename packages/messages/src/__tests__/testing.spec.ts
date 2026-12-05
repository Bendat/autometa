import { describe, expect, it } from "vitest";

import { ASSERTION_MEDIA_TYPE, ASSERTION_SCHEMA, activityAttachment, assertionAttachment } from "../index.js";
import { assertValidRecord, recordsOf, validateRecord } from "../testing/index.js";

const SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "application/vnd.autometa.example+json",
  title: "Example record, version 1",
  type: "object",
  required: ["v", "name"],
  properties: {
    v: { const: 1 },
    name: { type: "string" },
    tags: { type: "array", items: { type: "string" } },
    nested: { type: "object", properties: { count: { type: "integer", minimum: 0 } } },
  },
};

describe("validateRecord", () => {
  it("accepts a valid record and ignores fields the schema does not know", () => {
    expect(validateRecord(SCHEMA, { v: 1, name: "a", tags: ["x"], addedLater: true })).toEqual([]);
  });

  it("lists every problem, each with where it is", () => {
    const problems = validateRecord(SCHEMA, { v: 2, tags: ["x", 3], nested: { count: -1 } });

    expect(problems).toEqual(
      expect.arrayContaining([
        "/v: must be equal to constant",
        "(record): must have required property 'name' (name)",
        "/tags/1: must be string",
        "/nested/count: must be >= 0",
      ])
    );
  });

  it("checks arrays, which the schemas now use", () => {
    expect(validateRecord(SCHEMA, { v: 1, name: "a", tags: "x" })).toEqual(["/tags: must be array"]);
  });

  it("fails loudly on a schema that is itself wrong, instead of passing everything", () => {
    expect(() => validateRecord({ type: "object", propertees: {} }, {})).toThrow(/propertees/);
  });

  it("reuses the compiled schema between calls", () => {
    expect(validateRecord(SCHEMA, { v: 1, name: "a" })).toEqual([]);
    expect(validateRecord(SCHEMA, { v: 1, name: "b" })).toEqual([]);
  });
});

describe("assertValidRecord", () => {
  it("returns for a valid record", () => {
    expect(() => assertValidRecord(SCHEMA, { v: 1, name: "a" })).not.toThrow();
  });

  it("throws with the schema's title, the problems and the record", () => {
    expect(() => assertValidRecord(SCHEMA, { v: 1 })).toThrow(
      /Example record, version 1 does not match its schema:\n {2}\(record\): must have required property 'name'[^]*Record: \{"v":1\}/u
    );
  });

  it("names the record when the schema has no title", () => {
    expect(() => assertValidRecord({ type: "string" }, 3)).toThrow(/^The record does not match its schema/u);
  });
});

describe("recordsOf", () => {
  const assertion = assertionAttachment({ version: 1, matcher: "toBe", mode: "hard", passed: true });
  const activity = activityAttachment({
    version: 1,
    id: "a",
    kind: "http",
    name: "GET /",
    startedAt: 1,
    durationMs: 2,
    status: "passed",
  });

  it("returns the parsed records of one media type, in stream order, with where they were attached", () => {
    const envelopes = [
      { meta: {} },
      { attachment: { ...assertion, testStepId: "s1", testCaseStartedId: "c1" } },
      { attachment: { ...activity, testStepId: "s1", testCaseStartedId: "c1" } },
      { attachment: { ...assertion, testStepId: "s2", testCaseStartedId: "c1" } },
      { attachment: { mediaType: "text/plain", body: "not json" } },
    ];

    const found = recordsOf<{ matcher: string }>(envelopes, ASSERTION_MEDIA_TYPE);

    expect(found.map((entry) => [entry.testStepId, entry.testCaseStartedId])).toEqual([
      ["s1", "c1"],
      ["s2", "c1"],
    ]);
    expect(found[0]?.record.matcher).toBe("toBe");
    for (const { record } of found) {
      assertValidRecord(ASSERTION_SCHEMA, record);
    }
  });

  it("reads a base64 body", () => {
    const body = Buffer.from(assertion.body).toString("base64");

    const found = recordsOf([{ attachment: { mediaType: ASSERTION_MEDIA_TYPE, body, contentEncoding: "BASE64" } }], ASSERTION_MEDIA_TYPE);

    expect(found[0]?.record).toMatchObject({ matcher: "toBe" });
  });

  it("throws when a record of the type is not JSON", () => {
    expect(() => recordsOf([{ attachment: { mediaType: ASSERTION_MEDIA_TYPE, body: "{" } }], ASSERTION_MEDIA_TYPE)).toThrow();
  });
});
