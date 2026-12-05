import { describe, expect, it } from "vitest";

import type { JsonObject, JsonValue } from "../json";
import { rewrite, type Context } from "../load/walk";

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
  it("finds references in every position that can hold one", () => {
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

  it("finds references inside parameters, headers, media types and responses", () => {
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

  it("finds references in every place a schema holds a sub-schema", () => {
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

  it("leaves a value that is not an object, and a malformed list or map, alone", () => {
    const document: JsonObject = {
      paths: "nope",
      components: { schemas: ["not a map"], responses: { R: "not an object" } },
      webhooks: ["x"],
    };
    expect(rewrite(document, "document", [], { ref: () => ({ ref: "#/never" }) })).toEqual(document);
    expect(rewrite("text", "schema", [], {})).toBe("text");
    expect(rewrite({ a: 1 }, "data", [], { ref: () => ({ ref: "#/never" }) })).toEqual({ a: 1 });
  });

  it("rewrites a reference, keeps its siblings, and lets the schema hook see each schema last", () => {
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

  it("inlines a value in place of a reference, keeping the siblings of the reference", () => {
    const out = rewrite(
      { paths: { "/a": { $ref: "#/x", summary: "mine", parameters: [ref("p")] } } },
      "document",
      [],
      { ref: (r) => (r === "#/x" ? { inline: { get: { operationId: "a" }, summary: "theirs" } } : undefined) }
    );
    expect(out).toEqual({
      paths: { "/a": { get: { operationId: "a" }, summary: "mine", parameters: [{ $ref: "#/p" }] } },
    });
  });

  it("returns an inlined value that is not an object as it is", () => {
    const inlined: JsonValue = "text";
    const out = rewrite({ paths: { "/a": { $ref: "#/x" } } }, "document", [], { ref: () => ({ inline: inlined }) });
    expect(out).toEqual({ paths: { "/a": "text" } });
  });
});
