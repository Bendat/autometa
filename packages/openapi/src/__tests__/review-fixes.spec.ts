import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { AM4401, AM4405, AM4406, AM4407, AM4408, SpecError, loadSpec, schemaFor, standaloneSchema } from "../index";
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
    // An anchor in another file is followed (see anchors.spec.ts); one that sits where no schema can declare it is reported.
    const dir = write({
      "api.yaml": `openapi: 3.1.0\ninfo: {title: t, version: '1'}\npaths: {}\ncomponents:\n  schemas:\n    Other: {$ref: './defs.json#thing'}\n`.replace(/\\n/g, "\n"),
      "defs.json": '{"inner": {"$anchor": "thing", "type": "string"}}',
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics.map((entry) => entry.code)).toEqual([AM4405]);
    expect(result.diagnostics[0]?.message).toContain("declares that $anchor");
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

  it("encodes a relocated reference into a path whose key holds a percent sign (4810326366 repro)", () => {
    const schemaAt = "#/paths/~1a%2520b/get/responses/200/content/application~1json/schema";
    const document = {
      openapi: "3.1.0",
      info: { title: "t", version: "1" },
      paths: { "/a%20b": { get: { responses: { "200": { description: "ok", content: { "application/json": { schema: { type: "string" } } } } } } } },
      components: { schemas: { Holder: { type: "object", properties: { x: { $ref: schemaAt } } } } },
    } as unknown as Parameters<typeof standaloneSchema>[0];
    const schema = standaloneSchema(document, "#/components/schemas/Holder") as Loose;
    const ref = schema.$defs.Holder.properties.x.$ref as string;
    expect(ref.startsWith("#/$defs/")).toBe(true);
    // The reference resolves to a definition that exists, once the fragment is decoded as a URI.
    const decoded = decodeURIComponent(ref.slice("#/$defs/".length)).replace(/~1/g, "/").replace(/~0/g, "~");
    expect(schema.$defs[decoded]).toEqual({ type: "string" });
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

describe("references kept in the bundle", () => {
  const spec = (files: Record<string, string>) => join(write(files), "api.yaml");
  const OKR = "responses: {'200': {description: ok}}";

  it("upgrades and validates a path item from another file where it is used (4810502155, 4810522018)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths:\n  /a:\n    $ref: './item.yaml'\n`,
      "item.yaml": "get:\n  operationId: a\n  responses:\n    '200':\n      description: ok\n      content:\n        application/json:\n          schema: {type: string, nullable: true}\n",
    });
    const loaded = await loadSpec(join(dir, "api.yaml"), { cwd: dir });
    const schema = (loaded.operation("a").responses[0]?.content[0]?.schema?.schema ?? {}) as Loose;
    expect(schema.type).toEqual(["string", "null"]);
    // An operation without `responses` in that file is a schema error, found in that file.
    const broken = write({ "api.yaml": `${MINIMAL}paths:\n  /a:\n    $ref: './item.yaml'\n`, "item.yaml": "get: {operationId: list}\n" });
    const error = (await loadSpec(join(broken, "api.yaml"), { cwd: broken }).catch((e: unknown) => e)) as SpecError;
    expect(error.diagnostics.map((d) => `${d.code}:${d.file?.endsWith("item.yaml")}`)).toContain("AM4404:true");
  });

  it("keeps what the path item reference sits beside (4810595836)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths:\n  /a:\n    $ref: './item.yaml'\n    post: {operationId: make, ${OKR}}\n`,
      "item.yaml": `get: {operationId: list, ${OKR}}\n`,
    });
    const loaded = await loadSpec(join(dir, "api.yaml"), { cwd: dir });
    expect(loaded.operations.map((o) => o.id).sort()).toEqual(["list", "make"]);
  });

  it("keeps an entry that only an Example Object reference reaches (4810502161)", async () => {
    const file = spec({
      "api.yaml": `${MINIMAL}paths:
  /a:
    get:
      operationId: a
      responses:
        '200':
          description: ok
          content:
            application/json:
              examples:
                one: {$ref: './one.yaml'}
`,
      "one.yaml": "value: 1\n",
    });
    const result = await bundle(file);
    const ref = ((((result.document.paths as Loose)["/a"].get.responses["200"].content["application/json"].examples as Loose).one as Loose).$ref ?? "") as string;
    expect(getAt(result.document, parsePointer(ref))).toEqual({ value: 1 });
  });

  it("makes a component name from a file name that is valid in OpenAPI (4810502166)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    A: {type: array, items: {$ref: './my%20schema.yaml'}}\n`,
      "my schema.yaml": "type: string\n",
    });
    const loaded = await loadSpec(join(dir, "api.yaml"), { cwd: dir });
    expect(Object.keys((loaded.document.components as Loose).schemas)).toEqual(["A", "my_schema"]);
  });

  it("loads and checks a file that only a discriminator mapping names (4810522023)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    Pet:\n      type: object\n      discriminator:\n        propertyName: kind\n        mapping: {cat: './cat.yaml'}\n`,
      "cat.yaml": "type: object\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    const mapping = ((((result.document.components as Loose).schemas as Loose).Pet as Loose).discriminator as Loose).mapping as Loose;
    expect(mapping.cat).toBe("#/components/schemas/cat");
    expect(((result.document.components as Loose).schemas as Loose).cat).toEqual({ type: "object" });
    const missing = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    Pet:\n      type: object\n      discriminator:\n        propertyName: kind\n        mapping: {cat: './gone.yaml'}\n`,
    });
    const error = (await bundle(join(missing, "api.yaml")).catch((e: unknown) => e)) as SpecError;
    expect(error.code).toBe(AM4401);
  });

  it("stops on a file that cannot be read or parsed, also with validate: warn (4810544441)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths:\n  /a:\n    $ref: './item.yaml'\n`,
      "item.yaml": "get: [unclosed\n",
    });
    const error = (await loadSpec(join(dir, "api.yaml"), { cwd: dir, validate: "warn" }).catch((e: unknown) => e)) as SpecError;
    expect(error.code).toBe("AM4402");
    const gone = write({ "api.yaml": `${MINIMAL}paths:\n  /a:\n    $ref: './nope.yaml'\n` });
    const second = (await loadSpec(join(gone, "api.yaml"), { cwd: gone, validate: "warn" }).catch((e: unknown) => e)) as SpecError;
    expect(second.code).toBe(AM4401);
  });

  it("leaves a components value that is not an object for the schema check (4810544446)", async () => {
    for (const components of ["null", "[]", "text"]) {
      const dir = write({ "api.yaml": `${MINIMAL}paths: {}\ncomponents: ${components}\n` });
      const error = (await loadSpec(join(dir, "api.yaml"), { cwd: dir }).catch((e: unknown) => e)) as SpecError;
      expect(error.code, components).toBe("AM4404");
    }
  });

  it("reads a header called schema as a header (4810595840)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths:
  /a:
    get:
      operationId: a
      responses:
        '200':
          description: ok
          headers:
            schema: {$ref: './header.yaml'}
`,
      "header.yaml": "schema: {type: string}\n",
    });
    const loaded = await loadSpec(join(dir, "api.yaml"), { cwd: dir });
    const components = loaded.document.components as Loose;
    expect(Object.keys(components.headers)).toEqual(["header"]);
    expect(components.schemas).toBeUndefined();
  });

  it("never removes a schema that is called like a mapping carrier (4810856338)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    __autometa_mapping_0: {type: string}\n    Pet:\n      type: object\n      discriminator:\n        propertyName: kind\n        mapping: {cat: './cat.yaml'}\n`,
      "cat.yaml": "type: object\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    const schemas = (result.document.components as Loose).schemas as Loose;
    expect(schemas.__autometa_mapping_0).toEqual({ type: "string" });
    expect(Object.keys(schemas).filter((name) => name.startsWith("__autometa_mapping_"))).toEqual(["__autometa_mapping_0"]);
    expect(schemas.cat).toEqual({ type: "object" });
  });

  it("hoists security schemes, links and callbacks from other files, so they are checked (4810856344)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths:
  /a:
    get:
      operationId: a
      responses:
        '200':
          description: ok
          links:
            next: {$ref: './link.yaml'}
      callbacks:
        done: {$ref: './callback.yaml'}
components:
  securitySchemes:
    key: {$ref: './scheme.yaml'}
`,
      "link.yaml": "operationId: a\n",
      "callback.yaml": "'{$request.body#/url}':\n  post: {responses: {'200': {description: ok}}}\n",
      "scheme.yaml": "type: apiKey\nname: k\nin: header\n",
    });
    const loaded = await loadSpec(join(dir, "api.yaml"), { cwd: dir });
    const components = loaded.document.components as Loose;
    expect(components.securitySchemes.key).toEqual({ type: "apiKey", name: "k", in: "header" });
    expect(Object.keys(components.links)).toEqual(["link"]);
    expect(Object.keys(components.callbacks)).toEqual(["callback"]);
    expect(loaded.document["x-ext"]).toBeUndefined();
    // And what they hold is checked: an apiKey scheme without a name is an AM4404 in its own file.
    const bad = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  securitySchemes:\n    key: {$ref: './scheme.yaml'}\n`,
      "scheme.yaml": "type: apiKey\nin: header\n",
    });
    const error = (await loadSpec(join(bad, "api.yaml"), { cwd: bad }).catch((e: unknown) => e)) as SpecError;
    expect(error.diagnostics.map((d) => `${d.code}:${d.file?.endsWith("scheme.yaml")}`)).toContain("AM4404:true");
  });

  it("reports a discriminator mapping to a fragment that is not in the file (4810856350)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    Pet:\n      type: object\n      discriminator:\n        propertyName: kind\n        mapping: {cat: './types.yaml#/Missing', dog: '#/components/schemas/Nope'}\n`,
      "types.yaml": "Cat: {type: object}\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics.map((d) => d.code)).toEqual([AM4405, AM4405]);
    expect(result.diagnostics[0]?.message).toContain("types.yaml has nothing at #/Missing");
    expect(result.diagnostics[0]?.pointer).toBe("#/components/schemas/Pet/discriminator/mapping/cat");
  });

  it("reads a callback called schema and a link called items as what they are (4811147159)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths:
  /a:
    get:
      operationId: a
      responses:
        '200':
          description: ok
          links:
            items: {$ref: './link.yaml'}
      callbacks:
        schema: {$ref: './callback.yaml'}
`,
      "link.yaml": "operationId: a\n",
      "callback.yaml": "'{$request.body#/url}':\n  post: {responses: {'200': {description: ok}}}\n",
    });
    const loaded = await loadSpec(join(dir, "api.yaml"), { cwd: dir });
    const components = loaded.document.components as Loose;
    expect(Object.keys(components.links)).toEqual(["link"]);
    expect(Object.keys(components.callbacks)).toEqual(["callback"]);
    expect(components.schemas).toBeUndefined();
  });

  it("follows a chain of files named only by discriminator mappings, however long, and a cycle (4811147161)", async () => {
    const names = ["a", "b", "c", "d", "e", "f"];
    const files: Record<string, string> = {
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    Pet:\n      type: object\n      discriminator:\n        propertyName: k\n        mapping: {x: './a.yaml'}\n`,
    };
    names.forEach((name, index) => {
      const next = names[index + 1];
      files[`${name}.yaml`] = `type: object\n${next ? `discriminator:\n  propertyName: k\n  mapping: {x: './${next}.yaml'}\n` : ""}`;
    });
    const result = await bundle(join(write(files), "api.yaml"));
    expect(result.diagnostics).toEqual([]);
    const schemas = (result.document.components as Loose).schemas as Loose;
    expect(Object.keys(schemas).sort()).toEqual(["Pet", ...names].sort());
    expect(JSON.stringify(result.document)).not.toContain("./");
    const cycle = await bundle(
      join(
        write({
          "api.yaml": files["api.yaml"] as string,
          "a.yaml": "type: object\ndiscriminator:\n  propertyName: k\n  mapping: {x: './b.yaml'}\n",
          "b.yaml": "type: object\ndiscriminator:\n  propertyName: k\n  mapping: {x: './a.yaml'}\n",
        }),
        "api.yaml"
      )
    );
    expect(cycle.diagnostics).toEqual([]);
    expect(JSON.stringify(cycle.document)).not.toContain("./");
  });

  it("tells schema names from OpenAPI maps (4811273532, 4811273539)", async () => {
    const dir = write({
      "api.yaml": `openapi: 3.1.0
info: {title: t, version: '1'}
paths: {}
components:
  schemas:
    Holder:
      type: object
      properties:
        callbacks:
          type: object
          properties:
            foo: {$ref: './string.yaml', minLength: 1}
      $defs:
        headers: {type: array, items: {$ref: './string.yaml'}}
`,
      "string.yaml": "type: string\nminLength: 5\n",
    });
    const loaded = await loadSpec(join(dir, "api.yaml"), { cwd: dir });
    const components = loaded.document.components as Loose;
    // The property keeps its own constraint on top of a reference, not instead of the file's schema.
    const foo = components.schemas.Holder.properties.callbacks.properties.foo as Loose;
    expect(foo.minLength).toBe(1);
    expect(foo.$ref).toMatch(/^#\/components\/schemas\//);
    expect(components.headers).toBeUndefined();
  });

  it("resolves a mapping to a local $anchor (4811273536)", async () => {
    const dir = write({
      "api.yaml": `openapi: 3.1.0
info: {title: t, version: '1'}
paths: {}
components:
  schemas:
    Pet:
      type: object
      discriminator: {propertyName: kind, mapping: {cat: '#cat'}}
    Cat: {$anchor: cat, type: object}
`,
    });
    const loaded = await loadSpec(join(dir, "api.yaml"), { cwd: dir });
    const mapping = (((loaded.document.components as Loose).schemas.Pet as Loose).discriminator as Loose).mapping as Loose;
    expect(mapping.cat).toBe("#/components/schemas/Cat");
  });

  it("leaves a Link Object's literal request body alone (4811340984)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths:
  /a:
    get:
      operationId: list
      responses: {'200': {description: ok}}
components:
  links:
    L:
      operationId: list
      requestBody: {$ref: '#literal', $anchor: x}
      parameters: {id: {$ref: '#also'}}
`,
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics).toEqual([]);
    expect((((result.document.components as Loose).links as Loose).L as Loose).requestBody).toEqual({ $ref: "#literal", $anchor: "x" });
  });

  it("finds the folder of a deeply nested external path item (4811743923)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths:
  /a:
    post:
      operationId: a
      responses: {'200': {description: ok}}
      callbacks:
        outer: {$ref: './sub/outer.yaml'}
`,
      "sub/outer.yaml": "'{$a}':\n  post:\n    responses: {'200': {description: ok}}\n    callbacks:\n      inner: {$ref: './inner.yaml'}\n",
      "sub/inner.yaml": "'{$b}':\n  $ref: './pi.yaml'\n",
      "sub/pi.yaml": "post:\n  responses: {'200': {description: ok}}\n  requestBody:\n    content:\n      application/json:\n        schema:\n          type: object\n          discriminator: {propertyName: k, mapping: {x: './cat.yaml'}}\n",
      "sub/cat.yaml": "type: object\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics).toEqual([]);
    expect(JSON.stringify(result.document)).not.toContain("./cat.yaml");
    expect((result.document.components as Loose).schemas.cat).toEqual({ type: "object" });
  });

  const SCHEMA_WITH_MAPPING = "type: object\ndiscriminator: {propertyName: k, mapping: {cat: './cat.yaml'}}\n";

  it("follows a component through two aliases to the folder that holds its mapping (4811767632)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    A: {$ref: './sub/a.yaml'}\n`,
      "sub/a.yaml": "$ref: '../deep/b.yaml'\n",
      "deep/b.yaml": SCHEMA_WITH_MAPPING,
      "deep/cat.yaml": "type: string\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics).toEqual([]);
    const schemas = (result.document.components as Loose).schemas;
    expect(schemas.A.discriminator.mapping.cat).toBe("#/components/schemas/cat");
    expect(schemas.cat).toEqual({ type: "string" });
    expect(result.locate(["components", "schemas", "A", "type"]).file).toBe(join(dir, "deep/b.yaml"));
  });

  it("follows three aliases across three folders (4811767632)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    A: {$ref: './one/a.yaml'}\n`,
      "one/a.yaml": "$ref: '../two/b.yaml'\n",
      "two/b.yaml": "$ref: '../three/c.yaml'\n",
      "three/c.yaml": SCHEMA_WITH_MAPPING,
      "three/cat.yaml": "type: string\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics).toEqual([]);
    const schemas = (result.document.components as Loose).schemas;
    expect(schemas.A.discriminator.mapping.cat).toBe("#/components/schemas/cat");
    expect(schemas.cat).toEqual({ type: "string" });
    expect(JSON.stringify(result.document)).not.toContain("./cat.yaml");
  });

  it("follows an alias chain that ends in a path item under a nested callback (4811767632)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths:
  /a:
    post:
      operationId: a
      responses: {${OK}}
      callbacks:
        outer: {$ref: './sub/outer.yaml'}
`,
      "sub/outer.yaml": `'{$a}':\n  post:\n    responses: {${OK}}\n    callbacks:\n      inner: {$ref: './inner.yaml'}\n`,
      "sub/inner.yaml": "'{$b}':\n  $ref: '../mid/p.yaml'\n",
      "mid/p.yaml": "$ref: '../deep/pi.yaml'\n",
      "deep/pi.yaml": `post:\n  responses: {${OK}}\n  requestBody:\n    content:\n      application/json:\n        schema:\n          type: object\n          discriminator: {propertyName: k, mapping: {x: './cat.yaml'}}\n`,
      "deep/cat.yaml": "type: object\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics).toEqual([]);
    expect(JSON.stringify(result.document)).not.toContain("./cat.yaml");
    expect((result.document.components as Loose).schemas.cat).toEqual({ type: "object" });
  });

  it("resolves a mapping that names an anchor in another file (4811944911)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    Pet:\n      type: object\n      discriminator: {propertyName: k, mapping: {cat: './cat.yaml#cat', dog: './cat.yaml#nothing'}}\n`,
      "cat.yaml": "type: object\nproperties:\n  inner: {$anchor: cat, type: string}\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    const schemas = (result.document.components as Loose).schemas;
    expect(schemas.Pet.discriminator.mapping.cat).toBe("#/components/schemas/inner");
    expect(schemas.inner).toMatchObject({ type: "string" });
    // An anchor nothing declares is reported where it is written, never skipped.
    expect(result.diagnostics.map((d) => [d.code, d.pointer])).toEqual([["AM4405", "#/components/schemas/Pet/discriminator/mapping/dog"]]);
  });

  it("reads #thing in the document it is written in (4812026210)", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    Root: {$anchor: thing, type: string}\n    UsesRoot: {$ref: '#thing'}\n    Ext: {$ref: './x.yaml'}\n`,
      "x.yaml": "type: object\nproperties:\n  a: {$ref: '#thing'}\n  declared: {$anchor: thing, type: number}\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics).toEqual([]);
    const schemas = (result.document.components as Loose).schemas;
    expect(schemas.UsesRoot.$ref).toBe("#/components/schemas/Root");
    expect(schemas.Ext.properties.a.$ref).toBe("#/components/schemas/Ext/properties/declared");
  });

  it("checks an external target that is not an object (4811743933)", async () => {
    for (const body of ['"not a schema"', "[1, 2]"]) {
      const dir = write({
        "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    A: {type: array, items: {$ref: './bad.json'}}\n`,
        "bad.json": body,
      });
      const error = (await loadSpec(join(dir, "api.yaml"), { cwd: dir }).catch((e: unknown) => e)) as SpecError;
      expect(error.code, body).toBe("AM4404");
    }
    const ok = write({
      "api.yaml": `openapi: 3.1.0\ninfo: {title: t, version: '1'}\npaths: {}\ncomponents:\n  schemas:\n    A: {type: array, items: {$ref: './any.json'}}\n`,
      "any.json": "true",
    });
    const loaded = await loadSpec(join(ok, "api.yaml"), { cwd: ok });
    expect(loaded.document.components).toMatchObject({ schemas: { any: true } });
  });

  it("never makes a network request for a remote reference (AM4406)", async () => {
    let requests = 0;
    const server = createServer((_request, response) => {
      requests += 1;
      response.end('{"type":"string"}');
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      const { port } = server.address() as AddressInfo;
      const url = `http://127.0.0.1:${port}/a.json`;
      const dir = write({
        "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    A: {$ref: '${url}'}\n    Pet:\n      type: object\n      discriminator:\n        propertyName: k\n        mapping: {x: '${url}'}\n`,
      });
      const result = await bundle(join(dir, "api.yaml"));
      expect(result.diagnostics.map((d) => d.code)).toContain(AM4406);
      expect(requests).toBe(0);
    } finally {
      await new Promise((done) => server.close(done));
    }
  });
});
