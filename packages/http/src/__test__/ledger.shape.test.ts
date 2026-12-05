import { describe, expect, it } from "vitest";

import {
  MAX_FIELD_DEPTH,
  MAX_FIELD_PATHS,
  MAX_OBJECT_KEYS,
  describeShape,
  looksLikeData,
} from "../ledger/shape";

const fieldsOf = (body: unknown) => describeShape(body)?.fields;

describe("describeShape", () => {
  it("lists nested objects as sorted path:type entries, containers included", () => {
    expect(
      fieldsOf({ data: { id: "a", total: 3, paid: true, note: null, tags: [] }, ok: true })
    ).toEqual([
      "data:object",
      "data.id:string",
      "data.note:null",
      "data.paid:boolean",
      "data.tags:array",
      "data.total:number",
      "ok:boolean",
    ]);
  });

  it("merges the elements of an array into one [] path, so a long list is as small as a short one", () => {
    const items = Array.from({ length: 500 }, (_, index) => ({ sku: `sku-${index}`, qty: index }));

    expect(describeShape({ data: { items } })).toEqual({
      fields: ["data:object", "data.items:array", "data.items[]:object", "data.items[].qty:number", "data.items[].sku:string"],
      truncated: 0,
    });
  });

  it("keeps every type an array of mixed elements has, and the fields of each kind of element", () => {
    expect(fieldsOf({ items: [{ sku: "a" }, { sku: 2, note: "x" }, "plain", null, [1]] })).toEqual([
      "items:array",
      "items[]:array",
      "items[]:null",
      "items[]:object",
      "items[]:string",
      "items[].note:string",
      "items[].sku:number",
      "items[].sku:string",
      "items[][]:number",
    ]);
  });

  it("describes a body that is an array", () => {
    expect(fieldsOf([{ id: 1 }, { id: 2, extra: true }])).toEqual(["[]:object", "[].extra:boolean", "[].id:number"]);
    expect(fieldsOf([])).toEqual([]);
  });

  it("gives an empty list for an empty object, which is still a JSON body", () => {
    expect(describeShape({})).toEqual({ fields: [], truncated: 0 });
  });

  it.each([
    ["plain text", "just text"],
    ["a number", 42],
    ["null", null],
    ["nothing", undefined],
    ["a buffer", Buffer.from("{}")],
    ["a stream", { pipe: () => undefined }],
  ])("gives nothing for %s", (_name, body) => {
    expect(describeShape(body)).toBeUndefined();
  });

  describe("maps whose keys may be data", () => {
    it("collapses an object keyed by emails and merges the values under *", () => {
      const body = {
        users: {
          "ana@example.test": { plan: "pro", seats: 3 },
          "ben@example.test": { plan: "free" },
        },
      };

      expect(fieldsOf(body)).toEqual(["users:object", "users.*:object", "users.*.plan:string", "users.*.seats:number"]);
    });

    it.each([
      ["order ids", { ord_123: { total: 1 }, ord_456: { total: 2 } }],
      ["numbers", { "1001": { total: 1 } }],
      ["a UUID", { "3f2b8c1e-aaaa-4bbb-8ccc-0123456789ab": { total: 1 } }],
      ["a UUID that starts with a letter", { "abcdef12-1234-4bbb-8ccc-0123456789ab": { total: 1 } }],
      ["a date", { "2026-12-05": { total: 1 } }],
      ["a key with a space", { "Ana Smith": { total: 1 } }],
      ["a very long key", { ["k".repeat(41)]: { total: 1 } }],
    ])("collapses an object keyed by %s", (_name, map) => {
      expect(fieldsOf({ data: map })).toEqual(["data:object", "data.*:object", "data.*.total:number"]);
    });

    it("collapses an object with more than the key limit even when every key is a plain name", () => {
      const wide = Object.fromEntries(Array.from({ length: MAX_OBJECT_KEYS + 1 }, (_, index) => [`name${String.fromCharCode(97 + (index % 26))}${String.fromCharCode(97 + Math.floor(index / 26))}`, 1]));
      const exact = Object.fromEntries(Array.from({ length: MAX_OBJECT_KEYS }, (_, index) => [`name${String.fromCharCode(97 + (index % 26))}${String.fromCharCode(97 + Math.floor(index / 26))}`, 1]));

      expect(fieldsOf(wide)).toEqual(["*:number"]);
      expect(fieldsOf(exact)).toHaveLength(MAX_OBJECT_KEYS);
    });

    it("keeps ordinary property names, including ones with digits and dashes", () => {
      expect(fieldsOf({ address2: "x", line1: "y", "x-trace-id": "z", $ref: "w", _links: {} })).toEqual([
        "$ref:string",
        "_links:object",
        "address2:string",
        "line1:string",
        "x-trace-id:string",
      ]);
    });

    it("never emits a key that has @, whitespace, a UUID, an email or a number in it", () => {
      const body = {
        a: { "ana@example.test": 1, "x y": 2 },
        b: { "42": 1 },
        c: { "3f2b8c1e-aaaa-4bbb-8ccc-0123456789ab": 1 },
        d: { ord_9001: 1 },
      };

      for (const entry of fieldsOf(body) ?? []) {
        expect(entry).not.toMatch(/@|\s|example|3f2b|9001|42/u);
      }
      expect(fieldsOf(body)).toEqual(["a:object", "a.*:number", "b:object", "b.*:number", "c:object", "c.*:number", "d:object", "d.*:number"]);
    });

    it("recognises data-looking keys", () => {
      expect(["ana@example.test", "ord_123", "2026-12-05", "9", "a.b"].every(looksLikeData)).toBe(true);
      expect(["id", "createdAt", "line1", "x-api-version", "$schema", "_id"].some(looksLikeData)).toBe(false);
    });
  });

  describe("caps", () => {
    it("stops at the depth limit and counts what it left out", () => {
      let body: unknown = { leaf: "x", other: 1 };
      for (let level = 0; level < MAX_FIELD_DEPTH + 3; level += 1) {
        body = { next: body };
      }

      const shape = describeShape(body);

      const levels = (shape?.fields ?? []).map((entry) => entry.split(":")[0]?.split(".").length ?? 0);
      expect(Math.max(...levels)).toBe(MAX_FIELD_DEPTH);
      expect(shape?.fields.some((entry) => entry.includes("leaf"))).toBe(false);
      expect(shape?.truncated).toBe(1);
    });

    it("keeps at most the path limit and counts the rest", () => {
      // 60 distinct paths per object, so the objects are maps only above the key limit: use arrays of objects.
      const body = {
        groups: Array.from({ length: 6 }, (_, group) =>
          Object.fromEntries(Array.from({ length: 45 }, (_, field) => [`g${String.fromCharCode(97 + group)}${String.fromCharCode(97 + (field % 26))}${String.fromCharCode(97 + Math.floor(field / 26))}`, field]))
        ),
      };

      const shape = describeShape(body);

      expect(shape?.fields).toHaveLength(MAX_FIELD_PATHS);
      expect(new Set(shape?.fields).size).toBe(MAX_FIELD_PATHS);
      // 2 containers + 270 distinct fields = 272 paths, 72 over the limit.
      expect(shape?.truncated).toBe(72);
    });

    it("looks at a bounded number of values in a huge body", () => {
      const body = { items: Array.from({ length: 50_000 }, (_, index) => ({ id: index })) };

      const shape = describeShape(body);

      expect(shape?.fields).toEqual(["items:array", "items[]:object", "items[].id:number"]);
      expect(shape?.truncated).toBeGreaterThan(0);
    });

    // An array of this many elements cost about 90 MB and 166 ms when every element got a tuple and a
    // path string up front. These tests count how many elements are read, so they do not depend on
    // the speed of the machine.
    const MILLION = 1_000_000;

    /** An array that counts the numeric indexes read from it. */
    const counting = (target: unknown[]) => {
      const reads = { count: 0 };
      const proxy = new Proxy(target, {
        get(object, key, receiver) {
          if (typeof key === "string" && /^\d+$/.test(key)) {
            reads.count += 1;
          }
          return Reflect.get(object, key, receiver);
        },
      });
      return { proxy, reads };
    };

    it("reads only as many elements of a huge array of objects as the visit budget allows, and counts the rest from its length", () => {
      const { proxy, reads } = counting(Array.from({ length: MILLION }, () => ({ id: 1 })));

      const shape = describeShape({ items: proxy });

      expect(shape?.fields).toEqual(["items:array", "items[]:object", "items[].id:number"]);
      expect(reads.count).toBeLessThanOrEqual(10_001);
      // Every element past the budget is counted without being read.
      expect(shape?.truncated).toBeGreaterThan(MILLION - 10_100);
      expect(shape?.truncated).toBeLessThanOrEqual(MILLION);
    });

    it("walks a huge array of one primitive type without building anything per element", () => {
      const shape = describeShape({ values: new Array(MILLION).fill(0) });

      expect(shape).toEqual({ fields: ["values:array", "values[]:number"], truncated: 0 });
    });

    it("keeps a type that first appears late in a huge array of primitives", () => {
      const values: unknown[] = new Array(MILLION).fill("a");
      values[MILLION - 1] = null;

      expect(fieldsOf({ values })).toEqual(["values:array", "values[]:null", "values[]:string"]);
    });

    it("treats the holes of a sparse array as nothing", () => {
      expect(describeShape({ values: new Array(MILLION) })).toEqual({
        fields: ["values:array"],
        truncated: 0,
      });
    });

    it("stops at the budget for a map with a huge number of keys, and counts the keys it left out", () => {
      const map: Record<string, unknown> = {};
      for (let index = 0; index < 100_000; index += 1) {
        map[`user${index}@example.test`] = { active: true };
      }

      const shape = describeShape(map);

      expect(shape?.fields).toEqual(["*:object", "*.active:boolean"]);
      expect(shape?.truncated).toBeGreaterThan(89_000);
      expect(shape?.truncated).toBeLessThanOrEqual(100_000);
    });

    it("counts the elements of an array cut off by the depth limit without reading them", () => {
      let deep: unknown = new Array(MILLION).fill(0);
      for (let level = 0; level < MAX_FIELD_DEPTH; level += 1) {
        deep = { next: deep };
      }

      const shape = describeShape(deep);

      expect(shape?.truncated).toBe(MILLION);
    });
  });

  it("never holds a value, and keeps nothing of the body", () => {
    const body = {
      user: { name: "Ana Smith", email: "ana@example.test", token: "token-value-7731" },
      list: ["secret-element-1", 987654321],
      byEmail: { "ana@example.test": "key-as-value-4410" },
    };

    const shape = describeShape(body);
    const text = JSON.stringify(shape);

    for (const value of ["Ana", "example", "token-value", "secret-element", "987654321", "key-as-value"]) {
      expect(text).not.toContain(value);
    }
    expect(shape?.fields).toContain("user.token:string");
    body.user.name = "changed";
    expect(JSON.stringify(describeShape(body))).toBe(text);
  });
});
