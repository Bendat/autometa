import { DiagnosticError } from "@autometa/errors";
import { describe, expect, it, vi } from "vitest";

import {
  absent,
  checkTableHeader,
  defineDocStringType,
  defineTableType,
  docStringOf,
  getDocStringSpec,
  getTableSpec,
  resolveDocString,
  resolveTable,
  StepDataCancelledError,
  StepDataDefinitionError,
  StepDataError,
  tableOf,
  type CellTypeResolver,
  type StandardSchemaV1,
} from "../index";

/** A schema for tests: `check` returns the output, or throws the message as an issue. */
function schemaOf<Output>(
  check: (value: unknown) => Output,
  options: { readonly async?: boolean } = {}
): StandardSchemaV1<unknown, Output> {
  return {
    "~standard": {
      version: 1,
      vendor: "test",
      validate: (value: unknown) => {
        let result:
          | { readonly value: Output }
          | { readonly issues: { readonly message: string }[] };
        try {
          result = { value: check(value) };
        } catch (error) {
          result = { issues: [{ message: (error as Error).message }] };
        }
        return options.async === true ? Promise.resolve(result) : result;
      },
    },
  };
}

// The executor builds these from the runner's parameter types. These stand in for it.
const cellTypes: CellTypeResolver = (type) => {
  const name = typeof type === "string" ? type : type.name;
  const label = `{${name}}`;
  const whole = (pattern: RegExp, convert: (text: string) => unknown) => ({
    label,
    parse: (cell: string) =>
      pattern.test(cell) ? { matched: true as const, value: convert(cell) } : { matched: false as const },
  });
  switch (name) {
    case "string":
    case "":
      return whole(/^[\s\S]*$/, (text) => text);
    case "word":
      return whole(/^\S+$/, (text) => text);
    case "int":
      return whole(/^-?\d+$/, Number);
    case "float":
      return whole(/^-?\d+(\.\d+)?$/, Number);
    case "drinkSize":
      return whole(/^(S|M|L)$/, (text) => text);
    case "blankable":
      return whole(/^.*$/, (text) => (text === "" ? undefined : text));
    case "explodes":
      return {
        label,
        parse: () => {
          throw new Error("kaboom");
        },
      };
    default:
      return undefined;
  }
};

const context = { world: { name: "the world" }, cellTypes };

async function read(spec: unknown, raw: string[][] | undefined, options: { transpose?: boolean } = {}) {
  return resolveTable(spec, raw, { ...context, ...options });
}

async function failureOf(promise: Promise<unknown>): Promise<StepDataError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(StepDataError);
    return error as StepDataError;
  }
  throw new Error("expected the call to throw");
}

const ORDERS = [
  ["drink", "size", "shots"],
  ["Flat White", "M", "2"],
  ["Latte", "L", "1"],
];

describe("tableOf (DT4, DT5)", () => {
  it("types hashes(), column(name) and hashesBy(name) from the spec", async () => {
    const table = await read(tableOf({ drink: "string", size: "drinkSize", shots: "int" }), ORDERS);
    expect(table?.hashes()).toEqual([
      { drink: "Flat White", size: "M", shots: 2 },
      { drink: "Latte", size: "L", shots: 1 },
    ]);
    expect((table as { column(name: string): unknown[] }).column("shots")).toEqual([2, 1]);
    expect((table as { hashesBy(name: string): unknown }).hashesBy("drink")).toEqual({
      "Flat White": { drink: "Flat White", size: "M", shots: 2 },
      Latte: { drink: "Latte", size: "L", shots: 1 },
    });
  });

  it("keeps the grid accessors as the strings the feature wrote", async () => {
    const table = await read(tableOf({ drink: "string", size: "drinkSize", shots: "int" }), ORDERS);
    expect(table?.raw()).toEqual(ORDERS);
    expect(table?.cell(1, 2)).toBe("2");
    expect(table?.row(2)).toEqual(["Latte", "L", "1"]);
    expect(table?.column(2)).toEqual(["shots", "2", "1"]);
    expect(table?.height).toBe(3);
    expect(table?.subTable(1, 0).raw()).toEqual([ORDERS[1], ORDERS[2]]);
  });

  it("returns copies, so a handler cannot change the table", async () => {
    const table = await read(tableOf({ drink: "string" }), [["drink"], ["Latte"]]);
    (table?.hashes()[0] as { drink: string }).drink = "changed";
    expect(table?.hashes()).toEqual([{ drink: "Latte" }]);
  });

  it("matches a header as written or in camelCase", async () => {
    const table = await read(
      tableOf({ reportsTo: "string", firstName: "string" }),
      [["Reports To", "first name"], ["Sam", "Kit"]]
    );
    expect(table?.hashes()).toEqual([{ reportsTo: "Sam", firstName: "Kit" }]);

    const exact = await read(tableOf({ reportsTo: "string" }), [["reportsTo"], ["Sam"]]);
    expect(exact?.hashes()).toEqual([{ reportsTo: "Sam" }]);
  });

  it("lets a column name its header", async () => {
    const table = await read(
      tableOf({ manager: { type: "string", header: "Reports To" } }),
      [["Reports To"], ["Sam"]]
    );
    expect(table?.hashes()).toEqual([{ manager: "Sam" }]);
  });

  it("reads a table of strings with tableOf()", async () => {
    const table = await read(tableOf(), ORDERS);
    expect(table?.hashes()).toEqual([
      { drink: "Flat White", size: "M", shots: "2" },
      { drink: "Latte", size: "L", shots: "1" },
    ]);
  });

  it("reads a parameter type given as a value by its name", async () => {
    const drinkSize = { name: "drinkSize", pattern: /S|M|L/ };
    const table = await read(tableOf({ size: drinkSize }), [["size"], ["M"]]);
    expect(table?.hashes()).toEqual([{ size: "M" }]);
  });

  it("reports a missing column, naming what the step declares and what the table has", async () => {
    const error = await failureOf(
      read(tableOf({ drink: "string", shots: "int" }, { extraColumns: "ignore" }), [["drink"], ["Latte"]])
    );
    expect(error.code).toBe("AM2303");
    expect(error.message).toContain("AM2303: Column 'shots' is missing");
    expect(error.message).toContain("'drink', 'shots'");
  });

  it("reports an unexpected column with a did-you-mean", async () => {
    const error = await failureOf(
      read(tableOf({ drink: "string", shots: "int" }), [["drink", "shot"], ["Latte", "1"]])
    );
    expect(error.message).toContain("AM2303");
    expect(error.message).toContain("AM2304");
    expect(error.message).toContain("Did you mean 'shots' for 'shot'?");
    expect(error.message).toContain("Did you mean 'shots'?");
  });

  it("allows extra columns when asked", async () => {
    const table = await read(
      tableOf({ drink: "string" }, { extraColumns: "ignore" }),
      [["drink", "ticket"], ["Latte", "TCK-1"]]
    );
    expect(table?.hashes()).toEqual([{ drink: "Latte" }]);
  });

  it("lets an optional column be absent", async () => {
    const table = await read(
      tableOf({ drink: "string", notes: { type: "string", optional: true } }),
      [["drink"], ["Latte"]]
    );
    expect(table?.hashes()).toEqual([{ drink: "Latte", notes: undefined }]);
  });

  it("rejects two headers that read as the same column", async () => {
    const error = await failureOf(
      read(tableOf({ reportsTo: "string" }), [["Reports To", "reports to"], ["a", "b"]])
    );
    expect(error.code).toBe("AM2312");
    expect(error.message).toContain("'Reports To', 'reports to'");
  });

  it("fails with AM2301 when a required table is missing, and gives undefined when optional", async () => {
    const spec = tableOf({ drink: "string" });
    const error = await failureOf(read(spec, undefined));
    expect(error.code).toBe("AM2301");
    expect(error.message).toContain("tableOf(...).optional()");
    expect(await read(spec.optional(), undefined)).toBeUndefined();
    expect((await read(spec.optional(), [["drink"], ["Latte"]]))?.hashes()).toEqual([{ drink: "Latte" }]);
  });

  it("names every cell that does not fit, with its row, column and type", async () => {
    const error = await failureOf(
      read(tableOf({ drink: "string", size: "drinkSize", shots: "int" }), [
        ["drink", "size", "shots"],
        ["Latte", "XL", "1"],
        ["Mocha", "S", "two"],
      ])
    );
    expect(error.code).toBe("AM2305");
    expect(error.message).toContain("Cell 'XL' in column 'size' (row 1) does not match {drinkSize}");
    expect(error.message).toContain("Cell 'two' in column 'shots' (row 2) does not match {int}");
  });

  it("reports an unknown parameter type at run time", async () => {
    const error = await failureOf(read(tableOf({ size: "nope" } as never), [["size"], ["M"]]));
    expect(error.code).toBe("AM2305");
    expect(error.message).toContain("Unknown parameter type {nope} in column 'size'");
  });

  it("reports a transformer that throws as AM3301, keeping the cause", async () => {
    const error = await failureOf(read(tableOf({ n: "explodes" } as never), [["n"], ["1"]]));
    expect(error.code).toBe("AM3301");
    expect(error.message).toContain("the {explodes} transformer failed: kaboom");
    expect((error.cause as Error).message).toBe("kaboom");
  });

  it("rejects a bad column definition when the spec is written", () => {
    expect(() => tableOf({ n: 3 } as never)).toThrow(/Column 'n': expected a parameter-type name/);
    expect(() => tableOf({ n: { type: 3 } } as never)).toThrow(/type must be a parameter-type name/);
    expect(() => tableOf({ n: "int" }, { extraColumns: 3 } as never)).toThrow(/extraColumns/);
  });

  it("hashesBy refuses a duplicate key and an unknown column", async () => {
    const table = (await read(tableOf({ drink: "string", n: "int" }), [
      ["drink", "n"],
      ["Latte", "1"],
      ["Latte", "2"],
    ])) as unknown as { hashesBy(name: string): unknown };
    expect(() => table.hashesBy("drink")).toThrow(/the key "Latte" appears in rows 1 and 2/);
    expect(() => table.hashesBy("size")).toThrow(/this table has no column "size"/);
  });

  it("reads a column typed by a callable Standard Schema as a schema (ArkType types are callable)", async () => {
    const plain = schemaOf((value) => {
      const text = String(value);
      if (!/^\d+$/.test(text)) {
        throw new Error("expected digits");
      }
      return Number(text);
    });
    // a function that carries `~standard`, named like a parameter type would not be
    const callable = Object.assign((input: unknown) => input, {
      "~standard": plain["~standard"],
    });
    const spec = tableOf({ drink: "string", shots: callable });
    const table = await read(spec, [["drink", "shots"], ["Latte", "3"]]);
    expect(table?.hashes()).toEqual([{ drink: "Latte", shots: 3 }]);
    const error = await failureOf(read(spec, [["drink", "shots"], ["Latte", "x"]]));
    expect(error.code).toBe("AM2307");
    expect(error.message).toContain("expected digits");
  });

  it("keeps asInstances on the raw rows: strings, and headerMap keyed by the original headers", async () => {
    class Line {
      item = "";
      count: unknown = "";
    }
    const table = (await read(tableOf({ Item: "string", Qty: "int" }), [
      ["Item", "Qty"],
      ["Beans", "12"],
    ])) as unknown as {
      hashes(): unknown;
      asInstances(type: new () => Line, options?: { headerMap?: Record<string, string> }): Line[];
    };
    // hashes() is typed: Qty is a number ...
    expect(table.hashes()).toEqual([{ Item: "Beans", Qty: 12 }]);
    // ... but asInstances reads the grid: a string, and the headerMap entries still apply
    const [line] = table.asInstances(Line, { headerMap: { Item: "item", Qty: "count" } });
    expect(line).toEqual({ item: "Beans", count: "12" });
    const [byDefault] = table.asInstances(Line, {});
    expect(byDefault).toMatchObject({ item: "Beans", qty: "12" });
  });

  it("keeps asInstances raw when a header is matched through its alias", async () => {
    class Line {
      "Reports To" = "";
      reportsTo = "";
    }
    const table = (await read(
      tableOf({ reportsTo: { type: "string", header: "Reports To" }, n: "int" }),
      [["Reports To", "n"], ["Sam", "2"]]
    )) as unknown as {
      asInstances(type: new () => Line, options?: { headerMap?: Record<string, string> }): Line[];
    };
    const [line] = table.asInstances(Line, { headerMap: { "Reports To": "reportsTo" } });
    expect(line?.reportsTo).toBe("Sam");
  });

  it("delegates numeric positions of hashesBy and column to the grid", async () => {
    const table = (await read(tableOf({ drink: "string", size: "drinkSize" }), [
      ["drink", "size"],
      ["Latte", "L"],
    ])) as unknown as { hashesBy(index?: number): unknown; column(index: number): unknown };
    expect(table.hashesBy(0)).toEqual({ Latte: { drink: "Latte", size: "L" } });
    expect(table.column(1)).toEqual(["size", "L"]);
  });
});

describe("tableOf.schema (DT7)", () => {
  const Row = schemaOf((value) => {
    const row = value as { drink: string; shots: string };
    if (Number.isNaN(Number(row.shots))) {
      throw new Error("shots must be a number");
    }
    return { drink: row.drink, shots: Number(row.shots) };
  });

  it("validates each row and returns the schema's output", async () => {
    const table = await read(tableOf.schema(Row), [["drink", "shots"], ["Latte", "3"]]);
    expect(table?.hashes()).toEqual([{ drink: "Latte", shots: 3 }]);
  });

  it("names the row the schema rejects", async () => {
    const error = await failureOf(
      read(tableOf.schema(Row), [["drink", "shots"], ["Latte", "3"], ["Mocha", "x"]])
    );
    expect(error.code).toBe("AM2307");
    expect(error.message).toContain("Row 2 does not match the row schema: shots must be a number");
  });

  it("camel-cases headers that are not plain words, and honours the headers option", async () => {
    const seen: unknown[] = [];
    const Spy = schemaOf((value) => {
      seen.push(value);
      return value;
    });
    await read(tableOf.schema(Spy, { headers: { Item: "name" } }), [["Item", "Reports To", "qty"], ["a", "b", "c"]]);
    expect(seen).toEqual([{ name: "a", reportsTo: "b", qty: "c" }]);
  });

  it("reads columns from the schema's output when it renames or adds properties", async () => {
    const Renaming = schemaOf((value) => {
      const row = value as { item: string; qty: string };
      return { item: row.item, count: Number(row.qty), label: `${row.qty}x ${row.item}` };
    });
    const table = (await read(tableOf.schema(Renaming), [
      ["item", "qty"],
      ["Latte", "2"],
      ["Mocha", "1"],
    ])) as unknown as {
      column(key: string): unknown;
      hashesBy(key: string): unknown;
    };
    expect(table.column("count")).toEqual([2, 1]);
    expect(table.column("label")).toEqual(["2x Latte", "1x Mocha"]);
    // a property the schema kept is a column too
    expect(table.column("item")).toEqual(["Latte", "Mocha"]);
    expect(table.hashesBy("count")).toEqual({
      "2": { item: "Latte", count: 2, label: "2x Latte" },
      "1": { item: "Mocha", count: 1, label: "1x Mocha" },
    });
    // "qty" was only an input header: the schema did not produce it
    expect(() => table.hashesBy("qty")).toThrow(/no column "qty"\. Its columns are: "item", "count", "label"/);
  });

  it("rejects an asynchronous schema", async () => {
    const error = await failureOf(
      read(tableOf.schema(schemaOf((value) => value, { async: true })), [["drink"], ["Latte"]])
    );
    expect(error.code).toBe("AM2308");
  });

  it("rejects a value that is not a Standard Schema", () => {
    expect(() => tableOf.schema({} as never)).toThrow(/needs a Standard Schema/);
  });
});

describe("a schema as a column type (DT5)", () => {
  const Money = schemaOf((value) => {
    const match = /^(\d+) (GBP|EUR)$/.exec(String(value));
    if (!match) {
      throw new Error("expected an amount and a currency");
    }
    return { amount: Number(match[1]), currency: match[2] as string };
  });

  it("converts the cell through the schema", async () => {
    const table = await read(tableOf({ salary: Money }), [["salary"], ["10 GBP"]]);
    expect(table?.hashes()).toEqual([{ salary: { amount: 10, currency: "GBP" } }]);
  });

  it("names the cell the schema rejects", async () => {
    const error = await failureOf(read(tableOf({ salary: Money }), [["salary"], ["lots"]]));
    expect(error.code).toBe("AM2307");
    expect(error.message).toContain("Cell 'lots' in column 'salary' (row 1) does not match its schema");
  });

  it("hands an empty cell to the schema, which decides", async () => {
    const error = await failureOf(read(tableOf({ salary: Money }), [["salary"], [""]]));
    expect(error.code).toBe("AM2307");
  });
});

describe("transpose (DT8)", () => {
  const VERTICAL = [["size", "M"], ["shots", "2"]];

  it("reads a vertical table through the same spec", async () => {
    const table = await read(tableOf({ size: "drinkSize", shots: "int" }), VERTICAL, { transpose: true });
    expect(table?.hashes()).toEqual([{ size: "M", shots: 2 }]);
    expect(table?.raw()).toEqual([["size", "shots"], ["M", "2"]]);
  });

  it("gives one record per value column", async () => {
    const table = await read(tableOf({ size: "drinkSize", shots: "int" }), [["size", "M", "L"], ["shots", "2", "1"]], {
      transpose: true,
    });
    expect(table?.hashes()).toEqual([
      { size: "M", shots: 2 },
      { size: "L", shots: 1 },
    ]);
  });

  it("says the table was transposed when a cell does not fit", async () => {
    const error = await failureOf(
      read(tableOf({ size: "drinkSize", shots: "int" }), [["size", "XL"], ["shots", "2"]], { transpose: true })
    );
    expect(error.message).toContain("(row 1, after transposing)");
  });
});

describe("empty cells (DT9)", () => {
  it("keeps an empty cell as an empty string in an untyped table and a string column", async () => {
    expect((await read(tableOf(), [["a", "b"], ["x", ""]]))?.hashes()).toEqual([{ a: "x", b: "" }]);
    const table = await read(tableOf({ a: "string", b: "string", c: "word", d: "" }), [
      ["a", "b", "c", "d"],
      ["x", "", "", ""],
    ]);
    expect(table?.hashes()).toEqual([{ a: "x", b: "", c: "", d: "" }]);
  });

  it("is an error naming the cell in any other required typed column", async () => {
    const error = await failureOf(read(tableOf({ shots: "int" }), [["shots"], ["1"], [""]]));
    expect(error.code).toBe("AM2306");
    expect(error.message).toContain("Cell '' in column 'shots' (row 2) is empty, and the column is required");
    expect(error.message).toContain('shots: { type: "int", optional: true }');
  });

  it("is undefined when the column is optional, including an optional string", async () => {
    const table = await read(
      tableOf({
        shots: { type: "int", optional: true },
        notes: { type: "string", optional: true },
      }),
      [["shots", "notes"], ["", ""], ["2", "hi"]]
    );
    expect(table?.hashes()).toEqual([
      { shots: undefined, notes: undefined },
      { shots: 2, notes: "hi" },
    ]);
  });

  it("still checks a non-empty cell of an optional column", async () => {
    const error = await failureOf(
      read(tableOf({ shots: { type: "int", optional: true } }), [["shots"], ["many"]])
    );
    expect(error.code).toBe("AM2305");
  });

  it("lets a parameter type that accepts an empty cell decide (a blank token)", async () => {
    const table = await read(tableOf({ nickname: "blankable" } as never), [["nickname"], [""], ["Lou"]]);
    expect(table?.hashes()).toEqual([{ nickname: undefined }, { nickname: "Lou" }]);
  });
});

describe("defineTableType (DT6)", () => {
  class OrderLine {
    constructor(
      readonly drink: string,
      readonly shots: number
    ) {}
  }

  it("entry: converts each row, with the world as this", async () => {
    const seen: unknown[] = [];
    const orderLine = defineTableType({
      name: "orderLine",
      columns: { drink: "string", shots: "int" },
      entry(row) {
        seen.push(this);
        return new OrderLine(row.drink, row.shots);
      },
    });
    const table = (await read(orderLine, ORDERS.map((row) => [row[0] as string, row[2] as string]))) as unknown as {
      value: OrderLine[];
      hashes(): unknown[];
    };
    expect(table.value).toEqual([new OrderLine("Flat White", 2), new OrderLine("Latte", 1)]);
    expect(table.value[0]).toBeInstanceOf(OrderLine);
    expect(table.hashes()).toEqual([
      { drink: "Flat White", shots: 2 },
      { drink: "Latte", shots: 1 },
    ]);
    expect(seen[0]).toBe(context.world);
  });

  it("entry: awaits an async converter in row order", async () => {
    const order: number[] = [];
    const slow = defineTableType({
      name: "slow",
      columns: { n: "int" },
      entry: async (row) => {
        await new Promise((resolve) => setTimeout(resolve, row.n === 1 ? 10 : 0));
        order.push(row.n);
        return row.n * 2;
      },
    });
    const table = (await read(slow, [["n"], ["1"], ["2"]])) as unknown as { value: number[] };
    expect(table.value).toEqual([2, 4]);
    expect(order).toEqual([1, 2]);
  });

  it("row: converts every row of a headerless table", async () => {
    const point = defineTableType({
      name: "point",
      row: ([lat, lon]) => ({ lat: Number(lat), lon: Number(lon) }),
    });
    const table = (await read(point, [["51.5", "-0.12"], ["48.8", "2.35"]])) as unknown as { value: unknown };
    expect(table.value).toEqual([
      { lat: 51.5, lon: -0.12 },
      { lat: 48.8, lon: 2.35 },
    ]);
  });

  it("table: converts the whole table, transposed first when asked", async () => {
    const options = defineTableType({ name: "options", table: (t) => t.hashes()[0] });
    const table = (await read(options, [["size", "M"], ["shots", "2"]], { transpose: true })) as unknown as {
      value: unknown;
    };
    expect(table.value).toEqual({ size: "M", shots: "2" });
  });

  it("names the type and row when a converter throws (AM3302)", async () => {
    const picky = defineTableType({
      name: "picky",
      columns: { n: "int" },
      entry: (row) => {
        if (row.n > 1) {
          throw new Error("too many");
        }
        return row.n;
      },
    });
    const error = await failureOf(read(picky, [["n"], ["1"], ["2"]]));
    expect(error.code).toBe("AM3302");
    expect(error.message).toContain("The table type 'picky' failed to convert row 2: too many");
    expect(error.message).toContain("AM3302");
  });

  it("checks its columns like tableOf does", async () => {
    const strict = defineTableType({ name: "strict", columns: { n: "int" }, entry: (row) => row.n });
    const error = await failureOf(read(strict, [["m"], ["1"]]));
    expect(error.message).toContain("AM2303");
  });

  it("is optional on request, and required otherwise", async () => {
    const t = defineTableType({ name: "t", table: (table) => table.height });
    expect((await failureOf(read(t, undefined))).message).toContain("(t)");
    expect(await read(t.optional(), undefined)).toBeUndefined();
  });

  it("rejects a definition with no converter, or with two", () => {
    expect(() => defineTableType({ name: "none" } as never)).toThrow(/exactly one of entry/);
    expect(() =>
      defineTableType({ name: "two", row: () => 1, table: () => 2 } as never)
    ).toThrow(/exactly one of entry/);
    expect(() => defineTableType({ name: "", row: () => 1 })).toThrow(/non-empty name/);
    expect(() => defineTableType({ name: "e", entry: () => 1 } as never)).toThrow(/needs the columns/);
  });
});

describe("docStringOf (DT12)", () => {
  const world = {};

  it("gives content and contentType", async () => {
    const doc = await resolveDocString(docStringOf(), { content: "hello", contentType: "text" }, { world });
    expect(doc).toEqual({ content: "hello", contentType: "text" });
    const bare = await resolveDocString(docStringOf(), { content: "hello" }, { world });
    expect(bare).toEqual({ content: "hello", contentType: undefined });
  });

  it("accepts a doc string with no content type when one is declared, and checks one that is given", async () => {
    const xml = docStringOf({ contentType: "xml" });
    expect(await resolveDocString(xml, { content: "<a/>" }, { world })).toEqual({
      content: "<a/>",
      contentType: undefined,
    });
    expect(await resolveDocString(xml, { content: "<a/>", contentType: "application/xml" }, { world })).toBeDefined();
    const error = await resolveDocString(xml, { content: "{}", contentType: "json" }, { world }).catch(
      (caught: unknown) => caught as StepDataError
    );
    expect((error as StepDataError).code).toBe("AM2310");
    expect((error as StepDataError).message).toContain('"json", but the step expects "xml"');
  });

  it("parses JSON with docStringOf.json()", async () => {
    const doc = await resolveDocString(
      docStringOf.json(),
      { content: '{ "a": [1, 2] }', contentType: "json" },
      { world }
    );
    expect(doc).toEqual({ content: '{ "a": [1, 2] }', contentType: "json", value: { a: [1, 2] } });
  });

  it("treats application/json and +json as json", async () => {
    for (const contentType of ["json", "application/json", "application/problem+json; charset=utf-8"]) {
      expect(await resolveDocString(docStringOf.json(), { content: "1", contentType }, { world })).toMatchObject({
        value: 1,
      });
    }
  });

  it("fails with AM2311 on invalid JSON", async () => {
    const error = await failureOf(resolveDocString(docStringOf.json(), { content: "{ nope" }, { world }));
    expect(error.code).toBe("AM2311");
    expect(error.message).toContain("is not valid JSON");
  });

  it("validates JSON with docStringOf.json(S) and types value from the schema", async () => {
    const Order = schemaOf((value) => {
      const order = value as { drink?: unknown };
      if (typeof order.drink !== "string") {
        throw new Error("drink must be a string");
      }
      return { drink: order.drink };
    });
    const ok = await resolveDocString(docStringOf.json(Order), { content: '{ "drink": "Latte" }' }, { world });
    expect((ok as { value: unknown }).value).toEqual({ drink: "Latte" });
    const error = await failureOf(resolveDocString(docStringOf.json(Order), { content: "{}" }, { world }));
    expect(error.code).toBe("AM2311");
    expect(error.message).toContain("does not match its schema: drink must be a string");
    const async = await failureOf(
      resolveDocString(docStringOf.json(schemaOf((v) => v, { async: true })), { content: "{}" }, { world })
    );
    expect(async.code).toBe("AM2308");
  });

  it("is required unless optional (AM2309)", async () => {
    const error = await failureOf(resolveDocString(docStringOf(), undefined, { world }));
    expect(error.code).toBe("AM2309");
    expect(error.message).toContain("docStringOf(...).optional()");
    expect(await resolveDocString(docStringOf().optional(), undefined, { world })).toBeUndefined();
  });

  it("registers a type with a transformer, run with the world as this", async () => {
    const seen: unknown[] = [];
    const receipt = defineDocStringType({
      name: "receipt",
      transformer(content) {
        seen.push(this);
        return { lines: content.split("\n").length };
      },
    });
    expect(await resolveDocString(receipt, { content: "a\nb" }, { world })).toEqual({
      content: "a\nb",
      contentType: undefined,
      value: { lines: 2 },
    });
    expect(seen[0]).toBe(world);
  });

  it("registers a JSON type with a schema, and checks its content type", async () => {
    const orderJson = defineDocStringType({
      name: "orderJson",
      contentType: "json",
      schema: schemaOf((value) => value),
    });
    expect(await resolveDocString(orderJson, { content: "[1]", contentType: "json" }, { world })).toMatchObject({
      value: [1],
    });
    const error = await failureOf(resolveDocString(orderJson, { content: "[1]", contentType: "xml" }, { world }));
    expect(error.code).toBe("AM2310");
    expect(error.message).toContain("(orderJson)");
  });

  it("reports a failing transformer as AM3302", async () => {
    const bad = defineDocStringType({
      name: "bad",
      transformer: () => {
        throw new Error("cannot parse");
      },
    });
    const error = await failureOf(resolveDocString(bad, { content: "x" }, { world }));
    expect(error.code).toBe("AM3302");
    expect(error.message).toContain("The doc string type 'bad' failed to convert the doc string: cannot parse");
  });

  it("rejects bad definitions", () => {
    expect(() => defineDocStringType({ name: "" } as never)).toThrow(/non-empty name/);
    expect(() => defineDocStringType({ name: "x" } as never)).toThrow(/exactly one of transformer or schema/);
    expect(() => docStringOf.json({} as never)).toThrow(/needs a Standard Schema/);
  });
});

describe("cancellation when the step has ended", () => {
  it("checks the signal before every cell converter and stops with a cancellation", async () => {
    const controller = new AbortController();
    const parsed: string[] = [];
    const resolver: CellTypeResolver = () => ({
      label: "{gated}",
      parse: (cell) => {
        parsed.push(cell);
        controller.abort();
        return { matched: true, value: cell };
      },
    });
    await expect(
      resolveTable(tableOf({ a: "gated", b: "gated" }), [["a", "b"], ["1", "2"], ["3", "4"]], {
        world: {},
        cellTypes: resolver,
        signal: controller.signal,
      })
    ).rejects.toBeInstanceOf(StepDataCancelledError);
    expect(parsed).toEqual(["1"]);
  });

  it("stops before the schema column, the row schema, and the table-type converters", async () => {
    const aborted = AbortSignal.abort();
    const validate = vi.fn((value: unknown) => ({ value }));
    const schema = { "~standard": { version: 1, vendor: "test", validate } } as StandardSchemaV1;
    const entry = vi.fn((row: unknown) => row);
    const rowFn = vi.fn((cells: string[]) => cells);
    const tableFn = vi.fn((table: unknown) => table);
    const cases = [
      tableOf({ a: schema }),
      tableOf.schema(schema),
      defineTableType({ name: "e", columns: { a: "string" }, entry }),
      defineTableType({ name: "r", row: rowFn }),
      defineTableType({ name: "t", table: tableFn }),
    ];
    for (const spec of cases) {
      await expect(read(spec, [["a"], ["x"]])).resolves.toBeDefined();
    }
    for (const spec of cases) {
      await expect(
        resolveTable(spec, [["a"], ["x"]], { world: {}, cellTypes, signal: aborted })
      ).rejects.toBeInstanceOf(StepDataCancelledError);
    }
    // each ran once in the first (not aborted) pass and never in the second
    expect(validate).toHaveBeenCalledTimes(2);
    expect(entry).toHaveBeenCalledTimes(1);
    expect(rowFn).toHaveBeenCalledTimes(2);
    expect(tableFn).toHaveBeenCalledTimes(1);
  });

  it("does not wrap a converter that fails after the step ended as AM3301 or AM3302", async () => {
    const controller = new AbortController();
    const failing = defineTableType({
      name: "failing",
      table: () => {
        controller.abort();
        throw new Error("the world was disposed");
      },
    });
    await expect(
      resolveTable(failing, [["a"], ["x"]], { world: {}, cellTypes, signal: controller.signal })
    ).rejects.toBeInstanceOf(StepDataCancelledError);
  });

  it("checks the signal before a doc-string transformer, schema and JSON read", async () => {
    const transformer = vi.fn((text: string) => text);
    const type = defineDocStringType({ name: "t", transformer });
    const aborted = AbortSignal.abort();
    for (const spec of [type, docStringOf(), docStringOf.json(), docStringOf.json(schemaOf((v) => v))]) {
      await expect(
        resolveDocString(spec, { content: "{}", contentType: undefined }, { world: {}, signal: aborted })
      ).rejects.toBeInstanceOf(StepDataCancelledError);
    }
    expect(transformer).not.toHaveBeenCalled();
    await expect(
      resolveDocString(type, { content: "{}", contentType: undefined }, { world: {} })
    ).resolves.toMatchObject({ value: "{}" });
  });
});

describe("unknown keys in a type definition are refused", () => {
  const convert = () => 1;
  // The whole message and the class name. A `DiagnosticError`, so not a `TypeError`.
  const refusal = (message: string) => expect.objectContaining({ name: "StepDataDefinitionError", message });

  it("defineTableType names a near miss and the keys it takes", () => {
    const thrown = thrownBy(() =>
      defineTableType({ name: "drinks", row: convert, extraColumn: ["x"] } as never)
    );
    expect(thrown).toBeInstanceOf(StepDataDefinitionError);
    expect(thrown).toBeInstanceOf(DiagnosticError);
    expect(thrown).not.toBeInstanceOf(TypeError);
    expect((thrown as StepDataDefinitionError).code).toBe("AM2313");
    expect((thrown as StepDataDefinitionError).detail).toBe((thrown as Error).message.slice("AM2313: ".length));
    expect((thrown as Error).name).toBe("StepDataDefinitionError");
    expect(() =>
      defineTableType({ name: "drinks", row: convert, extraColumn: ["x"] } as never)
    ).toThrow(
      refusal(
        "AM2313: defineTableType('drinks'): unknown key 'extraColumn' (did you mean 'extraColumns'?). The keys are 'name', 'columns', 'extraColumns', 'entry', 'row' and 'table'."
      )
    );
  });

  it("defineTableType lists two unknown keys in the order written, with no near miss", () => {
    expect(() =>
      defineTableType({ name: "t", row: convert, zzz: 1, aaa: 2 } as never)
    ).toThrow(
      refusal(
        "AM2313: defineTableType('t'): unknown keys 'zzz' and 'aaa'. The keys are 'name', 'columns', 'extraColumns', 'entry', 'row' and 'table'."
      )
    );
  });

  it("defineDocStringType names a near miss in a different case", () => {
    expect(() =>
      defineDocStringType({ name: "receipt", contenttype: "json", transformer: convert } as never)
    ).toThrow(
      refusal(
        "AM2313: defineDocStringType('receipt'): unknown key 'contenttype' (did you mean 'contentType'?). The keys are 'name', 'contentType', 'transformer' and 'schema'."
      )
    );
  });

  it("defineDocStringType refuses a foreign key with no near miss", () => {
    expect(() =>
      defineDocStringType({ name: "receipt", transformer: convert, zebra: 1 } as never)
    ).toThrow(
      refusal(
        "AM2313: defineDocStringType('receipt'): unknown key 'zebra'. The keys are 'name', 'contentType', 'transformer' and 'schema'."
      )
    );
  });

  it("tableOf(columns, options) names a near miss and the only option", () => {
    expect(() => tableOf({ drink: "string" }, { extraColumn: "ignore" } as never)).toThrow(
      refusal(
        "AM2313: tableOf(columns, options): unknown option 'extraColumn' (did you mean 'extraColumns'?). The only option is 'extraColumns'."
      )
    );
  });

  it("tableOf.schema(schema, options) names a near miss and the only option", () => {
    expect(() =>
      tableOf.schema(schemaOf((value) => value), { header: {} } as never)
    ).toThrow(
      refusal(
        "AM2313: tableOf.schema(schema, options): unknown option 'header' (did you mean 'headers'?). The only option is 'headers'."
      )
    );
  });

  it("still accepts every known key", () => {
    expect(() =>
      defineTableType({ name: "ok", columns: { drink: "string" }, extraColumns: "ignore", entry: convert })
    ).not.toThrow();
    expect(() =>
      defineDocStringType({ name: "ok", contentType: "text/plain", transformer: convert })
    ).not.toThrow();
    expect(() => defineDocStringType({ name: "ok", contentType: "json", schema: schemaOf((v) => v) })).not.toThrow();
    expect(() => tableOf({ drink: "string" }, { extraColumns: "ignore" })).not.toThrow();
    expect(() => tableOf.schema(schemaOf((v) => v), { headers: { "Reports To": "reportsTo" } })).not.toThrow();
  });
});

describe("a definition that is not valid is AM2313", () => {
  const convert = () => 1;
  const cases: readonly [string, () => unknown, string][] = [
    [
      "defineTableType with an empty name",
      () => defineTableType({ name: "", row: convert } as never),
      "AM2313: defineTableType needs a non-empty name.",
    ],
    [
      "defineTableType with no converter",
      () => defineTableType({ name: "t" } as never),
      "AM2313: defineTableType('t') needs exactly one of entry (with columns), row or table.",
    ],
    [
      "defineTableType with entry and no columns",
      () => defineTableType({ name: "t", entry: convert } as never),
      "AM2313: defineTableType('t'): entry needs the columns it reads.",
    ],
    [
      "tableOf with a column that is not a type",
      () => tableOf({ a: 1 } as never),
      "AM2313: Column 'a': expected a parameter-type name, a parameter type, a Standard Schema or { type, header?, optional? }.",
    ],
    [
      "tableOf with a column type that is not a type",
      () => tableOf({ a: { type: 1 } } as never),
      "AM2313: Column 'a': type must be a parameter-type name, a parameter type or a Standard Schema.",
    ],
    [
      "tableOf with a header that is not a string",
      () => tableOf({ a: { type: "string", header: 1 } } as never),
      "AM2313: Column 'a': header must be a string.",
    ],
    [
      "tableOf with an extraColumns that is neither a mode nor a cell type",
      () => tableOf({ a: "string" }, { extraColumns: true } as never),
      'AM2313: extraColumns must be "error", "ignore" or a cell type (a parameter-type name, a parameter type or a Standard Schema), but it is true.',
    ],
    [
      "tableOf with an extraColumns that is an object no type reads",
      () => tableOf({ a: "string" }, { extraColumns: {} } as never),
      'AM2313: extraColumns must be "error", "ignore" or a cell type (a parameter-type name, a parameter type or a Standard Schema), but it is an object that is not a parameter type or a Standard Schema.',
    ],
    [
      "defineTableType with an extraColumns that is neither a mode nor a cell type",
      () => defineTableType({ name: "t", columns: { a: "string" }, extraColumns: true, entry: () => 1 } as never),
      'AM2313: extraColumns must be "error", "ignore" or a cell type (a parameter-type name, a parameter type or a Standard Schema), but it is true.',
    ],
    [
      "tableOf.schema with a value that is not a Standard Schema",
      () => tableOf.schema({} as never),
      "AM2313: tableOf.schema(...) needs a Standard Schema.",
    ],
    [
      "getTableSpec with a value that is not a table spec",
      () => getTableSpec({}),
      "AM2313: A step's table option must come from tableOf(...), tableOf.schema(...) or defineTableType(...).",
    ],
    [
      "docStringOf.json with a value that is not a Standard Schema",
      () => docStringOf.json({} as never),
      "AM2313: docStringOf.json(...) needs a Standard Schema.",
    ],
    [
      "defineDocStringType with an empty name",
      () => defineDocStringType({ name: "" } as never),
      "AM2313: defineDocStringType needs a non-empty name.",
    ],
    [
      "defineDocStringType with neither transformer nor schema",
      () => defineDocStringType({ name: "d" } as never),
      "AM2313: defineDocStringType('d') needs exactly one of transformer or schema.",
    ],
    [
      "defineDocStringType with a schema that is not a Standard Schema",
      () => defineDocStringType({ name: "d", schema: {} } as never),
      "AM2313: defineDocStringType('d'): schema must be a Standard Schema.",
    ],
    [
      "getDocStringSpec with a value that is not a doc-string spec",
      () => getDocStringSpec({}),
      "AM2313: A step's docString option must come from docStringOf(...), docStringOf.json(...) or defineDocStringType(...).",
    ],
  ];

  it.each(cases)("%s", (_label, call, message) => {
    const thrown = thrownBy(call);
    expect(thrown).toBeInstanceOf(StepDataDefinitionError);
    expect((thrown as StepDataDefinitionError).code).toBe("AM2313");
    expect((thrown as Error).message).toBe(message);
  });
});

/** The value a call throws, or undefined when it does not throw. */
function thrownBy(call: () => unknown): unknown {
  try {
    call();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("StepDataError", () => {
  it("is a DiagnosticError: the code is in the message, the text is the detail", () => {
    const error = new StepDataError("AM2305", 'cell "abc" is not a number');
    expect(error).toBeInstanceOf(DiagnosticError);
    expect(error.name).toBe("StepDataError");
    expect(error.code).toBe("AM2305");
    expect(error.detail).toBe('cell "abc" is not a number');
    expect(error.message).toBe('AM2305: cell "abc" is not a number');
    expect(error.exitCode).toBeUndefined();
  });
});


describe("json columns", () => {
  const OrderRows = tableOf({ drink: "string", extras: "json" });

  it("reads each cell by the one rule: #null, #notpresent, JSON values, else text", async () => {
    const table = await read(OrderRows, [
      ["drink", "extras"],
      ["Latte", "#null"],
      ["Mocha", "#notpresent"],
      ["Flat White", '{"decaf":true}'],
      ["Cortado", "2"],
      ["Espresso", '"2"'],
      ["Macchiato", "oat milk"],
      ["Doppio", "true"],
    ]);
    const rows = (table as { hashes(): Record<string, unknown>[] }).hashes();
    expect(rows).toEqual([
      { drink: "Latte", extras: null },
      { drink: "Mocha" },
      { drink: "Flat White", extras: { decaf: true } },
      { drink: "Cortado", extras: 2 },
      { drink: "Espresso", extras: "2" },
      { drink: "Macchiato", extras: "oat milk" },
      { drink: "Doppio", extras: true },
    ]);
  });

  it("leaves the key out for #notpresent, and does not leave absent in the row", async () => {
    const table = await read(OrderRows, [["drink", "extras"], ["Mocha", "#notpresent"]]);
    const [row] = (table as { hashes(): Record<string, unknown>[] }).hashes();
    expect(row).not.toHaveProperty("extras");
    expect(Object.values(row ?? {})).not.toContain(absent);
  });

  it("works in a column with options, optional included", async () => {
    const spec = tableOf({ drink: "string", extras: { type: "json", optional: true } });
    const table = await read(spec, [["drink", "extras"], ["Latte", ""], ["Mocha", "[1]"]]);
    expect((table as { hashes(): unknown[] }).hashes()).toEqual([
      { drink: "Latte", extras: undefined },
      { drink: "Mocha", extras: [1] },
    ]);
  });

  it("names the cell when an object, array or quoted string is not valid JSON (AM2305)", async () => {
    const error = await failureOf(read(OrderRows, [["drink", "extras"], ["Latte", "{nope"]]));
    expect(error.code).toBe("AM2305");
    expect(error.message).toContain("Cell '{nope' in column 'extras' (row 1)");
    expect(error.message).toContain("JSON");
  });

  it("a type registered with the name json by the runner is used instead", async () => {
    const own: CellTypeResolver = (type) =>
      type === "json"
        ? { label: "{json}", parse: (cell: string) => ({ matched: true as const, value: `own:${cell}` }) }
        : cellTypes(type);
    const table = await resolveTable(OrderRows, [["drink", "extras"], ["Latte", "#null"]], { world: {}, cellTypes: own });
    expect((table as { hashes(): unknown[] }).hashes()).toEqual([{ drink: "Latte", extras: "own:#null" }]);
  });

  it("reads a table type's columns the same way", async () => {
    const line = defineTableType({
      name: "orderLine",
      columns: { drink: "string", extras: "json" },
      entry: (row) => row,
    });
    const table = await read(line, [["drink", "extras"], ["Latte", "#notpresent"], ["Mocha", "null"]]);
    expect((table as { value: unknown[] }).value).toEqual([{ drink: "Latte" }, { drink: "Mocha", extras: "null" }]);
  });
});

describe("extraColumns with a cell type: an open key/value table", () => {
  const rowsOf = (table: unknown) => (table as { hashes(): Record<string, unknown>[] }).hashes();

  it("reads every column the spec does not name with the type, markers applied", async () => {
    const table = await read(tableOf({}, { extraColumns: "json" }), [
      ["status", "total", "coupon", "notes", "label"],
      ["paid", "12.5", "#null", "#notpresent", '{"gift":true}'],
    ]);
    const [row] = rowsOf(table);
    expect(row).toEqual({ status: "paid", total: 12.5, coupon: null, label: { gift: true } });
    expect(row).not.toHaveProperty("notes");
  });

  it("keeps the header as written for an extra key, and the named columns' own types", async () => {
    const spec = tableOf({ id: "int", flag: "json" }, { extraColumns: "json" });
    const table = await read(spec, [
      ["id", "Flag", "Unit Price", "quantity"],
      ["7", "true", "9.99", "#null"],
    ]);
    // "Flag" reads as the named column `flag` (its usual header rule); the rest keep their header text as the key.
    expect(rowsOf(table)).toEqual([{ id: 7, flag: true, "Unit Price": 9.99, quantity: null }]);
  });

  it("reads extra cells with any built-in or registered type, and names a cell that does not fit", async () => {
    const table = await read(tableOf({ id: "string" }, { extraColumns: "int" }), [["id", "a", "b"], ["x", "1", "2"]]);
    expect(rowsOf(table)).toEqual([{ id: "x", a: 1, b: 2 }]);

    const sized = await read(tableOf({}, { extraColumns: "drinkSize" }), [["first", "second"], ["S", "L"]]);
    expect(rowsOf(sized)).toEqual([{ first: "S", second: "L" }]);

    const error = await failureOf(read(tableOf({ id: "string" }, { extraColumns: "int" }), [["id", "a"], ["x", "many"]]));
    expect(error.code).toBe("AM2305");
    expect(error.message).toContain("Cell 'many' in column 'a' (row 1)");
  });

  it("takes a parameter type as a value, and a Standard Schema, as a column does", async () => {
    const drinkSize = { name: "drinkSize", pattern: /S|M|L/ };
    expect(rowsOf(await read(tableOf({}, { extraColumns: drinkSize }), [["a"], ["M"]]))).toEqual([{ a: "M" }]);
    const upper = schemaOf((value) => String(value).toUpperCase());
    expect(rowsOf(await read(tableOf({}, { extraColumns: upper }), [["a"], ["m"]]))).toEqual([{ a: "M" }]);
  });

  it("reads the first column of a transposed table as the keys", async () => {
    const table = await read(
      tableOf({ status: "string" }, { extraColumns: "json" }),
      [
        ["status", "paid"],
        ["total", "12.5"],
        ["coupon", "#null"],
        ["notes", "#notpresent"],
        ["Unit Price", '"9.99"'],
      ],
      { transpose: true }
    );
    const [row] = rowsOf(table);
    expect(row).toEqual({ status: "paid", total: 12.5, coupon: null, "Unit Price": "9.99" });
    expect(row).not.toHaveProperty("notes");
  });

  it("a vertical key/value table of only extras, transposed, is one record", async () => {
    const table = await read(
      tableOf({}, { extraColumns: "json" }),
      [["total", "3"], ["note", "hello"], ["coupon", "#null"], ["gift", "#notpresent"]],
      { transpose: true }
    );
    expect(rowsOf(table)).toEqual([{ total: 3, note: "hello", coupon: null }]);
  });

  it("lists the extras with the named columns for column(key) and hashesBy(key)", async () => {
    const table = (await read(tableOf({ id: "string" }, { extraColumns: "json" }), [
      ["id", "count"],
      ["a", "1"],
      ["b", "#notpresent"],
    ])) as unknown as {
      column(key: string): unknown[];
      hashesBy(key: string): Record<string, unknown>;
    };
    expect(table.column("count")).toEqual([1, undefined]);
    expect(table.hashesBy("id")).toEqual({ a: { id: "a", count: 1 }, b: { id: "b" } });
    expect(table.hashesBy("id")).not.toHaveProperty("b.count");
  });

  it("an extra header that is a prototype name is a key, not a prototype", async () => {
    const table = await read(tableOf({}, { extraColumns: "json" }), [["__proto__", "constructor"], ["1", "2"]]);
    const [row] = rowsOf(table);
    expect(Object.keys(row ?? {})).toEqual(["__proto__", "constructor"]);
    expect(Object.getPrototypeOf(row)).toBe(Object.prototype);
  });

  describe("a key that is also a name on Object.prototype, left out by #notpresent", () => {
    const NAMES = ["constructor", "toString", "__proto__"] as const;
    type Accessors = {
      column(key: string): unknown[];
      hashesBy(key: string): Record<string, unknown>;
      hashes(): Record<string, unknown>[];
    };
    const grid = [
      ["id", ...NAMES],
      ["1", "#notpresent", "#notpresent", "#notpresent"],
      ["2", "3", "4", "5"],
    ];
    const vertical = (table: string[][]) => table[0]?.map((_, column) => table.map((row) => row[column] as string)) ?? [];

    it.each([
      ["as written", grid, false],
      ["transposed", vertical(grid), true],
    ])("reads as undefined from column(key), as an ordinary header does (%s)", async (_label, raw, transpose) => {
      const table = (await read(tableOf({ id: "int" }, { extraColumns: "json" }), raw, { transpose })) as unknown as Accessors;

      expect(table.column("constructor")).toEqual([undefined, 3]);
      expect(table.column("toString")).toEqual([undefined, 4]);
      expect(table.column("__proto__")).toEqual([undefined, 5]);
      const [first] = table.hashes();
      expect(Object.keys(first ?? {})).toEqual(["id"]);
      expect(first).toStrictEqual({ id: 1 });
      expect(Object.getPrototypeOf(first)).toBe(Object.prototype);
    });

    it.each(NAMES)("keys hashesBy('%s') by the cell's text, and gives each row without the key", async (name) => {
      const table = (await read(tableOf({ id: "int" }, { extraColumns: "json" }), grid)) as unknown as Accessors;
      const byName = table.hashesBy(name);

      expect(Object.keys(byName).sort()).toEqual(["#notpresent", String(3 + NAMES.indexOf(name))]);
      expect(Object.keys(byName["#notpresent"] as object)).toEqual(["id"]);
    });

    it("is the same for a declared column of that name", async () => {
      // Built from entries: a `__proto__` written in an object literal would set the prototype, not name a column.
      const spec = tableOf(Object.fromEntries(NAMES.map((name) => [name, "json"])) as never);
      const table = (await read(spec, [[...NAMES], ["#notpresent", "1", "#notpresent"], ["2", "#notpresent", "3"]])) as unknown as Accessors;

      expect(table.column("constructor")).toEqual([undefined, 2]);
      expect(table.column("toString")).toEqual([1, undefined]);
      expect(table.column("__proto__")).toEqual([undefined, 3]);
    });

    it("is the same for a column only some rows of a row schema produce", async () => {
      const sparse = schemaOf((value) => {
        const row = value as { id: string; maker: string };
        return row.maker === "" ? { id: row.id } : { id: row.id, constructor: row.maker };
      });
      const table = (await read(tableOf.schema(sparse as never), [["id", "maker"], ["1", ""], ["2", "Ada"]])) as unknown as Accessors;

      expect(table.column("constructor")).toEqual([undefined, "Ada"]);
      // A column a schema made up has no cell, so hashesBy keys it by the produced value: an absent one is "undefined".
      expect(Object.keys(table.hashesBy("constructor"))).toEqual(["undefined", "Ada"]);
    });
  });

  it("still reports a missing declared column (AM2303)", async () => {
    const error = await failureOf(read(tableOf({ id: "int", status: "string" }, { extraColumns: "json" }), [["id", "other"], ["1", "x"]]));
    expect(error.code).toBe("AM2303");
    expect(error.message).toContain("Column 'status' is missing");
  });

  it("reports the same extra header twice (AM2312), and an extra header that reads as a declared key", async () => {
    const twice = await failureOf(read(tableOf({}, { extraColumns: "json" }), [["a", "a"], ["1", "2"]]));
    expect(twice.code).toBe("AM2312");
    expect(twice.message).toContain("'a', 'a'");

    const named = tableOf({ reportsTo: { type: "string", header: "Reports To", optional: true } }, { extraColumns: "json" });
    const clash = await failureOf(read(named, [["reportsTo"], ["x"]]));
    expect(clash.code).toBe("AM2312");
    expect(clash.message).toContain("'reportsTo'");
  });

  it("names the extra columns in the message for a type no runner knows", async () => {
    const error = await failureOf(read(tableOf({}, { extraColumns: "nope" }), [["a"], ["1"]]));
    expect(error.message).toContain("Unknown parameter type {nope}");
  });

  it("an empty cell is a failure for a type that cannot read it, but text for a string type", async () => {
    const error = await failureOf(read(tableOf({}, { extraColumns: "int" }), [["a"], [""]]));
    expect(error.code).toBe("AM2306");
    expect(error.message).toContain("Cell '' in column 'a'");
    expect(error.message).not.toContain("declare the column optional");
    expect(rowsOf(await read(tableOf({}, { extraColumns: "string" }), [["a"], [""]]))).toEqual([{ a: "" }]);
  });

  it("is taken by a table type as it is by tableOf: its entry converter gets the open row", async () => {
    const line = defineTableType({
      name: "orderLine",
      columns: { id: "int" },
      extraColumns: "json",
      entry: (row) => row,
    });
    const table = await read(line, [["id", "note", "gift", "Unit Price"], ["1", "#null", "#notpresent", "9.5"]]);
    expect((table as { value: unknown[] }).value).toEqual([{ id: 1, note: null, "Unit Price": 9.5 }]);
    expect(rowsOf(table)).toEqual([{ id: 1, note: null, "Unit Price": 9.5 }]);
  });

  it("a table type reads a vertical table of only extras, and takes a parameter type or a schema", async () => {
    const fields = defineTableType({ name: "fields", columns: {}, extraColumns: "json", entry: (row) => row });
    const table = await read(fields, [["total", "3"], ["coupon", "#null"]], { transpose: true });
    expect((table as { value: unknown[] }).value).toEqual([{ total: 3, coupon: null }]);

    const sized = defineTableType({ name: "sized", columns: {}, extraColumns: { name: "drinkSize", pattern: /S|M|L/ }, entry: (row) => row });
    expect((await read(sized, [["a"], ["M"]]) as { value: unknown[] }).value).toEqual([{ a: "M" }]);
    const upper = defineTableType({ name: "upper", columns: {}, extraColumns: schemaOf((v) => String(v).toUpperCase()), entry: (row) => row });
    expect((await read(upper, [["a"], ["m"]]) as { value: unknown[] }).value).toEqual([{ a: "M" }]);
  });

  it("a table type reports what tableOf reports: AM2312 for a repeated key, AM2303 for a missing column, AM2304 never", async () => {
    const line = defineTableType({ name: "line", columns: { id: "int" }, extraColumns: "json", entry: (row) => row });
    expect((await failureOf(read(line, [["id", "a", "a"], ["1", "x", "y"]]))).code).toBe("AM2312");
    expect((await failureOf(read(line, [["a"], ["x"]]))).code).toBe("AM2303");
    expect(checkTableHeader(line, ["id", "anything", "else"])).toEqual([]);
    expect(checkTableHeader(line, ["anything"]).map((error) => error.code)).toEqual(["AM2303"]);
    const ignoring = defineTableType({ name: "ignoring", columns: { id: "int" }, extraColumns: "ignore", entry: (row) => row });
    expect(checkTableHeader(ignoring, ["id", "anything"])).toEqual([]);
  });

  it("refuses an extraColumns that is neither a mode nor a cell type when the spec is written", () => {
    expect(() => tableOf({ n: "int" }, { extraColumns: 3 } as never)).toThrow(/extraColumns must be "error", "ignore" or a cell type/);
  });
});

describe("checkTableHeader: the header against the declared columns, without reading a cell", () => {
  it("gives one error per problem with its own code, as the step's start would", () => {
    const errors = checkTableHeader(tableOf({ drink: "string", shots: "int" }), ["drink", "shot"]);

    expect(errors.map((error) => error.code)).toEqual(["AM2303", "AM2304"]);
    expect(errors[0]?.message).toContain("Column 'shots' is missing");
    expect(errors[1]?.message).toContain("Column 'shot' is not one of the columns the step declares");
  });

  it("gives nothing for a header that fits, an optional column left out, or extra columns the step allows", () => {
    expect(checkTableHeader(tableOf({ drink: "string" }), ["Drink"])).toEqual([]);
    expect(checkTableHeader(tableOf({ drink: "string", shots: { type: "int", optional: true } }), ["drink"])).toEqual([]);
    expect(checkTableHeader(tableOf({ drink: "string" }, { extraColumns: "ignore" }), ["drink", "note"])).toEqual([]);
  });

  it("names a transposed table's problems as the step's start does", () => {
    const [error] = checkTableHeader(tableOf({ drink: "string" }), ["drink", "size"], { transpose: true });

    expect(error?.code).toBe("AM2304");
    expect(error?.message).toContain("(after transposing)");
  });

  it("has no header to fit for a table that declares no columns", () => {
    expect(checkTableHeader(tableOf(), ["anything", "at all"])).toEqual([]);
    expect(checkTableHeader(tableOf.schema(schemaOf((row) => row)), ["anything"])).toEqual([]);
  });

  it("gives no AM2304 for an unnamed column when extraColumns is a cell type, and still reports the rest", () => {
    const spec = tableOf({ drink: "string", shots: "int" }, { extraColumns: "json" });

    expect(checkTableHeader(spec, ["drink", "shots", "note", "Unit Price"])).toEqual([]);
    expect(checkTableHeader(spec, ["drink", "note"]).map((error) => error.code)).toEqual(["AM2303"]);
    expect(checkTableHeader(spec, ["drink", "shots", "note", "note"]).map((error) => error.code)).toEqual(["AM2312"]);
    expect(checkTableHeader(tableOf({ from: "string" }, { extraColumns: "json" }), ["from", "From"]).map((error) => error.code)).toEqual([
      "AM2312",
    ]);
  });

  it("reads the first column of a transposed table when extraColumns is a cell type", () => {
    const spec = tableOf({ status: "string" }, { extraColumns: "json" });

    expect(checkTableHeader(spec, ["status", "total", "coupon"], { transpose: true })).toEqual([]);
    expect(checkTableHeader(spec, ["total", "coupon"], { transpose: true }).map((error) => error.code)).toEqual(["AM2303"]);
  });
});
