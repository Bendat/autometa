import { describe, expect, it } from "vitest";

import type { JsonObject } from "../json";
import { buildModel } from "../model";
import { upgradeSchema30 } from "../load/upgrade";
import { checkAgainstSchema } from "../load/validate";

const base = (extra: JsonObject): JsonObject => ({ openapi: "3.0.3", info: { title: "t", version: "1" }, paths: {}, ...extra });

describe("checkAgainstSchema", () => {
  it("accepts a valid document, in both families", () => {
    expect(checkAgainstSchema(base({}), "3.0")).toEqual([]);
    expect(checkAgainstSchema({ openapi: "3.1.0", info: { title: "t", version: "1" }, paths: {} }, "3.1")).toEqual([]);
  });

  it("says what is unexpected, what has the wrong type, and which values are allowed", () => {
    const problems = checkAgainstSchema(
      base({
        info: { title: 3, version: "1", colour: "red" },
        paths: { "/a": { get: { responses: { "200": { description: "ok" } }, deprecated: "yes" } } },
        servers: [{ url: "https://x", variables: { v: { default: "1", enum: [] } } }],
      }),
      "3.0"
    );
    const messages = problems.map((problem) => problem.message);
    expect(messages).toContain('info has an unexpected property "colour"');
    expect(messages).toContain("info.title must be string");
    expect(messages).toContain('paths["/a"].get.deprecated must be boolean');
  });

  it("lists every allowed value once for an enum with several alternatives", () => {
    const problems = checkAgainstSchema(
      base({ paths: { "/a": { get: { parameters: [{ name: "q", in: "somewhere", schema: { type: "string" } }], responses: { "200": { description: "ok" } } } } } }),
      "3.0"
    );
    expect(problems.map((problem) => problem.message)).toEqual([
      'paths["/a"].get.parameters[0].in must be one of: path, query, header, cookie',
    ]);
  });

  it("keeps a missing required property when nothing deeper explains it", () => {
    const problems = checkAgainstSchema(
      base({ paths: { "/a": { get: { parameters: [{ in: "query", schema: { type: "string" } }], responses: { "200": { description: "ok" } } } } } }),
      "3.0"
    );
    expect(problems.map((problem) => problem.message)).toContain('paths["/a"].get.parameters[0] is missing the required property "name"');
  });

  it("reports the 3.1 rule that responses has at least one entry, without the conditional's detail", () => {
    const problems = checkAgainstSchema(
      { openapi: "3.1.0", info: { title: "t", version: "1" }, paths: { "/a": { get: { responses: {} } } } },
      "3.1"
    );
    expect(problems.map((problem) => problem.message)).toEqual(['paths["/a"].get.responses must NOT have fewer than 1 properties']);
  });

  it("reads a problem at the top of the document as the document", () => {
    const problems = checkAgainstSchema({ openapi: "3.0.3", info: { title: "t", version: "1" } }, "3.0");
    expect(problems.map((problem) => problem.message)).toEqual(['the document is missing the required property "paths"']);
  });
});

describe("upgradeSchema30 with a type list", () => {
  it("adds null to a type list that lacks it, and leaves one that has it", () => {
    expect(upgradeSchema30({ type: ["string", "integer"] as never, nullable: true })).toEqual({ type: ["string", "integer", "null"] });
    expect(upgradeSchema30({ type: ["string", "null"] as never, nullable: true })).toEqual({ type: ["string", "null"] });
  });
});

describe("buildModel on documents the loader would normally reject", () => {
  it("skips what it cannot read and keeps the rest", () => {
    const { model } = buildModel({
      openapi: "3.1.0",
      info: {},
      servers: [{ url: "https://x" }, "nope", { description: "no url" }],
      paths: {
        "/a": {
          parameters: [{ name: "ok", in: "query" }, { in: "query" }, { name: "bad", in: "nowhere" }, { $ref: "https://remote/x" }],
          get: {
            operationId: "a",
            tags: ["t", 3],
            parameters: [{ name: "c", in: "query", content: { "text/plain": { schema: { type: "string" } }, "application/json": "nope" } }],
            requestBody: { $ref: "#/components/requestBodies/Loop" },
            responses: { "x-extension": {}, "200": { $ref: "#/components/responses/Loop" }, "201": { description: "made" }, "202": 5 },
          },
        },
        "/missing": { $ref: "#/paths/~1nowhere" },
        "/not-an-object": 7,
      },
      components: {
        requestBodies: { Loop: { $ref: "#/components/requestBodies/Loop" } },
        responses: { Loop: { $ref: "#/components/responses/Loop" } },
        schemas: { Open: true, Closed: false, Bad: 3, Real: { type: "string" } },
      },
    });
    expect(model.info).toEqual({ title: "", version: "", description: undefined });
    expect(model.servers).toEqual([{ url: "https://x", description: undefined }]);
    const [operation] = model.operations;
    expect(model.operations).toHaveLength(1);
    expect(operation?.tags).toEqual(["t"]);
    expect(operation?.parameters.map((p) => p.name)).toEqual(["ok", "c"]);
    expect(operation?.parameters[1]?.schema?.pointer).toBe("#/paths/~1a/get/parameters/0/content/text~1plain/schema");
    expect(operation?.requestBody).toBeUndefined();
    expect(operation?.responses.map((r) => r.status)).toEqual(["201"]);
    expect(model.schemas.map((schema) => schema.name)).toEqual(["Open", "Closed", "Real"]);
  });

  it("reads a document with no paths or components", () => {
    const { model, diagnostics } = buildModel({ openapi: "3.1.0" });
    expect(model).toEqual({ info: { title: "", version: "", description: undefined }, servers: [], operations: [], schemas: [] });
    expect(diagnostics).toEqual([]);
  });
});
