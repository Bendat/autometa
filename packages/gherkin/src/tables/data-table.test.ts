import { describe, expect, expectTypeOf, it } from "vitest";
import { DataTable, createDataTable } from "./data-table";
import { StepDataError } from "../step-data/errors";

const ORDERS = [
  ["drink", "size", "shots"],
  ["Flat White", "M", "2"],
  ["Latte", "L", "1"],
  ["Mocha", "S", "1"],
];

const PRICES = [
  ["", "S", "M", "L"],
  ["Flat White", "3.20", "3.60", "4.00"],
  ["Latte", "3.40", "3.90", "4.30"],
];

const VERTICAL = [
  ["size", "M"],
  ["shots", "2"],
];

describe("DataTable: cucumber-js core", () => {
  const table = new DataTable(ORDERS);

  it("raw() returns every row, header included", () => {
    expect(table.raw()).toEqual(ORDERS);
  });

  it("raw() and rows() return copies, so the table cannot be edited through them", () => {
    (table.raw()[0] as string[])[0] = "changed";
    table.raw().pop();
    (table.rows()[0] as string[])[0] = "changed";
    expect(table.raw()).toEqual(ORDERS);
  });

  it("does not follow later edits to the array it was built from", () => {
    const source = ORDERS.map((row) => [...row]);
    const built = new DataTable(source);
    (source[1] as string[])[0] = "changed";
    expect(built.cell(1, 0)).toBe("Flat White");
  });

  it("rows() is every row except the first", () => {
    expect(table.rows()).toEqual(ORDERS.slice(1));
  });

  it("hashes() is one object per body row, keyed by the header", () => {
    expect(table.hashes()).toEqual([
      { drink: "Flat White", size: "M", shots: "2" },
      { drink: "Latte", size: "L", shots: "1" },
      { drink: "Mocha", size: "S", shots: "1" },
    ]);
  });

  it("hashes() keeps the last value when a header repeats, as cucumber-js does", () => {
    expect(
      new DataTable([
        ["a", "a"],
        ["1", "2"],
      ]).hashes()
    ).toEqual([{ a: "2" }]);
  });

  it("hashes() leaves every cell a string: nothing is coerced", () => {
    const [first] = new DataTable([["n"], ["0123"]]).hashes();
    expect(first).toEqual({ n: "0123" });
  });

  it("rowsHash() reads a two-column table as an object", () => {
    expect(new DataTable(VERTICAL).rowsHash()).toEqual({ size: "M", shots: "2" });
  });

  it("rowsHash() throws unless every row has exactly two cells", () => {
    expect(() => table.rowsHash()).toThrow(
      "AM3303: rowsHash() needs a table whose rows all have exactly two columns (a key and a value): row 0 has 3."
    );
    expect(() => new DataTable([["a"], ["b"]]).rowsHash()).toThrow(/exactly two columns/);
  });

  it("reports accessor misuse as an AM3303 StepDataError with a stable code", () => {
    const calls = [
      () => table.cell(5, 0),
      () => table.row(-1),
      () => table.column(9),
      () => table.rowsHash(),
      () => table.subTable(9, 0),
      () => table.column("nope"),
    ];
    for (const call of calls) {
      let caught: unknown;
      try {
        call();
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(StepDataError);
      expect((caught as StepDataError).code).toBe("AM3303");
      expect((caught as Error).message.startsWith("AM3303: ")).toBe(true);
    }
  });

  it("transpose() swaps rows and columns", () => {
    expect(table.transpose().raw()).toEqual([
      ["drink", "Flat White", "Latte", "Mocha"],
      ["size", "M", "L", "S"],
      ["shots", "2", "1", "1"],
    ]);
    expect(table.transpose().transpose().raw()).toEqual(ORDERS);
  });

  it("transpose() returns a new table and leaves the original alone", () => {
    const transposed = table.transpose();
    expect(transposed).not.toBe(table);
    expect(table.raw()).toEqual(ORDERS);
  });

  it("a key/value table transposed reads with hashes()", () => {
    expect(new DataTable(VERTICAL).transpose().hashes()).toEqual([{ size: "M", shots: "2" }]);
  });
});

describe("DataTable: Cucumber-JVM accessors (numbers are grid positions)", () => {
  const table = new DataTable(ORDERS);

  it("height, width and isEmpty describe the grid, header included", () => {
    expect(table.height).toBe(4);
    expect(table.width).toBe(3);
    expect(table.isEmpty).toBe(false);
  });

  it("row(0) is the header row and row(i) is raw()[i]", () => {
    expect(table.row(0)).toEqual(["drink", "size", "shots"]);
    expect(table.row(2)).toEqual(ORDERS[2]);
  });

  it("row() returns a copy", () => {
    table.row(1)[0] = "changed";
    expect(table.row(1)[0]).toBe("Flat White");
  });

  it("column(index) is the whole grid column, header cell included", () => {
    expect(table.column(0)).toEqual(["drink", "Flat White", "Latte", "Mocha"]);
    expect(table.column(2)).toEqual(["shots", "2", "1", "1"]);
  });

  it("column(header) is the cells below that header", () => {
    expect(table.column("size")).toEqual(["M", "L", "S"]);
  });

  it("cell(row, column) is raw()[row][column]", () => {
    expect(table.cell(0, 1)).toBe("size");
    expect(table.cell(1, 2)).toBe("2");
    expect(table.cell(3, 0)).toBe("Mocha");
  });

  describe("subTable(fromRow, fromColumn, toRow?, toColumn?): from inclusive, to exclusive", () => {
    it("with two arguments runs to the table's edge", () => {
      expect(table.subTable(1, 0).raw()).toEqual(ORDERS.slice(1));
      expect(table.subTable(0, 1).raw()).toEqual(ORDERS.map((row) => row.slice(1)));
    });

    it("with four arguments takes the rectangle", () => {
      expect(table.subTable(1, 1, 3, 3).raw()).toEqual([
        ["M", "2"],
        ["L", "1"],
      ]);
    });

    it("subTable(0, 0) is a copy of the whole table", () => {
      expect(table.subTable(0, 0).raw()).toEqual(ORDERS);
    });

    it("an empty range gives an empty table", () => {
      const none = table.subTable(2, 1, 2, 3);
      expect(none.isEmpty).toBe(true);
      expect(none.height).toBe(0);
      const noColumns = table.subTable(0, 1, 3, 1);
      expect(noColumns.isEmpty).toBe(true);
      expect(noColumns.height).toBe(3);
      expect(noColumns.width).toBe(0);
    });

    it("the result has the same accessors", () => {
      const body = table.subTable(1, 0);
      expect(body.row(0)).toEqual(["Flat White", "M", "2"]);
      expect(body.transpose().height).toBe(3);
    });

    it("rejects a range outside the table, naming the call and the limit", () => {
      expect(() => table.subTable(5, 0)).toThrow(
        "subTable(5, 0): fromRow is 5, but it must be a whole number from 0 to 4"
      );
      expect(() => table.subTable(0, 0, 4, 4)).toThrow(
        "subTable(0, 0, 4, 4): toColumn is 4, but it must be a whole number from 0 to 3"
      );
      expect(() => table.subTable(-1, 0)).toThrow(/fromRow is -1/);
    });

    it("rejects a backwards range", () => {
      expect(() => table.subTable(3, 0, 1, 3)).toThrow(/the range is backwards/);
    });

    it("rejects fractions", () => {
      expect(() => table.subTable(0.5, 0)).toThrow(/whole number/);
    });
  });

  describe("out-of-range access is an error with the table's size, never undefined", () => {
    it("row()", () => {
      expect(() => table.row(4)).toThrow(
        "AM3303: row(4) is outside the table: it has 4 rows (0–3; row 0 is the header) and 3 columns (0–2)."
      );
      expect(() => table.row(-1)).toThrow(/row\(-1\) is outside the table/);
      expect(() => table.row(1.5)).toThrow(/outside the table/);
    });

    it("column(index)", () => {
      expect(() => table.column(3)).toThrow(/column\(3\) is outside the table/);
    });

    it("cell()", () => {
      expect(() => table.cell(5, 0)).toThrow(
        "AM3303: cell(5, 0) is outside the table: it has 4 rows (0–3; row 0 is the header) and 3 columns (0–2)."
      );
      expect(() => table.cell(0, 9)).toThrow(/cell\(0, 9\) is outside the table/);
    });

    it("column(header) lists the headers there are", () => {
      expect(() => table.column("sizes")).toThrow(
        'column("sizes"): this table has no header "sizes". Its headers are: "drink", "size", "shots".'
      );
    });

    it("column(header) refuses a repeated header rather than guessing", () => {
      const repeated = new DataTable([
        ["a", "b", "a"],
        ["1", "2", "3"],
      ]);
      expect(() => repeated.column("a")).toThrow(/appears in columns 0 and 2/);
      expect(repeated.column(2)).toEqual(["a", "3"]);
    });
  });

  it("a one-cell table", () => {
    const single = new DataTable([["x"]]);
    expect(single.height).toBe(1);
    expect(single.width).toBe(1);
    expect(single.hashes()).toEqual([]);
    expect(single.rows()).toEqual([]);
    expect(single.column("x")).toEqual([]);
    expect(() => single.row(1)).toThrow("it has 1 row (0–0; row 0 is the header) and 1 column (0–0)");
  });
});

describe("DataTable: empty and header-only tables", () => {
  const empty = new DataTable([]);
  const headerOnly = new DataTable([["drink", "size"]]);

  it("an empty table", () => {
    expect(empty.isEmpty).toBe(true);
    expect(empty.height).toBe(0);
    expect(empty.width).toBe(0);
    expect(empty.raw()).toEqual([]);
    expect(empty.rows()).toEqual([]);
    expect(empty.hashes()).toEqual([]);
    expect(empty.rowsHash()).toEqual({});
    expect(empty.hashesBy()).toEqual({});
    expect(empty.transpose().isEmpty).toBe(true);
    expect(empty.asInstances(class {})).toEqual([]);
  });

  it("an empty table has no positions to read", () => {
    expect(() => empty.row(0)).toThrow("row(0) is outside the table: it has 0 rows and 0 columns.");
    expect(() => empty.cell(0, 0)).toThrow(/outside the table/);
    expect(() => empty.column("a")).toThrow('this table has no header "a". Its headers are: (none).');
  });

  it("a header-only table has headers but no records", () => {
    expect(headerOnly.isEmpty).toBe(false);
    expect(headerOnly.height).toBe(1);
    expect(headerOnly.width).toBe(2);
    expect(headerOnly.rows()).toEqual([]);
    expect(headerOnly.hashes()).toEqual([]);
    expect(headerOnly.hashesBy()).toEqual({});
    expect(headerOnly.column("size")).toEqual([]);
    expect(headerOnly.column(1)).toEqual(["size"]);
    expect(headerOnly.row(0)).toEqual(["drink", "size"]);
  });

  it("a header-only table transposes to a single column", () => {
    expect(headerOnly.transpose().raw()).toEqual([["drink"], ["size"]]);
  });

  it("a table of empty cells is not empty, and its cells are empty strings", () => {
    const blanks = new DataTable([["a", "b"], ["", ""]]);
    expect(blanks.isEmpty).toBe(false);
    expect(blanks.hashes()).toEqual([{ a: "", b: "" }]);
  });
});

describe("DataTable: ragged rows", () => {
  it("Gherkin rejects them, so the constructor does too, naming the row", () => {
    expect(
      () =>
        new DataTable([
          ["a", "b"],
          ["1"],
        ])
    ).toThrow("row 1 has 1 and row 0 has 2");
  });
});

describe("DataTable.hashesBy", () => {
  it("keys rows by the first column and drops a blank-headed key column from the record", () => {
    const prices = new DataTable(PRICES).hashesBy();
    expect(prices).toEqual({
      "Flat White": { S: "3.20", M: "3.60", L: "4.00" },
      Latte: { S: "3.40", M: "3.90", L: "4.30" },
    });
    expect(prices["Latte"]?.M).toBe("3.90");
  });

  it("keeps the key cell in the record when the key column is named", () => {
    expect(new DataTable(ORDERS).hashesBy("drink")).toEqual({
      "Flat White": { drink: "Flat White", size: "M", shots: "2" },
      Latte: { drink: "Latte", size: "L", shots: "1" },
      Mocha: { drink: "Mocha", size: "S", shots: "1" },
    });
  });

  it("with no argument and a named first column, keys by it and keeps it", () => {
    expect(new DataTable(ORDERS).hashesBy()["Mocha"]).toEqual({
      drink: "Mocha",
      size: "S",
      shots: "1",
    });
  });

  it("takes any column by name or grid position", () => {
    const table = new DataTable(ORDERS);
    expect(Object.keys(table.hashesBy("size"))).toEqual(["M", "L", "S"]);
    expect(table.hashesBy(1)).toEqual(table.hashesBy("size"));
    expect(Object.keys(new DataTable(PRICES).hashesBy(2))).toEqual(["3.60", "3.90"]);
  });

  it("a blank-headed key column that is not first is dropped too", () => {
    const table = new DataTable([
      ["a", "", "b"],
      ["1", "k", "2"],
    ]);
    expect(table.hashesBy(1)).toEqual({ k: { a: "1", b: "2" } });
  });

  it("a duplicate key is an error that names both grid rows", () => {
    const table = new DataTable([
      ["drink", "size"],
      ["Latte", "S"],
      ["Mocha", "M"],
      ["Latte", "L"],
    ]);
    expect(() => table.hashesBy("drink")).toThrow(
      'the key "Latte" appears in rows 1 and 3 (column 0); keys must be unique.'
    );
  });

  it("an unknown or out-of-range key column is an error", () => {
    const table = new DataTable(ORDERS);
    expect(() => table.hashesBy("kind")).toThrow(/hashesBy\("kind"\): this table has no header "kind"/);
    expect(() => table.hashesBy(3)).toThrow(/hashesBy\(3\) is outside the table/);
  });

  it("an empty key cell is a key like any other", () => {
    const table = new DataTable([
      ["k", "v"],
      ["", "1"],
    ]);
    expect(table.hashesBy("k")).toEqual({ "": { k: "", v: "1" } });
  });

  it("a key named like an Object.prototype member is a plain key", () => {
    const table = new DataTable([
      ["k", "v"],
      ["__proto__", "1"],
      ["constructor", "2"],
    ]);
    const keyed = table.hashesBy("k");
    expect(Object.keys(keyed)).toEqual(["__proto__", "constructor"]);
    expect(keyed["constructor"]).toEqual({ k: "constructor", v: "2" });
  });
});

describe("DataTable.asInstances", () => {
  class InventoryRow {
    item = "";
    quantity = "";
    reportsTo = "";
  }

  const table = new DataTable([
    ["Item", "Quantity", "Reports To"],
    ["Beans", "12", "Sam"],
    ["Oat milk", "3", "Kit"],
  ]);

  it("builds one instance per body row, camel-casing headers and keeping strings", () => {
    const rows = table.asInstances(InventoryRow);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toBeInstanceOf(InventoryRow);
    expect(rows[0]).toMatchObject({ item: "Beans", quantity: "12", reportsTo: "Sam" });
    expectTypeOf(rows).toEqualTypeOf<InventoryRow[]>();
  });

  it("headerMap overrides the camel-cased name", () => {
    const rows = table.asInstances(InventoryRow, { headerMap: { Quantity: "item", Item: "quantity" } });
    expect(rows[0]).toMatchObject({ item: "12", quantity: "Beans" });
  });

  it("assigns headers with no matching property unless strict", () => {
    class Item {
      item = "";
    }
    const [first] = table.asInstances(Item);
    expect((first as unknown as Record<string, string>).quantity).toBe("12");
  });

  it("strict names the header that maps to no property", () => {
    class Item {
      item = "";
      quantity = "";
    }
    expect(() => table.asInstances(Item, { strict: true })).toThrow(
      'asInstances(Item): the header "Reports To" maps to no property of the class (looked for "reportsTo").'
    );
    expect(table.asInstances(Item, { strict: true, headerMap: { "Reports To": "item" } })).toHaveLength(2);
  });

  it("strict reports a header that cannot be turned into a property name", () => {
    expect(() =>
      new DataTable([["!!!"], ["x"]]).asInstances(InventoryRow, { strict: true })
    ).toThrow(/the header "!!!" maps to no property/);
  });

  it("the headerMap values are checked against the class", () => {
    // @ts-expect-error headerMap values must be properties of the class
    table.asInstances(InventoryRow, { headerMap: { Item: "itme" } });
  });

  it("an empty table gives no instances", () => {
    expect(new DataTable([["Item"]]).asInstances(InventoryRow)).toEqual([]);
  });
});

describe("createDataTable and transpose: true", () => {
  it("returns the table as is by default", () => {
    expect(createDataTable(VERTICAL).raw()).toEqual(VERTICAL);
  });

  it("transposes before anything reads it, so a vertical table reads with hashes()", () => {
    const table = createDataTable(VERTICAL, { transpose: true });
    expect(table.hashes()).toEqual([{ size: "M", shots: "2" }]);
    expect(table.raw()).toEqual([
      ["size", "shots"],
      ["M", "2"],
    ]);
    expect(table.height).toBe(2);
  });

  it("a vertical table with several value columns gives one record per column", () => {
    const table = createDataTable(
      [
        ["size", "M", "L"],
        ["shots", "2", "1"],
      ],
      { transpose: true }
    );
    expect(table.hashes()).toEqual([
      { size: "M", shots: "2" },
      { size: "L", shots: "1" },
    ]);
  });

  it("transposing an empty table is allowed", () => {
    expect(createDataTable([], { transpose: true }).isEmpty).toBe(true);
  });
});
