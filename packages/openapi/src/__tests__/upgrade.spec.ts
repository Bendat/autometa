import { describe, expect, it } from "vitest";

import type { JsonObject } from "../json";
import { upgradeDocument, upgradeSchema30 } from "../load/upgrade";

describe("upgradeSchema30: OpenAPI 3.0 schema to JSON Schema 2020-12", () => {
  const cases: ReadonlyArray<readonly [string, JsonObject, JsonObject]> = [
    ["nullable string", { type: "string", nullable: true }, { type: ["string", "null"] }],
    ["nullable: false is dropped", { type: "string", nullable: false }, { type: "string" }],
    [
      "nullable enum gains null",
      { type: "string", nullable: true, enum: ["small", "large"] },
      { type: ["string", "null"], enum: ["small", "large", null] },
    ],
    [
      "nullable enum that already lists null is left alone",
      { type: "string", nullable: true, enum: ["small", null] },
      { type: ["string", "null"], enum: ["small", null] },
    ],
    [
      "nullable $ref becomes anyOf with null",
      { $ref: "#/components/schemas/Money", nullable: true },
      { anyOf: [{ $ref: "#/components/schemas/Money" }, { type: "null" }] },
    ],
    [
      "nullable allOf becomes anyOf with null",
      { allOf: [{ $ref: "#/components/schemas/Money" }], nullable: true },
      { anyOf: [{ allOf: [{ $ref: "#/components/schemas/Money" }] }, { type: "null" }] },
    ],
    ["nullable with nothing else is any value", { nullable: true }, {}],
    [
      "exclusiveMinimum: true moves the bound",
      { type: "integer", minimum: 0, exclusiveMinimum: true },
      { type: "integer", exclusiveMinimum: 0 },
    ],
    [
      "exclusiveMaximum: false is dropped",
      { type: "integer", maximum: 9, exclusiveMaximum: false },
      { type: "integer", maximum: 9 },
    ],
    ["example becomes examples", { type: "string", example: "latte" }, { type: "string", examples: ["latte"] }],
    [
      "examples already present win over example",
      { type: "string", example: "latte", examples: ["mocha"] },
      { type: "string", examples: ["mocha"] },
    ],
  ];

  it.each(cases)("%s", async (_name, input, expected) => {
    const copy = JSON.parse(JSON.stringify(input)) as JsonObject;
    expect(upgradeSchema30(input)).toEqual(expected);
    expect(input).toEqual(copy);
  });
});

describe("upgradeDocument", () => {
  const document30: JsonObject = {
    openapi: "3.0.3",
    info: { title: "t", version: "1" },
    paths: {
      "/a": {
        post: {
          parameters: [{ name: "q", in: "query", schema: { type: "string", nullable: true } }],
          requestBody: { content: { "application/json": { schema: { type: "integer", example: 3 }, example: 7 } } },
          responses: { "200": { description: "ok" } },
        },
      },
    },
    components: { schemas: { Name: { type: "string", nullable: true, minLength: 1 } } },
  };

  it("sets the version and upgrades every schema position, in components and in operations", async () => {
    const upgraded = upgradeDocument(document30, "3.0");
    expect(upgraded.openapi).toBe("3.1.0");
    expect((upgraded.components as JsonObject).schemas).toEqual({ Name: { type: ["string", "null"], minLength: 1 } });
    const operation = ((upgraded.paths as JsonObject)["/a"] as JsonObject).post as JsonObject;
    expect(operation.parameters).toEqual([{ name: "q", in: "query", schema: { type: ["string", "null"] } }]);
    expect(operation.requestBody).toEqual({
      content: { "application/json": { schema: { type: "integer", examples: [3] }, example: 7 } },
    });
  });

  it("does not touch the input", async () => {
    const before = JSON.stringify(document30);
    upgradeDocument(document30, "3.0");
    expect(JSON.stringify(document30)).toBe(before);
  });

  it("copies a 3.1 document unchanged", async () => {
    const document31: JsonObject = { ...document30, openapi: "3.1.0" };
    const copy = upgradeDocument(document31, "3.1");
    expect(copy).toEqual(document31);
    expect(copy).not.toBe(document31);
  });

  it("does not read a $ref key inside an example as a reference, or an example's content as a schema", async () => {
    const upgraded = upgradeDocument(
      {
        openapi: "3.0.3",
        paths: {},
        components: {
          schemas: {
            Odd: { type: "object", example: { nullable: true, $ref: "#/nowhere" }, default: { example: 1 } },
          },
        },
      },
      "3.0"
    );
    expect(((upgraded.components as JsonObject).schemas as JsonObject).Odd).toEqual({
      type: "object",
      examples: [{ nullable: true, $ref: "#/nowhere" }],
      default: { example: 1 },
    });
  });
});
