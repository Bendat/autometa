import { describe, expect, it } from "vitest";

import type { JsonObject } from "../json";
import { rewrite, walkDocument, type Context } from "../load/walk";

/** Rewrites a document, recording where each `$ref` was seen and in what position. */
const seen = (document: JsonObject): Array<[string, Context]> => {
  const refs: Array<[string, Context]> = [];
  rewrite(document, "document", [], {
    ref: (ref, context) => {
      refs.push([ref, context]);
      return undefined;
    },
  });
  return refs;
};

const ref = (name: string): JsonObject => ({ $ref: `#/${name}` });

describe("walking an OpenAPI document by what each object is", () => {
  it("finds references in every position that can hold one", async () => {
    const document: JsonObject = {
      openapi: "3.1.0",
      info: { description: ref("not-here") },
      security: [{ key: [] }],
      webhooks: { hook: ref("pathItem") },
      paths: {
        "/a": {
          $ref: "#/pathItem-top",
          parameters: [ref("pathParam")],
          servers: [ref("server")],
          get: {
            parameters: [ref("opParam")],
            requestBody: ref("body"),
            responses: { "200": ref("response") },
            callbacks: { cb: { "{$request.body#/url}": ref("callbackItem") } },
            externalDocs: ref("not-here-either"),
          },
        },
      },
      components: {
        schemas: { A: ref("schemaA") },
        responses: { R: ref("responseR") },
        parameters: { P: ref("parameterP") },
        examples: { E: ref("exampleE") },
        requestBodies: { B: ref("bodyB") },
        headers: { H: ref("headerH") },
        securitySchemes: { S: ref("securityS") },
        links: { L: ref("linkL") },
        callbacks: { C: ref("callbackC") },
        pathItems: { I: ref("itemI") },
        unknownSection: ref("not-here-either"),
      },
    };
    expect(seen(document)).toEqual([
      ["#/pathItem", "pathItem"],
      ["#/pathItem-top", "pathItem"],
      ["#/pathParam", "parameter"],
      ["#/opParam", "parameter"],
      ["#/body", "requestBody"],
      ["#/response", "response"],
      ["#/callbackItem", "pathItem"],
      ["#/schemaA", "schema"],
      ["#/responseR", "response"],
      ["#/parameterP", "parameter"],
      ["#/exampleE", "example"],
      ["#/bodyB", "requestBody"],
      ["#/headerH", "header"],
      ["#/securityS", "securityScheme"],
      ["#/linkL", "link"],
      ["#/callbackC", "callback"],
      ["#/itemI", "pathItem"],
    ]);
  });

  it("finds references inside parameters, headers, media types and responses", async () => {
    const document: JsonObject = {
      paths: {
        "/a": {
          get: {
            parameters: [
              { name: "q", in: "query", schema: ref("s1"), examples: { one: ref("e1") } },
              { name: "c", in: "query", content: { "text/plain": { schema: ref("s2") } } },
            ],
            responses: {
              "200": {
                headers: { "x-h": { schema: ref("s3"), examples: { h: ref("e2") } } },
                links: { next: ref("l1") },
                content: {
                  "application/json": {
                    schema: ref("s4"),
                    examples: { m: ref("e3") },
                    encoding: { part: { headers: { "x-part": ref("h1") } }, plain: { contentType: "text/plain" } },
                  },
                },
              },
            },
          },
        },
      },
    };
    expect(seen(document).map(([name, context]) => `${name}:${context}`)).toEqual([
      "#/s1:schema",
      "#/e1:example",
      "#/s2:schema",
      "#/s3:schema",
      "#/e2:example",
      "#/l1:link",
      "#/s4:schema",
      "#/e3:example",
      "#/h1:header",
    ]);
  });

  it("finds references in every place a schema holds a sub-schema", async () => {
    const schema: JsonObject = {
      properties: { a: ref("p") },
      patternProperties: { "^x": ref("pp") },
      $defs: { d: ref("def") },
      definitions: { d: ref("old") },
      dependentSchemas: { a: ref("dep") },
      additionalProperties: ref("ap"),
      items: ref("items"),
      not: ref("not"),
      if: ref("if"),
      then: ref("then"),
      else: ref("else"),
      contains: ref("contains"),
      propertyNames: ref("names"),
      unevaluatedItems: ref("ui"),
      unevaluatedProperties: ref("up"),
      contentSchema: ref("cs"),
      allOf: [ref("all")],
      anyOf: [ref("any")],
      oneOf: [ref("one")],
      prefixItems: [ref("prefix")],
      enum: [ref("data")],
      default: ref("data"),
      example: ref("data"),
      examples: [ref("data")],
      const: ref("data"),
      "x-extension": ref("data"),
    };
    const names = seen({ components: { schemas: { S: schema } } }).map(([name]) => name.slice(2));
    expect(names).toEqual([
      "p", "pp", "def", "old", "dep", "ap", "items", "not", "if", "then", "else", "contains", "names", "ui", "up", "cs",
      "all", "any", "one", "prefix",
    ]);
  });

  it("leaves a value that is not an object, and a malformed list or map, alone", async () => {
    const document: JsonObject = {
      paths: "nope",
      components: { schemas: ["not a map"], responses: { R: "not an object" } },
      webhooks: ["x"],
    };
    expect(rewrite(document, "document", [], { ref: () => ({ ref: "#/never" }) })).toEqual(document);
    expect(rewrite("text", "schema", [], {})).toBe("text");
    expect(rewrite({ a: 1 }, "data", [], { ref: () => ({ ref: "#/never" }) })).toEqual({ a: 1 });
  });

  it("rewrites a reference, keeps its siblings, and lets the schema hook see each schema last", async () => {
    const visited: string[] = [];
    const out = rewrite(
      { components: { schemas: { A: { $ref: "#/x", description: "d", properties: { b: ref("y") } } } } },
      "document",
      [],
      {
        ref: (r) => ({ ref: `${r}-new` }),
        schema: (s, path) => {
          visited.push(path.join("/"));
          return { ...s, seen: true };
        },
      }
    );
    expect(out).toEqual({
      components: {
        schemas: {
          A: {
            $ref: "#/x-new",
            description: "d",
            properties: { b: { $ref: "#/y-new", seen: true } },
            seen: true,
          },
        },
      },
    });
    expect(visited).toEqual(["components/schemas/A/properties/b", "components/schemas/A"]);
  });
});

describe("the kind the walker assigns to each object", () => {
  /** A spec with one of every kind of object, and data in every place that looks like structure. */
  const spec = (version: string): JsonObject => ({
    openapi: version,
    info: { title: "t", version: "1" },
    paths: {
      "/a": {
        parameters: [{ name: "p", in: "query", schema: { type: "string" } }],
        get: {
          operationId: "a",
          parameters: [{ name: "q", in: "query", content: { "text/plain": { schema: { type: "string" } } } }],
          requestBody: { content: { "application/json": { schema: { type: "object" }, encoding: { f: { headers: { h: { schema: { type: "string" } } } } } } } },
          responses: {
            "200": {
              description: "ok",
              headers: { schema: { schema: { type: "string" } } },
              links: { items: { operationId: "a", requestBody: { $ref: "#literal" }, parameters: { id: { $ref: "#also" } } } },
              content: { "application/json": { schema: { type: "object", properties: { callbacks: { type: "object", properties: { x: { type: "string" } } } } }, examples: { one: { value: { $ref: "#data" } } } } },
            },
          },
          callbacks: { schema: { "{$request.body#/url}": { post: { responses: { "200": { description: "ok" } } } } } },
        },
        "x-note": { get: { operationId: "data" } },
      },
    },
    webhooks: { hook: { post: { responses: { "200": { description: "ok" } } } } },
    components: {
      schemas: {
        S: { type: "object", $defs: { headers: { type: "array", items: { type: "string" } } }, example: { items: { $ref: "#x" } }, enum: [{ items: {} }] },
      },
      parameters: { P: { name: "p", in: "query", schema: { type: "string" } } },
      responses: { R: { description: "ok", headers: { h: { schema: { type: "string" } } } } },
      requestBodies: { B: { content: { "application/json": { schema: { type: "string" } } } } },
      headers: { H: { schema: { type: "string" } } },
      examples: { E: { value: 1 } },
      links: { L: { operationId: "a", requestBody: { $ref: "#literal" } } },
      callbacks: { C: { "{$url}": { post: { responses: { "200": { description: "ok" } } } } } },
      securitySchemes: { K: { type: "apiKey", name: "k", in: "header" } },
      pathItems: { PI: { get: { responses: { "200": { description: "ok" } } } } },
    },
  });

  /** Pointer and the kind the walker must assign. A missing row below is a gap in the grammar. */
  const ROWS: ReadonlyArray<[string, Context]> = [
    ["", "document"],
    ["paths", "paths"],
    ["paths//a", "pathItem"],
    ["paths//a/parameters/0", "parameter"],
    ["paths//a/parameters/0/schema", "schema"],
    ["paths//a/get", "operation"],
    ["paths//a/get/parameters/0", "parameter"],
    ["paths//a/get/parameters/0/content/text/plain", "mediaType"],
    ["paths//a/get/requestBody", "requestBody"],
    ["paths//a/get/requestBody/content/application/json", "mediaType"],
    ["paths//a/get/requestBody/content/application/json/encoding/f", "encoding"],
    ["paths//a/get/requestBody/content/application/json/encoding/f/headers/h", "header"],
    ["paths//a/get/requestBody/content/application/json/encoding/f/headers/h/schema", "schema"],
    ["paths//a/get/responses/200", "response"],
    ["paths//a/get/responses/200/headers/schema", "header"],
    ["paths//a/get/responses/200/headers/schema/schema", "schema"],
    ["paths//a/get/responses/200/links/items", "link"],
    ["paths//a/get/responses/200/content/application/json/schema", "schema"],
    ["paths//a/get/responses/200/content/application/json/schema/properties/callbacks", "schema"],
    ["paths//a/get/responses/200/content/application/json/schema/properties/callbacks/properties/x", "schema"],
    ["paths//a/get/responses/200/content/application/json/examples/one", "example"],
    ["paths//a/get/callbacks/schema", "callback"],
    ["paths//a/get/callbacks/schema/{$request.body#/url}", "pathItem"],
    ["paths//a/get/callbacks/schema/{$request.body#/url}/post", "operation"],
    ["webhooks/hook", "pathItem"],
    ["components", "components"],
    ["components/schemas/S", "schema"],
    ["components/schemas/S/$defs/headers", "schema"],
    ["components/schemas/S/$defs/headers/items", "schema"],
    ["components/parameters/P", "parameter"],
    ["components/responses/R", "response"],
    ["components/responses/R/headers/h", "header"],
    ["components/requestBodies/B", "requestBody"],
    ["components/headers/H", "header"],
    ["components/examples/E", "example"],
    ["components/links/L", "link"],
    ["components/callbacks/C", "callback"],
    ["components/callbacks/C/{$url}", "pathItem"],
    ["components/securitySchemes/K", "securityScheme"],
    ["components/pathItems/PI", "pathItem"],
  ];

  /** Places that look like structure and are data: nothing there is visited. */
  const DATA: readonly string[] = [
    "paths//a/x-note",
    "paths//a/get/responses/200/links/items/requestBody",
    "paths//a/get/responses/200/links/items/parameters",
    "paths//a/get/responses/200/content/application/json/examples/one/value",
    "components/links/L/requestBody",
    "components/schemas/S/example",
    "components/schemas/S/example/items",
    "components/schemas/S/enum/0",
  ];

  for (const version of ["3.0.3", "3.1.0"]) {
    it(`assigns every object of an OpenAPI ${version} document its kind, and leaves data alone`, () => {
      const seen = new Map<string, Context>();
      walkDocument(spec(version), "document", [], (_node, context, path) => seen.set(path.join("/"), context));
      expect(Object.fromEntries(ROWS.map(([pointer]) => [pointer, seen.get(pointer)]))).toEqual(Object.fromEntries(ROWS));
      expect(DATA.filter((pointer) => seen.has(pointer))).toEqual([]);
    });
  }
});
