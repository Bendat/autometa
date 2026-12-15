import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  clearStepDocstring,
  clearStepTable,
  setStepDocstringInfo,
  setStepTable,
} from "@autometa/executor";
import {
  createTreeEnvironment,
  defineSuite,
  getRegistry,
  readNode,
  resetRegistry,
  type HookRegistration,
  type NodeMeta,
  type StepRegistration,
} from "@autometa/suite-tree";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HTTPRequest } from "../../http-request";
import { httpClient } from "../../runner";
import type { HTTPTransport, HTTPTransportResponse } from "../../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../../types";
import { absent, defineHttpSteps, httpSteps } from "../index";
import { finishRequestValue, type TemplateRuntimeContext } from "../templates";
import { readOverlayCell } from "../tables";

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);
const metaOf = (node: unknown): NodeMeta => readNode(node) as NodeMeta;

type BuiltStep = { expression: string; keyword: string; handler: (world: unknown, ...args: unknown[]) => Promise<void> };

function buildEnv(node: unknown) {
  const meta = metaOf(node);
  const chain = chainOf(meta);
  const chainPaths = new Set(chain.map((m) => m.path));
  const registrations = getRegistry().registrations.filter((entry) => chainPaths.has(entry.node));
  return createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain,
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as { steps: readonly BuiltStep[] };
}

function stepByExpr(steps: readonly BuiltStep[], expression: string): BuiltStep {
  const found = [...steps].reverse().find((s) => s.expression === expression);
  if (!found) {
    throw new Error(`Missing step "${expression}"`);
  }
  return found;
}

function mockTransport(): { readonly transport: HTTPTransport; readonly requests: HTTPRequest<unknown>[] } {
  const requests: HTTPRequest<unknown>[] = [];
  return {
    requests,
    transport: {
      async send<TRequest, TResponse>(
        request: HTTPRequest<TRequest>,
        _options: HTTPAdditionalOptions<Record<string, unknown>>
      ): Promise<HTTPTransportResponse<TResponse>> {
        requests.push(request as HTTPRequest<unknown>);
        return {
          status: 201 as StatusCode,
          statusText: "Created",
          headers: { "content-type": "application/json" },
          data: { ticket: "ord_1" },
        } as HTTPTransportResponse<TResponse>;
      },
    },
  };
}

const ctx: TemplateRuntimeContext = {
  args: {},
  hasTable: false,
  hasDocString: false,
  env: { CAFE_NOTE: "oat" },
  getResponse: () => undefined,
  stepLabel: "I place an order",
};

const tempDirs: string[] = [];
beforeEach(() => {
  resetRegistry();
});
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("finishRequestValue", () => {
  it("sends #null as null and drops #notpresent from an object and from an array", () => {
    expect(finishRequestValue({ a: "#null", b: "#notpresent", c: ["#notpresent", 1, "#null"], d: { e: "#notpresent" } })).toEqual({
      a: null,
      c: [1, null],
      d: {},
    });
  });

  it("reads \\#null and \\#notpresent as the text, and leaves #fff and every other text alone", () => {
    expect(finishRequestValue({ a: "\\#null", b: "\\#notpresent", c: "#fff", d: "#nullable", e: "# null", f: " #null" })).toEqual({
      a: "#null",
      b: "#notpresent",
      c: "#fff",
      d: "#nullable",
      e: "# null",
      f: " #null",
    });
  });

  it("drops the key of a value that is absent, and an absent whole value is no value", () => {
    expect(finishRequestValue({ a: absent, b: [absent, 2] })).toEqual({ b: [2] });
    expect(finishRequestValue(absent)).toBeUndefined();
    expect(finishRequestValue("#notpresent")).toBeUndefined();
    expect(finishRequestValue("#null")).toBeNull();
    expect(finishRequestValue(7)).toBe(7);
  });

  it("does not change what it was given", () => {
    const given = { a: "#null", b: ["#notpresent"] };
    finishRequestValue(given);
    expect(given).toEqual({ a: "#null", b: ["#notpresent"] });
  });
});

describe("readOverlayCell", () => {
  const read = (cell: string): unknown => readOverlayCell(cell, ctx);

  it("reads a cell in the order of the design: markers, whole placeholder, JSON, text", () => {
    expect(read("#null")).toBeNull();
    expect(read("#notpresent")).toBe(absent);
    expect(read("\\#null")).toBe("#null");
    expect(read("#(env.CAFE_NOTE)")).toBe("oat");
    expect(read("200")).toBe(200);
    expect(read('"200"')).toBe("200");
    expect(read("true")).toBe(true);
    expect(read('{"decaf":true}')).toEqual({ decaf: true });
    expect(read("[1, 2]")).toEqual([1, 2]);
    expect(read("Fake Product New Name")).toBe("Fake Product New Name");
    expect(read("with #(env.CAFE_NOTE) milk")).toBe("with oat milk");
    expect(read('{"note":"#(env.CAFE_NOTE)"}')).toEqual({ note: "oat" });
  });

  it("keeps the type of a whole placeholder, and does not read what it made as a marker", () => {
    const typed: TemplateRuntimeContext = { ...ctx, env: { COUNT: 3, MARKER: "#null" } };
    expect(readOverlayCell("#(env.COUNT)", typed)).toBe(3);
    expect(readOverlayCell("#(env.MARKER)", typed)).toBe("#null");
  });

  it("says AM4505 for an object or an array that is not JSON", () => {
    expect(() => read('{"a": nope}')).toThrowError(/AM4505.*I place an order/s);
  });
});

describe("tier 1: markers in a request body", () => {
  it("sends #null and drops #notpresent from a doc string body, and the escape is the text", async () => {
    const { transport, requests } = mockTransport();
    const root = defineSuite({ fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }), use: [httpSteps] });
    const { steps } = buildEnv(root);
    const raw = {};
    setStepDocstringInfo(raw, {
      content: '{ "note": "#null", "extra": "#notpresent", "tags": ["#notpresent", "a"], "text": "\\\\#null", "colour": "#fff" }',
      mediaType: "json",
    });
    await stepByExpr(steps, "the request body is:").handler(raw);
    clearStepDocstring(raw);
    await stepByExpr(steps, "I POST {word}").handler(raw, "/orders");
    expect(requests[0]?.data).toEqual({ note: null, tags: ["a"], text: "#null", colour: "#fff" });
    expect(requests[0]?.data).not.toHaveProperty("extra");
  });

  it("a placeholder function that returns absent drops the key, and one that returns null sends null", async () => {
    const { transport, requests } = mockTransport();
    const root = defineSuite({
      fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }),
      use: [httpSteps.with({ functions: { nothing: () => absent, empty: () => null } })],
    });
    const { steps } = buildEnv(root);
    const raw = {};
    setStepDocstringInfo(raw, { content: '{ "a": "#(nothing())", "b": "#(empty())", "c": 1, "d": ["#(nothing())", 2] }', mediaType: "json" });
    await stepByExpr(steps, "the request body is:").handler(raw);
    clearStepDocstring(raw);
    await stepByExpr(steps, "I POST {word}").handler(raw, "/orders");
    expect(requests[0]?.data).toEqual({ b: null, c: 1, d: [2] });
  });

  it("leaves a text body alone", async () => {
    const { transport, requests } = mockTransport();
    const root = defineSuite({ fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }), use: [httpSteps] });
    const { steps } = buildEnv(root);
    const raw = {};
    setStepDocstringInfo(raw, { content: "#null", mediaType: "text/plain" });
    await stepByExpr(steps, "the request body is:").handler(raw);
    clearStepDocstring(raw);
    await stepByExpr(steps, "I POST {word}").handler(raw, "/orders");
    expect(requests[0]?.data).toBe("#null");
  });

  it("sends #null and drops #notpresent from a .json file body, and a text file is untouched", async () => {
    const dir = mkdtempSync(join(tmpdir(), "autometa-http-markers-"));
    tempDirs.push(dir);
    writeFileSync(join(dir, "order.json"), JSON.stringify({ drink: "Latte", note: "#null", extra: "#notpresent", tags: ["#notpresent", "a"] }), "utf8");
    writeFileSync(join(dir, "note.txt"), "#null", "utf8");
    const { transport, requests } = mockTransport();
    const root = defineSuite({
      fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }),
      use: [httpSteps.with({ payloadDir: dir })],
    });
    const { steps } = buildEnv(root);
    const raw = {};
    await stepByExpr(steps, "the request body is the file {string}").handler(raw, "order.json");
    await stepByExpr(steps, "I POST {word}").handler(raw, "/orders");
    expect(requests[0]?.data).toEqual({ drink: "Latte", note: null, tags: ["a"] });
    await stepByExpr(steps, "the request body is the file {string}").handler(raw, "note.txt");
    await stepByExpr(steps, "I POST {word}").handler(raw, "/orders");
    expect(requests[1]?.data).toBe("#null");
  });
});

describe("tier 1: the overlay step", () => {
  const withOverlayFile = async (file: unknown) => {
    const dir = mkdtempSync(join(tmpdir(), "autometa-http-overlay-"));
    tempDirs.push(dir);
    writeFileSync(join(dir, "product-change.json"), JSON.stringify(file), "utf8");
    const { transport, requests } = mockTransport();
    const root = defineSuite({
      fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }),
      use: [httpSteps.with({ payloadDir: dir, functions: { nothing: () => absent } })],
    });
    return { requests, steps: buildEnv(root).steps };
  };

  it("applies the rows in order to the file, each cell read as a cell", async () => {
    const { requests, steps } = await withOverlayFile({
      op: "c",
      after: { Product: "Old Name", Price: 4 },
      source: { pos: 100, ts_ms: 1700000000 },
      lines: [{ sku: "a" }, { sku: "b" }],
    });
    const raw = {};
    setStepTable(raw, [
      ["op", "u"],
      ["after.Product", "Fake Product New Name"],
      ["source.pos", "200"],
      ["source.ts_ms", "#notpresent"],
      ["after.Price", "#null"],
      ["after.Code", '"200"'],
      ["after.Active", "true"],
      ["after.Tags", '["a","b"]'],
      ["lines[1].sku", "z"],
      ["lines[2].sku", "c"],
      ["after.Product", "Renamed Twice"],
    ]);
    await stepByExpr(steps, "the request body is the file {string} with:").handler(raw, "product-change.json");
    clearStepTable(raw);
    await stepByExpr(steps, "I POST {word}").handler(raw, "/products");
    expect(requests[0]?.data).toEqual({
      op: "u",
      after: { Product: "Renamed Twice", Price: null, Code: "200", Active: true, Tags: ["a", "b"] },
      source: { pos: 200 },
      lines: [{ sku: "a" }, { sku: "z" }, { sku: "c" }],
    });
  });

  it("finishes the file's own markers and function results, then applies the rows, whose cells are not read again", async () => {
    const { requests, steps } = await withOverlayFile({ name: "Old", gone: "#notpresent", nothing: "#(nothing())", note: "#null" });
    const raw = {};
    setStepTable(raw, [
      ["name", "Latte"],
      ["literal", "\\#null"],
      ["quoted", '"#null"'],
      ["blank", "#(nothing())"],
    ]);
    await stepByExpr(steps, "the request body is the file {string} with:").handler(raw, "product-change.json");
    clearStepTable(raw);
    await stepByExpr(steps, "I POST {word}").handler(raw, "/products");
    expect(requests[0]?.data).toEqual({ name: "Latte", note: null, literal: "#null", quoted: "#null" });
  });

  it("applies each row's deletion before it reads the next row's path", async () => {
    const { requests, steps } = await withOverlayFile({ lines: ["a", "b", "c"] });
    const raw = {};
    setStepTable(raw, [
      ["lines[0]", "#notpresent"],
      ["lines[1]", "z"],
    ]);
    await stepByExpr(steps, "the request body is the file {string} with:").handler(raw, "product-change.json");
    clearStepTable(raw);
    await stepByExpr(steps, "I POST {word}").handler(raw, "/products");
    expect(requests[0]?.data).toEqual({ lines: ["b", "z"] });
  });

  it("keeps a hole a row made, and takes out only the elements that are absent", async () => {
    const { requests, steps } = await withOverlayFile({ lines: ["a"] });
    const raw = {};
    setStepTable(raw, [
      ["lines[2]", "c"],
      ["lines[1]", "b"],
    ]);
    await stepByExpr(steps, "the request body is the file {string} with:").handler(raw, "product-change.json");
    clearStepTable(raw);
    await stepByExpr(steps, "I POST {word}").handler(raw, "/products");
    expect(requests[0]?.data).toEqual({ lines: ["a", "b", "c"] });

    setStepTable(raw, [
      ["lines[3]", "d"],
      ["lines[0]", "#notpresent"],
    ]);
    await stepByExpr(steps, "the request body is the file {string} with:").handler(raw, "product-change.json");
    clearStepTable(raw);
    await stepByExpr(steps, "I POST {word}").handler(raw, "/products");
    expect(JSON.stringify(requests[1]?.data)).toBe('{"lines":[null,null,"d"]}');
  });

  it("is refused with AM4505 for an empty file name or a file that is not there", async () => {
    const { steps } = await withOverlayFile({ a: 1 });
    const raw = {};
    setStepTable(raw, [["a", "2"]]);
    await expect(stepByExpr(steps, "the request body is the file {string} with:").handler(raw, " ")).rejects.toThrowError(/AM4505.*empty/s);
    await expect(stepByExpr(steps, "the request body is the file {string} with:").handler(raw, "missing.json")).rejects.toThrowError(/AM4505.*missing\.json/s);
  });

  it("is refused with AM4505 for a row that does not have two cells", async () => {
    const { steps } = await withOverlayFile({ a: 1 });
    const raw = {};
    setStepTable(raw, [["a"]]);
    await expect(stepByExpr(steps, "the request body is the file {string} with:").handler(raw, "product-change.json")).rejects.toThrowError(/AM4505.*2 cells/s);
    clearStepTable(raw);
  });
});

describe("tier 2: markers in a mapped step", () => {
  const pack = (defs: Record<string, unknown>) =>
    defineHttpSteps("orders", {
      responses: { placed: "Place Order" },
      actions: defs as never,
    });

  it("applies to body, query and headers templates, and to the table that fills the body", async () => {
    const { transport, requests } = mockTransport();
    const orders = pack({
      "I place an order": {
        request: "POST /orders",
        headers: { "x-note": "#notpresent", "x-trace": "abc" },
        query: { page: "#notpresent", size: 10, flag: "#null" },
        body: { drink: "Latte", note: "#null", extra: "#notpresent", tags: ["#notpresent", "a"], literal: "\\#null" },
        storeAs: "placed",
      },
      "I place an order from a table": {
        request: "POST /orders",
        body: { drink: "Latte", extra: "x" },
        table: { types: { meta: "json" } },
        storeAs: "placed",
      },
    });
    const root = defineSuite({ fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }), use: [orders] });
    const { steps } = buildEnv(root);
    const raw = {};
    await stepByExpr(steps, "I place an order").handler(raw);
    const first = requests[0];
    expect(first?.data).toEqual({ drink: "Latte", note: null, tags: ["a"], literal: "#null" });
    expect(first?.headers).not.toHaveProperty("x-note");
    expect(first?.headers["x-trace"]).toBe("abc");
    expect(first?.fullUrl).toContain("size=10");
    expect(first?.fullUrl).not.toContain("page");
    expect(first?.fullUrl).not.toContain("flag");

    setStepTable(raw, [
      ["note", "#null"],
      ["extra", "#notpresent"],
      ["literal", "\\#null"],
      ["meta", "#null"],
      ["size", "12oz"],
    ]);
    await stepByExpr(steps, "I place an order from a table").handler(raw);
    clearStepTable(raw);
    expect(requests[1]?.data).toEqual({ drink: "Latte", note: null, literal: "#null", meta: null, size: "12oz" });
  });

  it("a function that returns absent drops the key in a mapped body", async () => {
    const { transport, requests } = mockTransport();
    const orders = defineHttpSteps("orders", {
      responses: { placed: "Place Order" },
      functions: { nothing: () => absent },
      actions: {
        "I place an order": { request: "POST /orders", body: { a: "#(nothing())", b: 1 }, storeAs: "placed" },
      },
    });
    const root = defineSuite({ fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }), use: [orders] });
    const { steps } = buildEnv(root);
    await stepByExpr(steps, "I place an order").handler({});
    expect(requests[0]?.data).toEqual({ b: 1 });
  });

  it("a table row of #notpresent takes a key out of a function body, whose own texts are not markers", async () => {
    const { transport, requests } = mockTransport();
    const orders = defineHttpSteps("orders", {
      responses: { placed: "Place Order" },
      actions: {
        "I place an order": {
          request: "POST /orders",
          body: () => ({ extra: "old", note: "#null", keep: 1 }),
          table: { fills: "" },
          storeAs: "placed",
        },
      },
    });
    const root = defineSuite({ fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }), use: [orders] });
    const { steps } = buildEnv(root);
    const raw = {};
    setStepTable(raw, [
      ["extra", "#notpresent"],
      ["added", "#null"],
    ]);
    await stepByExpr(steps, "I place an order").handler(raw);
    clearStepTable(raw);
    expect(requests[0]?.data).toEqual({ note: "#null", keep: 1, added: null });
  });

  it("code that is handed the table (call, check, function mappings) gets a json cell decoded, and the body is unchanged", async () => {
    const { transport, requests } = mockTransport();
    const seen: Record<string, unknown> = {};
    const orders = defineHttpSteps("orders", {
      responses: { placed: "Place Order" },
      actions: {
        "I place an order": {
          request: "POST /orders",
          headers: (ctx) => {
            seen["headers"] = ctx.table;
            return { "x-seen": "yes" };
          },
          query: (ctx) => {
            seen["query"] = ctx.table;
            return {};
          },
          body: { quoted: "#(table.quoted)", bare: "#(table.bare)", gone: "#(table.gone)", plain: "#(table.plain)" },
          table: { types: { quoted: "json", bare: "json", gone: "json" } },
          storeAs: "placed",
        },
        "I call out": {
          call: async (ctx) => {
            seen["call"] = ctx.table;
            return (await (ctx as unknown as { http: { route(name: string): { post(): Promise<unknown> } } }).http.route("orders").post()) as never;
          },
          table: { types: { quoted: "json", bare: "json", gone: "json" } },
          storeAs: "placed",
        },
      },
      checks: {
        "the order is checked": {
          response: "placed",
          check: (_response, ctx) => {
            seen["check"] = ctx.table;
          },
          table: { types: { quoted: "json", bare: "json", gone: "json" } },
        },
      },
    });
    const root = defineSuite({ fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }), use: [orders] });
    const { steps } = buildEnv(root);
    const raw = {};
    const rows = [
      ["quoted", '"#null"'],
      ["bare", "#null"],
      ["gone", "#notpresent"],
      ["plain", "#null"],
    ];
    const decoded = { quoted: "#null", bare: null, plain: "#null" };

    setStepTable(raw, rows);
    await stepByExpr(steps, "I place an order").handler(raw);
    await stepByExpr(steps, "I call out").handler(raw);
    await stepByExpr(steps, "the order is checked").handler(raw);
    clearStepTable(raw);

    expect(seen["headers"]).toEqual(decoded);
    expect(seen["query"]).toEqual(decoded);
    expect(seen["call"]).toEqual(decoded);
    expect(seen["check"]).toEqual(decoded);
    // The request is what it was: `#(table.x)` placeholders read the markers once, in the request's final pass.
    expect(requests[0]?.data).toEqual({ quoted: "#null", bare: null, plain: null });
  });
});
