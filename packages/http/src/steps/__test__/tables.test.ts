import { describe, expect, it } from "vitest";
import { applyTableToBody, extractRawTable, parseStepTable, tableForMatchers } from "../tables";
import { finishRequestValue } from "../templates";

describe("steps data table conversion and merging", () => {
  it("keeps untyped cells as strings and converts typed columns strictly", () => {
    const parsed = parseStepTable(
      [
        ["size", "12oz"],
        ["shots", "2"],
        ["iced", "false"],
        ["price", "4.5"],
        ["meta", '{"decaf":true}'],
        ["drink", "Flat White"],
      ],
      {
        stepLabel: "I place an order",
        fields: { drink: "name" },
        config: {
          types: {
            shots: "int",
            iced: "boolean",
            price: "float",
            meta: "json",
          },
        },
      }
    );

    expect(parsed).toEqual({
      size: "12oz",
      shots: 2,
      iced: false,
      price: 4.5,
      meta: { decaf: true },
      name: "Flat White",
    });

    // Rejects invalid integer cell with AM4505 (no guessing)
    expect(() =>
      parseStepTable([["shots", "two"]], {
        stepLabel: "I place an order",
        config: { types: { shots: "int" } },
      })
    ).toThrowError(/AM4505.*column "shots" expects int, got "two"/);
  });

  it("parses header rows tables and custom parameterTypes", () => {
    const rows = parseStepTable(
      [
        ["drink", "quantity"],
        ["latte", "2"],
        ["espresso", "1"],
      ],
      {
        stepLabel: "I order items",
        config: {
          shape: "rows",
          types: { drink: "drink", quantity: "int" },
        },
        parameterTypes: [
          {
            name: "drink",
            regexp: [/(latte|espresso)/],
            transformer: (val: string) => val.toUpperCase(),
          },
        ],
      }
    );

    expect(rows).toEqual([
      { drink: "LATTE", quantity: 2 },
      { drink: "ESPRESSO", quantity: 1 },
    ]);

    expect(() =>
      parseStepTable(
        [
          ["drink"],
          ["tea"],
        ],
        {
          stepLabel: "I order items",
          config: { shape: "rows", types: { drink: "drink" } },
          parameterTypes: [{ name: "drink", regexp: [/(latte|espresso)/], transformer: (v) => v }],
        }
      )
    ).toThrowError(/AM4505/);
  });

  it("deep-merges parsed tables into nested fills targets immutably and handles edge cases", () => {
    const base = { items: [{ name: "Flat White", size: "12oz" }] };
    const merged = applyTableToBody(base, { shots: 2 }, "items[0]");
    expect(merged).toEqual({ items: [{ name: "Flat White", size: "12oz", shots: 2 }] });
    expect((base.items[0] as { shots?: number }).shots).toBeUndefined();
    expect(applyTableToBody(undefined, { a: 1 })).toEqual({ a: 1 });
    expect(applyTableToBody({ items: [{ a: 1 }] }, { items: [{ b: 2 }] })).toEqual({ items: [{ a: 1, b: 2 }] });

    expect(extractRawTable([["k", "v"]])).toEqual([["k", "v"]]);
    expect(extractRawTable({ raw: () => [["a", "1"]] })).toEqual([["a", "1"]]);
    expect(extractRawTable({ rows: [["b", "2"]] })).toEqual([["b", "2"]]);
    expect(extractRawTable(undefined)).toBeUndefined();

    expect(parseStepTable([], { stepLabel: "empty" })).toEqual({});
    expect(parseStepTable([], { stepLabel: "empty", config: { shape: "rows" } })).toEqual([]);
    expect(() => parseStepTable([["only-one"]], { stepLabel: "bad", config: { shape: "keyValue" } })).toThrowError(/AM4505/);
    expect(() =>
      parseStepTable([["price", "nan"]], { stepLabel: "bad", config: { types: { price: "float" } } })
    ).toThrowError(/AM4505/);
    expect(() =>
      parseStepTable([["ok", "yes"]], { stepLabel: "bad", config: { types: { ok: "boolean" } } })
    ).toThrowError(/AM4505/);
    expect(() =>
      parseStepTable([["meta", "{bad"]], { stepLabel: "bad", config: { types: { meta: "json" } } })
    ).toThrowError(/AM4505/);
    expect(() =>
      parseStepTable([["x", "v"]], { stepLabel: "bad", config: { types: { x: "unknownType" } } })
    ).toThrowError(/AM4505/);
  });

  it("reads a json column by the one cell rule: JSON values, #null, #notpresent, else the text", () => {
    const read = (cell: string) =>
      finishRequestValue(parseStepTable([["meta", cell]], { stepLabel: "json", config: { types: { meta: "json" } } }));
    expect(read("latte")).toEqual({ meta: "latte" });
    expect(read("12oz")).toEqual({ meta: "12oz" });
    expect(read("2")).toEqual({ meta: 2 });
    expect(read('"2"')).toEqual({ meta: "2" });
    expect(read("#null")).toEqual({ meta: null });
    expect(read("#notpresent")).toEqual({});
    expect(read('{"decaf":true}')).toEqual({ meta: { decaf: true } });
    expect(() => read("{bad")).toThrowError(/AM4505.*column "meta"/s);
    expect(() => read('"bad')).toThrowError(/AM4505/);
    expect(() => read('"a"b"')).toThrowError(/AM4505/);
  });

  it("a quoted marker in a json column is the text, after the request is finished", () => {
    const read = (cell: string) =>
      finishRequestValue(parseStepTable([["meta", cell]], { stepLabel: "json", config: { types: { meta: "json" } } }));
    expect(read('"#null"')).toEqual({ meta: "#null" });
    expect(read("\\#null")).toEqual({ meta: "#null" });
    expect(read("#notpresent")).toEqual({});
  });

  it("reads a marker in a json cell once: escapes inside an object or an array stay the text", () => {
    const read = (cell: string) =>
      finishRequestValue(parseStepTable([["meta", cell]], { stepLabel: "json", config: { types: { meta: "json" } } }));
    expect(read('{"literal":"\\\\#null","retained":"\\\\#notpresent","gone":"#notpresent","nothing":"#null"}')).toEqual({
      meta: { literal: "#null", retained: "#notpresent", nothing: null },
    });
    expect(read('["\\\\#null","#notpresent"]')).toEqual({ meta: ["#null"] });
    expect(read("\\#null")).toEqual({ meta: "#null" });
    expect(read('"#null"')).toEqual({ meta: "#null" });
  });

  it("a json cell whose quoted string starts with a backslash arrives unchanged, as in a tableOf column", () => {
    const read = (cell: string) =>
      finishRequestValue(parseStepTable([["meta", cell]], { stepLabel: "json", config: { types: { meta: "json" } } }));
    for (const text of ["#null", "#notpresent", "\\#null", "\\#notpresent", "\\\\#null"]) {
      expect(read(JSON.stringify(text))).toEqual({ meta: text });
    }
  });

  it("resolves a column type's value with the step's world, after its transformer", async () => {
    const parameterTypes = [
      {
        name: "order",
        regexp: [/\w+/],
        transformer: (nickname: string) => nickname,
        resolve: (nickname: unknown, world: unknown) => (world as { orders: Map<string, number> }).orders.get(nickname as string),
      },
      { name: "guest", regexp: [/\w+/], transformer: async (name: string) => name.toUpperCase(), resolve: async (name: unknown) => `${String(name)}!` },
    ];
    const rows = await parseStepTable(
      [["order", "guest"], ["latte", "nia"]],
      { stepLabel: "I refund", config: { shape: "rows", types: { order: "order", guest: "guest" } }, parameterTypes, world: { orders: new Map([["latte", 7]]) } }
    );

    expect(rows).toEqual([{ order: 7, guest: "NIA!" }]);
  });

  it("names the column when resolve rejects", async () => {
    const parameterTypes = [
      {
        name: "order",
        regexp: [/\w+/],
        transformer: (nickname: string) => nickname,
        resolve: async (nickname: unknown) => {
          throw new Error(`no order ${String(nickname)}`);
        },
      },
    ];

    await expect(
      Promise.resolve(parseStepTable([["order", "latte"]], { stepLabel: "I refund", config: { types: { order: "order" } }, parameterTypes }))
    ).rejects.toThrow(/AM4505.*column "order" converter \{order\} failed on "latte": no order latte/u);
  });

  it("runs a custom column type once for each cell it reads", () => {
    let calls = 0;
    const parameterTypes = [{ name: "shots", regexp: [/\d+/], transformer: (text: string) => { calls += 1; return Number(text); } }];
    parseStepTable(
      [["a", "1"], ["b", "2"]],
      { stepLabel: "count", config: { types: { a: "shots", b: "shots" } }, parameterTypes }
    );
    expect(calls).toBe(2);
  });

  it("hands a check's matchers the words a cell was written with, and a text that looks like one as the text", () => {
    const table = parseStepTable(
      [["note", "#null"], ["extra", "#notpresent"], ["label", "\\#null"], ["quoted", '"#null"'], ["colour", "#fff"], ["deep", '{"a":"#null"}']],
      { stepLabel: "matchers", config: { types: { quoted: "json", deep: "json" } } }
    );
    expect(tableForMatchers(table)).toEqual({
      note: "#null",
      extra: "#notpresent",
      label: "\\#null",
      quoted: "\\#null",
      colour: "#fff",
      deep: { a: "#null" },
    });
  });
});
