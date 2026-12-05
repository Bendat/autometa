import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { AM4405, AM4406, AM4407, AM4408, SpecError, loadSpec, schemaFor, standaloneSchema } from "../index";
import { cloneJson, canonicalJson, type JsonObject } from "../json";
import { bundle } from "../load/bundle";
import { checkAgainstSchema } from "../load/validate";
import { parsePointer, toRef } from "../pointer";
import { getAt } from "../pointer";

import { MINIMAL, useTempFiles } from "./helpers";

const write = useTempFiles();

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const load = async (text: string, extra: Record<string, string> = {}) => {
  const dir = write({ "api.yaml": text, ...extra });
  return loadSpec(join(dir, "api.yaml"), { cwd: dir });
};

const OK = "'200': {description: ok}";

describe("bundling", () => {
  it("does not let an alias that adds constraints stand for the file (4807812488)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}
components:
  schemas:
    Positive: {$ref: './number.json', minimum: 1}
    AnyNumber: {$ref: './number.json'}
`,
      "number.json": '{"type": "number"}',
    });
    const schemas = ((await bundle(join(dir, "api.yaml"))).document.components as Loose).schemas;
    // The plain reference is the file's schema; only `Positive` carries `minimum`, on top of a reference to it.
    expect(schemas.AnyNumber).toEqual({ type: "number" });
    expect(schemas.Positive).toEqual({ $ref: "#/components/schemas/AnyNumber", minimum: 1 });
    expect(schemas.number).toBeUndefined();
  });

  it("leaves x-* entries of paths and callbacks alone, so a $ref in them is data (4807812504)", async () => {
    const spec = await load(`${MINIMAL}paths:
  x-metadata: {$ref: 'https://example.com/data'}
  x-local: {$ref: './missing.yaml'}
  /a:
    get:
      operationId: getA
      responses: {${OK}}
      callbacks:
        onEvent:
          x-note: {$ref: 'https://example.com/other'}
          '{$request.body#/url}':
            post:
              responses: {'200': {description: ok}}
`);
    expect(spec.diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
    expect(spec.operations.map((operation) => operation.id)).toEqual(["getA"]);
  });

  it("keeps a property named __proto__ (4807989587)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}
components:
  schemas:
    A:
      type: object
      properties: {}
`,
    });
    const parsed = JSON.parse('{"type":"object","properties":{"__proto__":{"type":"string"}}}') as JsonObject;
    expect(Object.keys((cloneJson(parsed) as Loose).properties)).toEqual(["__proto__"]);
    expect(canonicalJson(parsed)).toBe('{"properties":{"__proto__":{"type":"string"}},"type":"object"}');
    expect((await bundle(join(dir, "api.yaml"))).diagnostics).toEqual([]);
    const external = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    A: {$ref: './a.json'}\n`.replace(/\\n/g, "\n"),
      "a.json": '{"type":"object","properties":{"__proto__":{"type":"string"}}}',
    });
    const a = (((await bundle(join(external, "api.yaml"))).document.components as Loose).schemas as Loose).A;
    expect(Object.keys(a.properties)).toEqual(["__proto__"]);
  });

  it("rewrites discriminator mappings together with the oneOf references (4808226358)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}
components:
  schemas:
    Pet:
      oneOf: [{$ref: './types.json#/Cat'}]
      discriminator:
        propertyName: kind
        mapping: {cat: './types.json#/Cat', dog: Dog}
    Dog: {type: object}
`,
      "types.json": '{"Cat": {"type": "object", "properties": {"kind": {"type": "string"}}}}',
    });
    const result = await bundle(join(dir, "api.yaml"));
    const pet = ((result.document.components as Loose).schemas as Loose).Pet;
    expect(pet.oneOf[0].$ref).toBe("#/components/schemas/Cat");
    expect(pet.discriminator.mapping).toEqual({ cat: "#/components/schemas/Cat", dog: "Dog" });
    expect(result.diagnostics).toEqual([]);
  });

  it("resolves $anchor references instead of reading them as pointers (4808226365)", async () => {
    const spec = await load(`openapi: 3.1.0
info: {title: t, version: '1'}
paths: {}
components:
  schemas:
    Thing: {$anchor: thing, type: string}
    Other: {$ref: '#thing'}
`);
    expect(spec.diagnostics).toEqual([]);
    // An anchor in another file is not followed: the reference is reported, with the way out.
    const dir = write({
      "api.yaml": `openapi: 3.1.0\ninfo: {title: t, version: '1'}\npaths: {}\ncomponents:\n  schemas:\n    Other: {$ref: './defs.json#thing'}\n`.replace(/\\n/g, "\n"),
      "defs.json": '{"inner": {"$anchor": "thing", "type": "string"}}',
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics.map((entry) => entry.code)).toEqual([AM4405]);
    expect(result.diagnostics[0]?.message).toContain("point at the schema with a JSON pointer");
    const missing = await bundle(join(write({ "api.yaml": `openapi: 3.1.0\ninfo: {title: t, version: '1'}\npaths: {}\ncomponents:\n  schemas:\n    Other: {$ref: '#nope'}\n`.replace(/\\n/g, "\n") }), "api.yaml"));
    expect(missing.diagnostics.map((entry) => entry.code)).toEqual([AM4405]);
  });

  it("finds an $anchor only where a schema can declare one (4810326363)", async () => {
    const spec = await bundle(join(write({ "api.yaml": `openapi: 3.1.0
info: {title: t, version: '1'}
paths: {}
components:
  schemas:
    Sample:
      type: object
      example: {$anchor: thing, type: string}
      default: {$anchor: thing}
      x-note: {$anchor: thing}
    Other: {$ref: '#thing'}
` }), "api.yaml"));
    // The only `thing` is inside data, so nothing declares it.
    expect(spec.diagnostics.map((entry) => entry.code)).toEqual([AM4405]);
    const real = await bundle(join(write({ "api.yaml": `openapi: 3.1.0
info: {title: t, version: '1'}
paths: {}
components:
  schemas:
    Sample:
      type: object
      properties:
        $anchor: {type: string}
        inner: {$anchor: thing, type: integer}
    Other: {$ref: '#thing'}
` }), "api.yaml"));
    expect(real.diagnostics).toEqual([]);
    expect(((real.document.components as Loose).schemas as Loose).Other.$ref).toBe("#/components/schemas/Sample/properties/inner");
  });

  it("still reports a remote reference as AM4406 outside extensions", async () => {
    const dir = write({ "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    A: {$ref: 'https://example.com/a.json'}\n`.replace(/\\n/g, "\n") });
    expect((await bundle(join(dir, "api.yaml"))).diagnostics.map((entry) => entry.code)).toEqual([AM4406]);
  });
});

describe("pointers", () => {
  it("round-trips a literal percent sign (4807989584)", async () => {
    const segments = ["paths", "/a%20b", "get"];
    expect(toRef(segments)).toBe("#/paths/~1a%2520b/get");
    expect(parsePointer(toRef(segments))).toEqual(segments);
    const spec = await load(`${MINIMAL}paths:
  /a%20b:
    get:
      operationId: getA
      responses:
        '200':
          description: ok
          content:
            application/json:
              schema: {type: string}
`);
    const operation = spec.operations[0] as Loose;
    expect(getAt(spec.document, parsePointer(operation.pointer))).toBeDefined();
    expect(getAt(spec.document, parsePointer(operation.responses[0].content[0].schema.pointer))).toEqual({ type: "string" });
  });
});

describe("the model", () => {
  it("points a referenced path item's children at where it really lives (4807812494)", async () => {
    const spec = await load(`openapi: 3.1.0
info: {title: t, version: '1'}
paths:
  /a:
    get:
      responses:
        '200':
          description: ok
          content:
            application/json:
              schema: {type: string}
  /b:
    $ref: '#/paths/~1a'
`);
    const b = spec.operations.find((operation) => operation.path === "/b") as Loose;
    expect(b.pointer).toBe("#/paths/~1a/get");
    const schema = b.responses[0].content[0].schema.pointer as string;
    expect(getAt(spec.document, parsePointer(schema))).toEqual({ type: "string" });
  });

  it("reserves declared ids before deriving one, whatever the path order (4807812501)", async () => {
    const text = (first: string, second: string) => `${MINIMAL}paths:
  ${first}
  ${second}
`;
    const unnamed = "/a:\n    get:\n      responses: {" + OK + "}";
    const named = "/b:\n    get:\n      operationId: getA\n      responses: {" + OK + "}";
    for (const order of [[unnamed, named], [named, unnamed]] as const) {
      const spec = await load(text(order[0].replace(/\\n/g, "\n"), order[1].replace(/\\n/g, "\n")));
      expect(spec.diagnostics.map((entry) => entry.code)).toEqual([AM4408]);
      expect(spec.operations.map((operation) => operation.id).sort()).toEqual(["getA", "getA2"]);
    }
    await expect(load(text(named.replace(/\\n/g, "\n"), named.replace("/b", "/c").replace(/\\n/g, "\n")))).rejects.toThrow(SpecError);
    expect(AM4407).toBe("AM4407");
  });

  it("keeps the description a Reference Object gives, without changing the shared target (4808226361)", async () => {
    const spec = await load(`openapi: 3.1.0
info: {title: t, version: '1'}
paths:
  /a:
    get:
      operationId: getA
      parameters:
        - {$ref: '#/components/parameters/Limit', description: Local limit}
      requestBody: {$ref: '#/components/requestBodies/Body', description: Local body}
      responses:
        '200': {$ref: '#/components/responses/Shared', description: Local description}
        '404': {$ref: '#/components/responses/Shared'}
components:
  parameters:
    Limit: {name: limit, in: query, description: Shared limit, schema: {type: integer}}
  requestBodies:
    Body: {description: Shared body, content: {application/json: {schema: {type: string}}}}
  responses:
    Shared: {description: Shared description}
`);
    const operation = spec.operations[0] as Loose;
    expect(operation.responses.map((response: Loose) => response.description)).toEqual(["Local description", "Shared description"]);
    expect(operation.parameters[0].description).toBe("Local limit");
    expect(operation.requestBody.description).toBe("Local body");
    expect((spec.document.components as Loose).responses.Shared.description).toBe("Shared description");
  });
});

describe("validating against the OpenAPI schema", () => {
  const base = (parameter: JsonObject): JsonObject => ({
    openapi: "3.0.3",
    info: { title: "t", version: "1" },
    paths: { "/a": { get: { parameters: [parameter], responses: { "200": { description: "ok" } } } } },
  });

  it("does not turn a failed rule into a pass when only branch errors remain (4807928034)", async () => {
    const problems = checkAgainstSchema(
      base({ name: "q", in: "query", schema: { type: "string" }, example: "a", examples: { x: { value: "b" } } }),
      "3.0"
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(problems[0]?.message).toMatch(/paths\["\/a"\]\.get\.parameters\[0\]/);
  });
});

describe("standaloneSchema", () => {
  it("percent-encodes a relocated reference to a name that holds a percent sign (4810326366)", () => {
    const document = {
      openapi: "3.1.0",
      info: { title: "t", version: "1" },
      paths: {},
      components: { schemas: { "a%20b": { type: "string" }, Holder: { type: "object", properties: { x: { $ref: "#/components/schemas/a%2520b" } } } } },
    } as unknown as Parameters<typeof standaloneSchema>[0];
    const schema = standaloneSchema(document, "#/components/schemas/Holder") as Loose;
    expect(schema.$defs.Holder.properties.x.$ref).toBe("#/$defs/a%2520b");
    expect(Object.keys(schema.$defs)).toContain("a%20b");
  });

  const document: JsonObject = {
    openapi: "3.1.0",
    info: { title: "t", version: "1" },
    paths: {},
    components: {
      parameters: { Limit: { name: "limit", in: "query", schema: { type: "integer" } } },
      schemas: {
        Container: { type: "object", properties: { id: { type: "number" }, default: { $ref: "#/components/schemas/Leaf" } } },
        Leaf: { type: "string" },
        constructor: { type: "boolean" },
        Holder: {
          type: "object",
          properties: { limit: { $ref: "#/components/parameters/Limit/schema" }, id: { $ref: "#/components/schemas/Container/properties/id" } },
          discriminator: { propertyName: "k", mapping: { leaf: "#/components/schemas/Leaf" } },
        },
        Ctor: { $ref: "#/components/schemas/constructor" },
      },
    },
  };

  it("keeps the rest of a pointer below a component (4808325768, 4807925835)", async () => {
    const schema = standaloneSchema(document, "#/components/schemas/Holder") as Loose;
    expect(schema.$defs.Holder.properties.id.$ref).toBe("#/$defs/Container/properties/id");
    expect(schema.$defs.Container.properties.id).toEqual({ type: "number" });
  });

  it("walks a property named like a data keyword (4807925840)", async () => {
    const schema = standaloneSchema(document, "#/components/schemas/Container") as Loose;
    expect(schema.$defs.Container.properties.default.$ref).toBe("#/$defs/Leaf");
    expect(schema.$defs.Leaf).toEqual({ type: "string" });
  });

  it("collects local schemas outside components.schemas (4807990201)", async () => {
    const schema = standaloneSchema(document, "#/components/schemas/Holder") as Loose;
    const ref = schema.$defs.Holder.properties.limit.$ref as string;
    expect(ref).toBe("#/$defs/ref:components~1parameters~1Limit~1schema");
    expect(schema.$defs["ref:components/parameters/Limit/schema"]).toEqual({ type: "integer" });
    expect(schema.$defs.Holder.discriminator.mapping.leaf).toBe("#/$defs/Leaf");
  });

  it("defines components named like Object.prototype members (4807990208)", async () => {
    const schema = standaloneSchema(document, "#/components/schemas/Ctor") as Loose;
    expect(Object.keys(schema.$defs).sort()).toEqual(["Ctor", "constructor"]);
    expect(Object.prototype.hasOwnProperty.call(schema.$defs, "constructor")).toBe(true);
    expect(schema.$defs.constructor).toEqual({ type: "boolean" });
  });

  it("agrees with the schema that validates (4808325768)", async () => {
    const spec = await load(`openapi: 3.1.0
info: {title: t, version: '1'}
paths: {}
components:
  schemas:
    Container: {type: object, properties: {id: {type: number}}}
    Id: {$ref: '#/components/schemas/Container/properties/id'}
`);
    const id = schemaFor(spec, "#/components/schemas/Id");
    expect(id["~standard"].validate(3)).toEqual({ value: 3 });
    const standalone = id["~standard"].jsonSchema.input({ target: "draft-2020-12" }) as Loose;
    expect(standalone.$ref).toBe("#/$defs/Id");
    expect(standalone.$defs.Id.$ref).toBe("#/$defs/Container/properties/id");
  });
});

describe("validator messages", () => {
  it("keeps the summary of each of two anyOf constraints in an allOf (4808222509)", async () => {
    const spec = await load(`openapi: 3.1.0
info: {title: t, version: '1'}
paths: {}
components:
  schemas:
    Both:
      allOf:
        - anyOf: [{type: string}, {type: number}]
        - anyOf: [{type: array}, {type: 'null'}]
`);
    const result = schemaFor(spec, "#/components/schemas/Both")["~standard"].validate({}) as { issues?: { message: string }[] };
    expect(result.issues?.filter((issue) => issue.message === "does not match any of the allowed shapes")).toHaveLength(2);
  });
});

describe("review follow-ups", () => {
  it("parenthesizes compound tuple entries before making them optional", async () => {
    const { TypeEmitter } = await import("../generate/typescript");
    const emitter = new TypeEmitter({ document: {}, componentNames: new Map() });
    const text = emitter.typeOf({ type: "array", prefixItems: [{ type: ["string", "number"] }], items: false });
    expect(text).toBe("[(string | number)?]");
    const ts = (await import("typescript")).default;
    const source = `const ok: ${text} = [1]; const empty: ${text} = [];`;
    const result = ts.transpileModule(source, { reportDiagnostics: true, compilerOptions: { strict: true } });
    expect(result.diagnostics).toEqual([]);
  });

  it("rewrites a root $anchor reference to its pointer, for the emitter and the standalone schema", async () => {
    const spec = await load(`openapi: 3.1.0
info: {title: t, version: '1'}
paths: {}
components:
  schemas:
    Thing: {$anchor: thing, type: string}
    Other: {$ref: '#thing'}
`);
    expect((spec.document.components as Loose).schemas.Other.$ref).toBe("#/components/schemas/Thing");
    const { TypeEmitter } = await import("../generate/typescript");
    const emitter = new TypeEmitter({ document: spec.document, componentNames: new Map() });
    expect(emitter.typeOf((spec.document.components as Loose).schemas.Other)).toBe("string");
    const standalone = standaloneSchema(spec.document, "#/components/schemas/Other") as Loose;
    expect(standalone.$defs.Thing).toMatchObject({ type: "string" });
    expect(JSON.stringify(standalone)).not.toContain('"#thing"');
  });
});
