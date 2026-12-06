import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { generateOpenapi } from "../generate";
import { AM4405, loadSpec } from "../index";
import { bundle } from "../load/bundle";

import { MINIMAL, useTempFiles } from "./helpers";

const write = useTempFiles();

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const OPENAPI_31 = "openapi: 3.1.0\ninfo: {title: t, version: '1'}\n";

/** A response of an operation whose body is the schema at `ref`, so the reference is the one the issue describes: from the root, to a fragment of another file. */
const respondingWith = (ref: string): string => `paths:
  /pets:
    get:
      operationId: listPets
      responses:
        '200':
          description: ok
          content:
            application/json:
              schema: {$ref: '${ref}'}
`;

const schemasOf = (document: { components?: unknown }): Loose => ((document.components as Loose | undefined)?.schemas ?? {}) as Loose;

describe("an $anchor mapping across files", () => {
  it("keeps the schema a mapping in a hoisted schema names by a same-file anchor", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}${respondingWith("./types.yaml#/$defs/Use")}`,
      "types.yaml": `$defs:
  Use:
    type: object
    discriminator:
      propertyName: kind
      mapping: {cat: '#cat'}
    oneOf:
      - {$ref: '#cat'}
  Cat:
    $anchor: cat
    type: object
    properties:
      kind: {type: string}
`,
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics).toEqual([]);
    const schemas = schemasOf(result.document);
    // The file is dropped, but what the anchor names came along under the name the author gave it.
    expect(result.document["x-ext"]).toBeUndefined();
    expect(schemas.Cat).toMatchObject({ $anchor: "cat", type: "object" });
    expect(schemas.Use.discriminator.mapping.cat).toBe("#/components/schemas/Cat");
    expect(schemas.Use.oneOf[0].$ref).toBe("#/components/schemas/Cat");
  });

  it("reads each file's own #anchor when two files use the same name", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}
components:
  schemas:
    A: {$ref: './a.yaml#/$defs/Use'}
    B: {$ref: './b.yaml#/$defs/Use'}
`,
      "a.yaml": "$defs:\n  Use: {type: object, discriminator: {propertyName: k, mapping: {x: '#t'}}}\n  Thing: {$anchor: t, type: string}\n",
      "b.yaml": "$defs:\n  Use: {type: object, discriminator: {propertyName: k, mapping: {x: '#t'}}}\n  Thing: {$anchor: t, type: integer}\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics).toEqual([]);
    const schemas = schemasOf(result.document);
    const a = schemas.A.discriminator.mapping.x as string;
    const b = schemas.B.discriminator.mapping.x as string;
    expect(a).not.toBe(b);
    expect(schemas[a.split("/").pop() as string]).toMatchObject({ type: "string" });
    expect(schemas[b.split("/").pop() as string]).toMatchObject({ type: "integer" });
  });

  it("still reports a same-file mapping anchor that nothing declares", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    Holder: {$ref: './types.yaml#/$defs/Use'}\n`,
      "types.yaml": "$defs:\n  Use: {type: object, discriminator: {propertyName: k, mapping: {x: '#nope'}}}\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics.map((entry) => entry.code)).toEqual([AM4405]);
  });

  it("finds an anchor in an external file that is a whole OpenAPI document", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}
components:
  schemas:
    Pet:
      type: object
      discriminator: {propertyName: kind, mapping: {cat: './models.yaml#cat', dog: './models.yaml#nothing'}}
`,
      "models.yaml": `${MINIMAL}paths: {}
components:
  schemas:
    Cat:
      $anchor: cat
      type: object
      properties:
        name: {type: string}
`,
    });
    const result = await bundle(join(dir, "api.yaml"));
    const schemas = schemasOf(result.document);
    expect(schemas.Pet.discriminator.mapping.cat).toBe("#/components/schemas/Cat");
    expect(schemas.Cat).toMatchObject({ $anchor: "cat", type: "object" });
    // The anchor that is not there is the only finding.
    expect(result.diagnostics.map((entry) => [entry.code, entry.pointer])).toEqual([[AM4405, "#/components/schemas/Pet/discriminator/mapping/dog"]]);
  });

  it("does not read an anchor in an example of an OpenAPI document as a declaration", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    Pet:\n      type: object\n      discriminator: {propertyName: k, mapping: {cat: './models.yaml#cat'}}\n`,
      "models.yaml": `${MINIMAL}paths: {}\ncomponents:\n  examples:\n    E: {value: {$anchor: cat}}\n  schemas:\n    Other: {type: string, example: {$anchor: cat}}\n`,
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics.map((entry) => entry.code)).toEqual([AM4405]);
  });
});

describe("a $ref to an $anchor in another file", () => {
  it("points at the schema that declares the anchor, in a schema file and in an OpenAPI document", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}
components:
  schemas:
    FromSchemaFile: {$ref: './cat.yaml#cat'}
    FromDocument:
      type: object
      properties:
        pet: {$ref: './models.yaml#dog'}
`,
      "cat.yaml": "type: object\nproperties:\n  inner: {$anchor: cat, type: string}\n",
      "models.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    Dog: {$anchor: dog, type: object}\n`,
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics).toEqual([]);
    const schemas = schemasOf(result.document);
    expect(schemas.FromSchemaFile.$ref).toMatch(/^#\/components\/schemas\//);
    expect(schemas.FromDocument.properties.pet.$ref).toBe("#/components/schemas/Dog");
    expect(schemas.Dog).toMatchObject({ $anchor: "dog", type: "object" });
    expect(JSON.stringify(result.document)).not.toContain("./");
  });

  it("reports an anchor the other file does not declare", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    A: {$ref: './cat.yaml#nope'}\n`,
      "cat.yaml": "type: object\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics.map((entry) => [entry.code, entry.pointer])).toEqual([[AM4405, "#/components/schemas/A/$ref"]]);
    expect(result.diagnostics[0]?.message).toContain("declares that $anchor");
  });
});

describe("a $ref to an $anchor outside a schema position", () => {
  it("is reported, since an anchor only names a schema", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths:
  /pets:
    get:
      operationId: listPets
      responses:
        '200': {$ref: './responses.yaml#missing'}
`,
      "responses.yaml": "description: ok\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics.map((entry) => [entry.code, entry.pointer])).toEqual([[AM4405, "#/paths/~1pets/get/responses/200/$ref"]]);
    expect(result.diagnostics[0]?.message).toContain("not in a schema position");
  });
});

describe("generating from a spec whose anchors cross files", () => {
  it("writes types and schemas for what the anchors name", async () => {
    const dir = write({
      "api.yaml": `${OPENAPI_31}${respondingWith("./types.yaml#/$defs/Use")}`,
      "types.yaml": `$defs:
  Use:
    oneOf:
      - {$ref: '#cat'}
    discriminator: {propertyName: kind, mapping: {cat: '#cat'}}
  Cat:
    $anchor: cat
    type: object
    required: [kind]
    properties:
      kind: {type: string}
`,
    });
    const loaded = await loadSpec(join(dir, "api.yaml"), { name: "pets", cwd: dir });
    const files = generateOpenapi(loaded, { root: dir });
    const text = (path: string): string => files.find((file) => file.path === path)?.content ?? "";
    // The type of a schema the anchor names, and a schema for it, as for any other component.
    expect(text("types.ts")).toContain("export type Use = Cat;");
    expect(text("types.ts")).toContain("export type Cat = ");
    expect(text("schemas.ts")).toContain('export const Cat: OpenApiSchema<Types.Cat> = schemaFor<Types.Cat>(petsSpec, "#/components/schemas/Cat");');
    // The spec the generated code builds holds the pointers, never `#cat`.
    expect(text("spec.ts")).toContain('"cat": "#/components/schemas/Cat"');
    expect(text("spec.ts")).not.toContain('"#cat"');
  });
});
