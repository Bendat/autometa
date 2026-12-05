import { describe, expect, it } from "vitest";

import { AM4413, createSpec, loadSpec, schemaFor, standaloneSchema } from "../index";

import { fixture } from "./helpers";

const issues = (schema: ReturnType<typeof schemaFor>, value: unknown) => {
  const result = schema["~standard"].validate(value) as { issues?: readonly { message: string; path?: readonly (string | number)[] }[] };
  return result.issues?.map((issue) => `${(issue.path ?? []).join(".")}: ${issue.message}`);
};

const cafeSpecs = { "cafe-3.0.yaml": await loadSpec(fixture("cafe-3.0.yaml")), "cafe-3.1.yaml": await loadSpec(fixture("cafe-3.1.yaml")) };

describe.each(["cafe-3.0.yaml", "cafe-3.1.yaml"] as const)("schemaFor over %s", (file) => {
  const spec = cafeSpecs[file];
  const order = schemaFor(spec, "#/components/schemas/Order");

  const valid = {
    id: "0b9cd63f-3b6a-4a54-8f0a-1d1a6dd3b3d1",
    status: "placed",
    lines: [{ itemId: "latte", quantity: 2 }],
    total: { amount: 450, currency: "EUR" },
  };

  it("passes a value that matches, and hands it back", async () => {
    expect(order["~standard"].validate(valid)).toEqual({ value: valid });
  });

  it("names each problem in plain words with the path to it", async () => {
    expect(
      issues(order, { ...valid, status: "lost", lines: [{ itemId: "latte", quantity: "2" }], total: { amount: 4.5 } })
    ).toEqual([
      "status: must be one of: \"placed\", \"preparing\", \"ready\", \"collected\"",
      "lines.0.quantity: expected integer, got string",
      "total.currency: missing required property \"currency\"",
      "total.amount: expected integer, got number",
    ]);
  });

  it("follows cycles and union members", async () => {
    expect(issues(order, { ...valid, replacedBy: { ...valid, status: "x" } })).toEqual([
      'replacedBy.status: must be one of: "placed", "preparing", "ready", "collected"',
    ]);
    expect(issues(order, { ...valid, contact: { fax: "1" } })).toEqual(["contact: does not match any of the allowed shapes"]);
    expect(issues(order, { ...valid, discount: null })).toBeUndefined();
  });

  it("describes a value of the wrong kind", async () => {
    expect(issues(order, null)).toEqual([": expected object, got null"]);
    expect(issues(order, [])).toEqual([": expected object, got array"]);
  });

  it("validates a schema that is written inside an operation", async () => {
    const pointer = "#/paths/~1customers~1{customerId}~1orders/get/responses/200/content/application~1json/schema";
    const inline = schemaFor(spec, pointer);
    expect(issues(inline, { orders: [] })).toBeUndefined();
    expect(issues(inline, {})).toEqual(['orders: missing required property "orders"']);
  });

  it("gives a standalone draft 2020-12 schema", async () => {
    const json = order["~standard"].jsonSchema.output({ target: "draft-2020-12" }) as { $schema: string; $ref: string; $defs: Record<string, unknown> };
    expect(json.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(json.$ref).toBe("#/$defs/Order");
    expect(Object.keys(json.$defs).sort()).toEqual(
      ["EmailContact", "Money", "Order", "OrderLine", "PhoneContact"].sort()
    );
    expect(order["~standard"].jsonSchema.input({ target: "draft-2020-12" })).toEqual(json);
  });

  it("refuses a dialect it does not produce", async () => {
    expect(() => order["~standard"].jsonSchema.output({ target: "draft-07" })).toThrowError(/AM4413/);
    try {
      order["~standard"].jsonSchema.input({ target: "openapi-3.0" });
    } catch (error) {
      expect((error as { code: string }).code).toBe(AM4413);
    }
  });
});

describe("standaloneSchema", () => {
  it("leaves data alone and treats missing and boolean schemas", async () => {
    const document = {
      components: { schemas: { A: { type: "string", examples: [{ $ref: "#/components/schemas/B" }], enum: ["x"] }, B: true, C: false } },
      paths: {},
    };
    expect(standaloneSchema(document, "#/components/schemas/A")).toEqual({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      $ref: "#/$defs/A",
      $defs: { A: { type: "string", examples: [{ $ref: "#/components/schemas/B" }], enum: ["x"] } },
    });
    expect(standaloneSchema(document, "#/components/schemas/B/nowhere")).toEqual({
      $schema: "https://json-schema.org/draft/2020-12/schema",
    });
    expect(standaloneSchema(document, "#/components/schemas/C")["$defs"]).toEqual({ C: { not: {} } });
    expect(standaloneSchema(document, "#/components/schemas/Missing")["$defs"]).toEqual({ Missing: {} });
  });
});

describe("schemaFor messages", () => {
  const spec = createSpec({
    name: "shapes",
    source: "shapes.yaml",
    hash: "sha256:00",
    declaredVersion: "3.1.0",
    document: {
      openapi: "3.1.0",
      info: { title: "t", version: "1" },
      paths: {},
      components: {
        schemas: {
          Shape: {
            type: "object",
            additionalProperties: false,
            required: ["kind"],
            properties: {
              kind: { const: "circle" },
              radius: { type: "number", minimum: 1 },
              colour: { type: "string", format: "email" },
              sides: { oneOf: [{ type: "integer", minimum: 3 }, { type: "integer", maximum: 10 }] },
              label: { type: ["string", "null"] },
            },
          },
        },
      },
    },
  });
  const shape = schemaFor(spec, "#/components/schemas/Shape");

  it("says what each kind of rule expects", async () => {
    expect(issues(shape, { kind: "square", radius: 0, colour: "red", sides: 5, label: 4, extra: true })).toEqual([
      'extra: unexpected property "extra"',
      'kind: must be "circle"',
      "radius: must be >= 1",
      "colour: must be a valid email",
      "sides: does not match exactly one of the allowed shapes",
      "label: expected string or null, got integer",
    ]);
  });

  it("reuses the compiled schema for the same spec", async () => {
    expect(issues(shape, { kind: "circle" })).toBeUndefined();
    expect(issues(schemaFor(spec, "#/components/schemas/Shape"), { kind: "circle", radius: 2 })).toBeUndefined();
  });
});
