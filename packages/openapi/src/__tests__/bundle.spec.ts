import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { AM4401, AM4405, AM4406 } from "../index";
import { bundle } from "../load/bundle";

import { MINIMAL, useTempFiles } from "./helpers";

const write = useTempFiles();

/** What a reference into `x-ext` points at. */
const external = (document: Record<string, any>, ref: string): unknown => { // eslint-disable-line @typescript-eslint/no-explicit-any
  let current: unknown = document;
  for (const segment of ref.slice(2).split("/")) current = (current as Record<string, unknown>)[segment];
  return current;
};

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const components = (document: { components?: unknown }, section: string): Record<string, unknown> =>
  ((document.components as Record<string, Record<string, unknown>> | undefined)?.[section] ?? {}) as Record<string, unknown>;

describe("bundle", () => {
  it("leaves a single-file spec as it is, and keeps its key order", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    A: {type: string}\n`,
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(Object.keys(result.document)).toEqual(["openapi", "info", "paths", "components"]);
    expect(result.files.map((file) => file.path)).toEqual([join(dir, "api.yaml")]);
    expect(result.diagnostics).toEqual([]);
  });

  it("names a hoisted schema after the fragment, and numbers a name that is taken", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths:
  /a:
    get:
      responses:
        '200':
          description: ok
          content:
            application/json:
              schema: {$ref: './one.yaml#/Pet'}
        '201':
          description: ok
          content:
            application/json:
              schema: {$ref: './two.yaml#/Pet'}
components:
  schemas:
    Pet: {type: string}
`,
      "one.yaml": "Pet: {type: object}\n",
      "two.yaml": "Pet: {type: integer}\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(Object.keys(components(result.document, "schemas"))).toEqual(["Pet", "Pet2", "Pet3"]);
    const responses = (result.document.paths as Loose)["/a"].get.responses;
    expect(responses["200"].content["application/json"].schema).toEqual({ $ref: "#/components/schemas/Pet2" });
    expect(responses["201"].content["application/json"].schema).toEqual({ $ref: "#/components/schemas/Pet3" });
  });

  it("copies a file once however many places refer to it", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}
components:
  schemas:
    A: {type: array, items: {$ref: './money.yaml'}}
    B: {type: array, items: {$ref: './money.yaml'}}
`,
      "money.yaml": "type: integer\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(Object.keys(components(result.document, "schemas"))).toEqual(["A", "B", "money"]);
  });

  it("makes an alias in components the schema itself, and points later references at it", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths:
  /a:
    get:
      responses:
        '200':
          description: ok
          content:
            application/json:
              schema: {$ref: './money.yaml'}
components:
  schemas:
    Money: {$ref: './money.yaml'}
    Cash: {$ref: './money.yaml'}
`,
      "money.yaml": "type: integer\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    const schemas = components(result.document, "schemas");
    expect(schemas.Money).toEqual({ type: "integer" });
    expect(schemas.Cash).toEqual({ $ref: "#/components/schemas/Money" });
    expect(Object.keys(schemas)).toEqual(["Money", "Cash"]);
    const schema = (result.document.paths as Loose)["/a"].get.responses["200"].content["application/json"].schema;
    expect(schema).toEqual({ $ref: "#/components/schemas/Money" });
  });

  it("follows a reference from a referenced file back to the root, and to its own folder", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}
components:
  schemas:
    Root: {type: string}
    Wrapper: {$ref: './sub/wrapper.yaml'}
`,
      "sub/wrapper.yaml": "type: object\nproperties:\n  root: {$ref: '../api.yaml#/components/schemas/Root'}\n  sibling: {$ref: './sibling.yaml'}\n",
      "sub/sibling.yaml": "type: boolean\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics).toEqual([]);
    const wrapper = components(result.document, "schemas").Wrapper as Loose;
    expect(wrapper.properties.root).toEqual({ $ref: "#/components/schemas/Root" });
    expect(wrapper.properties.sibling).toEqual({ $ref: "#/components/schemas/sibling" });
  });

  it("reads a reference to the whole root document as an internal one", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    A: {$ref: './other.yaml'}\n`,
      "other.yaml": "type: object\nproperties:\n  me: {$ref: 'api.yaml#/components/schemas/A'}\n  top: {$ref: 'api.yaml'}\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    const other = components(result.document, "schemas").A as Loose;
    expect(other.properties.me).toEqual({ $ref: "#/components/schemas/A" });
    expect(other.properties.top).toEqual({ $ref: "#" });
  });

  it("decodes a percent-encoded file name in a reference", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    A: {$ref: './my%20schema.yaml'}\n    B: {$ref: './bad%zz.yaml'}\n`,
      "my schema.yaml": "type: string\n",
      "bad%zz.yaml": "type: number\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(components(result.document, "schemas")).toEqual({ A: { type: "string" }, B: { type: "number" } });
  });

  it("names a file's content by the file when the reference has no fragment name", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    A: {type: array, items: {$ref: './list.yaml#/0'}}\n`,
      "list.yaml": "- {type: string}\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(Object.keys(components(result.document, "schemas"))).toEqual(["A", "list"]);
  });

  it("hoists parameters, responses and examples into their own sections", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths:
  /a:
    get:
      parameters:
        - $ref: './parts.yaml#/Limit'
      responses:
        '200': {$ref: './parts.yaml#/Ok'}
components:
  examples:
    One: {$ref: './parts.yaml#/Example'}
`,
      "parts.yaml": "Limit: {name: limit, in: query, schema: {type: integer}}\nOk: {description: fine}\nExample: {value: 1}\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(components(result.document, "parameters")).toEqual({ Limit: { name: "limit", in: "query", schema: { type: "integer" } } });
    expect(components(result.document, "responses")).toEqual({ Ok: { description: "fine" } });
    expect(components(result.document, "examples")).toEqual({ One: { value: 1 } });
  });

  it("reports a reference to a file that has nothing at the fragment, once, with the line", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    A: {type: array, items: {$ref: './x.yaml#/Missing'}}\n`,
      "x.yaml": "Other: {type: string}\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics.map((d) => `${d.code}@${d.line}`)).toEqual([`${AM4405}@6`]);
    expect(result.diagnostics[0]?.message).toContain("x.yaml has nothing at #/Missing");
  });

  it("reports a reference to a file that does not exist as AM4401, with the rest of the findings", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    A: {$ref: './nope.yaml'}\n    B: {$ref: '#/components/schemas/Gone'}\n`,
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics.map((d) => d.code).sort()).toEqual([AM4401, AM4405]);
    expect(result.diagnostics.find((d) => d.code === AM4401)?.file).toBe(join(dir, "nope.yaml"));
  });

  it("reports a reference to the top level of a file that is empty", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    A: {$ref: './empty.yaml#/a'}\n`,
      "empty.yaml": "# nothing\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics.map((d) => d.code)).toEqual([AM4405]);
  });

  it("reports a remote reference, and a file: URL too, and leaves them as they were", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    A: {$ref: 'https://example.com/a.json'}\n    B: {$ref: 'file:///etc/b.json'}\n`,
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics.map((d) => d.code)).toEqual([AM4406, AM4406]);
    expect(components(result.document, "schemas").A).toEqual({ $ref: "https://example.com/a.json" });
  });

  it("keeps a path item from another file as a reference into x-ext, and stops at one that refers to itself", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths:\n  /a:\n    $ref: './item.yaml'\n  /loop:\n    $ref: './loop.yaml'\n`,
      "item.yaml": "get: {operationId: a, responses: {'200': {description: ok}}}\n",
      "loop.yaml": "$ref: './loop.yaml'\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect((external(result.document, (result.document.paths as Loose)["/a"].$ref) as Loose).get.operationId).toBe("a");
    expect(result.diagnostics.map((d) => d.code)).toEqual([AM4405]);
    expect(result.diagnostics[0]?.message).toContain("refers back to itself");
  });

  it("places an error inside a referenced file in that file", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    A: {$ref: './a.yaml'}\n`,
      "a.yaml": "type: object\nproperties:\n  deeper:\n    $ref: '#/Gone'\n",
    });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]?.file).toBe(join(dir, "a.yaml"));
    expect(result.diagnostics[0]?.line).toBe(4);
  });

  it("falls back to the root file for a path it cannot place", async () => {
    const dir = write({ "api.yaml": `${MINIMAL}paths: {}\n` });
    const result = await bundle(join(dir, "api.yaml"));
    expect(result.locate(["nowhere", "at", "all"])).toEqual({ file: join(dir, "api.yaml"), line: 1, column: 1 });
  });

  it("leaves a $ref in a place that is data alone", async () => {
    const dir = write({
      "api.yaml": `${MINIMAL}paths: {}\ncomponents:\n  schemas:\n    A: {type: object, example: {$ref: './nope.yaml'}}\n`,
    });
    expect((await bundle(join(dir, "api.yaml"))).diagnostics).toEqual([]);
  });
});
