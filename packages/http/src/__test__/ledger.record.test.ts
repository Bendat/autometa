import { describe, expect, it } from "vitest";

import { HTTP_EXCHANGE_MEDIA_TYPE as RESERVED, RECORD_SCHEMAS } from "@autometa/messages";
import { assertValidRecord, validateRecord } from "@autometa/messages/testing";

import {
  HTTP_EXCHANGE_MEDIA_TYPE,
  HTTP_EXCHANGE_SCHEMA,
  httpExchangeAttachment,
  type HttpExchangeRecord,
} from "../ledger/record";

/** A record with every field the first slice writes. */
const FULL: HttpExchangeRecord = {
  version: 1,
  method: "POST",
  template: "/v1/orders/{id}/items",
  match: "undocumented",
  status: 201,
  durationMs: 184.5,
  attempts: 2,
  params: { query: ["dryRun"], header: ["authorization", "content-type"] },
  step: { id: "step-1", keyword: "When", text: "I add an espresso to the order" },
};

describe("the HTTP exchange record schema", () => {
  it("uses the media type that @autometa/messages reserves, and @autometa/messages leaves the schema to this package", () => {
    expect(HTTP_EXCHANGE_MEDIA_TYPE).toBe(RESERVED);
    expect(HTTP_EXCHANGE_SCHEMA.$id).toBe(HTTP_EXCHANGE_MEDIA_TYPE);
    expect(RECORD_SCHEMAS[HTTP_EXCHANGE_MEDIA_TYPE]).toBeUndefined();
  });

  it("accepts a record with every field", () => {
    expect(validateRecord(HTTP_EXCHANGE_SCHEMA, FULL)).toEqual([]);
  });

  it("accepts the smallest record: no template, no response, no step", () => {
    const minimal: HttpExchangeRecord = {
      version: 1,
      method: "GET",
      durationMs: 3,
      attempts: 1,
      params: { query: [], header: [] },
    };
    expect(validateRecord(HTTP_EXCHANGE_SCHEMA, minimal)).toEqual([]);
  });

  it("accepts a call that ended without a response", () => {
    const failed: HttpExchangeRecord = {
      version: 1,
      method: "GET",
      durationMs: 5003,
      attempts: 3,
      params: { query: [], header: ["accept"] },
      error: { type: "HTTPTransportError" },
    };
    expect(validateRecord(HTTP_EXCHANGE_SCHEMA, failed)).toEqual([]);
  });

  it("lets a reader ignore fields that later versions add (design 7.1: spec, operationId, conformance, ...)", () => {
    const later = {
      ...FULL,
      spec: "admin-api",
      specHash: "sha256:3f9c",
      operationId: "createOrderItem",
      match: "tagged",
      enumValues: { "query.dryRun": ["true"] },
      conformance: { "response-schema": "pass" },
      verified: true,
      slot: "Create Order Item",
      node: "admin-api/orders",
      tags: ["@smoke"],
    };
    expect(validateRecord(HTTP_EXCHANGE_SCHEMA, later)).toEqual([]);
  });

  it.each([
    ["a wrong version", { ...FULL, version: 2 }, "/version"],
    ["a missing method", { ...FULL, method: undefined }, "method"],
    ["a missing attempts count", { ...FULL, attempts: undefined }, "attempts"],
    ["zero attempts", { ...FULL, attempts: 0 }, "/attempts"],
    ["a fractional status", { ...FULL, status: 200.5 }, "/status"],
    ["a status out of range", { ...FULL, status: 99 }, "/status"],
    ["a negative duration", { ...FULL, durationMs: -1 }, "/durationMs"],
    ["an unknown match", { ...FULL, match: "guessed" }, "/match"],
    ["query names that are not strings", { ...FULL, params: { query: [1], header: [] } }, "/params/query/0"],
    ["a header map instead of header names", { ...FULL, params: { query: [], header: { a: "b" } } }, "/params/header"],
    ["a step without its text", { ...FULL, step: { id: "s", keyword: "Given" } }, "text"],
    ["an error without its type", { ...FULL, error: {} }, "type"],
  ])("rejects %s", (_name, record, where) => {
    const problems = validateRecord(HTTP_EXCHANGE_SCHEMA, record);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toContain(where);
  });

  it("serialises a record into the body and media type that attach takes, and it round-trips", () => {
    const attachment = httpExchangeAttachment(FULL);

    expect(attachment.mediaType).toBe(HTTP_EXCHANGE_MEDIA_TYPE);
    expect(JSON.parse(attachment.body)).toEqual(FULL);
    assertValidRecord(HTTP_EXCHANGE_SCHEMA, JSON.parse(attachment.body));
  });
});
