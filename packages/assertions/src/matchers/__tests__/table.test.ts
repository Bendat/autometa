import { DataTable } from "@autometa/gherkin";
import { describe, expect, it } from "vitest";

import { ensure } from "../../ensure";
import { EnsureAggregateError } from "../../soft/failures";
import { is } from "../../is";

/** What the step's `DataTable` looks like to the matchers. */
function table(...rows: string[][]) {
  return {
    raw: () => rows,
    hashes: () => {
      const [header = [], ...body] = rows;
      return body.map((row) => Object.fromEntries(header.map((name, index) => [name, row[index] ?? ""])));
    },
  };
}

function failureOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("expected the assertion to fail");
}

/** The message minus the trailing "Matcher: ..." line, as lines. */
function body(message: string): string[] {
  const lines = message.split("\n");
  const end = lines.findIndex((line) => line.startsWith("Matcher: "));
  return (end === -1 ? lines : lines.slice(0, end)).slice(0, end === -1 ? undefined : end - 1);
}

interface Order {
  ticket: string;
  drink: string;
  size: "S" | "M" | "L";
  shots: number;
  createdAt?: Date;
}

const orders: Order[] = [
  { ticket: "T1", drink: "Flat White", size: "M", shots: 2 },
  { ticket: "T2", drink: "Latte", size: "L", shots: 3 },
  { ticket: "T3", drink: "Mocha", size: "S", shots: 1 },
];

const open = table(
  ["drink", "size", "shots"],
  ["Flat White", "M", "2"],
  ["Latte", "L", "3"],
  ["Mocha", "S", "1"]
);

describe("toMatchTable", () => {
  it("passes when the rows are the table's rows in order, comparing only the table's columns", () => {
    ensure(orders).toMatchTable(open);
  });

  it("compares a feature table's cells with numbers and booleans as text", () => {
    ensure([{ n: 2, ok: true, name: "x" }]).toMatchTable(table(["n", "ok", "name"], ["2", "true", "x"]));
  });

  it("does not coerce the table: '2' is not '02'", () => {
    expect(() => ensure([{ n: 2 }]).toMatchTable(table(["n"], ["02"]))).toThrow(/expected 02, received 2/);
  });

  it("matches headers to fields by name, camel-cased name, or a dotted path", () => {
    const rows = [{ reportsTo: "Sam", customer: { name: "Kit" }, "exact header": "y" }];
    ensure(rows).toMatchTable(
      table(["Reports To", "customer.name", "exact header"], ["Sam", "Kit", "y"])
    );
  });

  it("works on class instances, reading getters", () => {
    class Line {
      constructor(
        public drink: string,
        private readonly cents: number
      ) {}
      get price(): number {
        return this.cents / 100;
      }
    }
    ensure([new Line("Latte", 340)]).toMatchTable(table(["drink", "price"], ["Latte", "3.4"]));
  });

  it("fails when a row differs: a -/+ table, then each wrong cell by path", () => {
    const expected = table(["drink", "size", "shots"], ["Flat White", "M", "2"], ["Latte", "L", "1"]);
    const message = failureOf(() => ensure(orders, { label: "orders" }).toMatchTable(expected));
    expect(body(message)).toEqual([
      "ensure(received).toMatchTable(expected)",
      "",
      "The rows do not match the table (in order).",
      "",
      "Subject: orders (3 rows). Compared: drink, size, shots. Not compared: ticket.",
      "",
      "      | drink      | size | shots |",
      "      | Flat White | M    | 2     |",
      "    - | Latte      | L    | 1     |      table row 2",
      "    + | Latte      | L    | 3     |      orders[1]",
      "    + | Mocha      | S    | 1     |      orders[2]",
      "",
      "  orders[1].shots: expected 1, received 3",
      "  orders[2]: not in the table",
    ]);
  });

  it("names the subject 'received' when no label was given", () => {
    const message = failureOf(() => ensure(orders).toMatchTable(table(["drink"], ["Latte"])));
    expect(message).toContain("Subject: received (3 rows).");
    expect(message).toContain("+ | Flat White |      received[0]");
  });

  it("reports a missing row and an unexpected row", () => {
    const message = failureOf(() =>
      ensure(orders).toMatchTable(
        table(["drink", "size"], ["Flat White", "M"], ["Cortado", "S"], ["Latte", "L"], ["Mocha", "S"], ["Tea", "M"])
      )
    );
    expect(body(message).slice(6)).toEqual([
      "      | drink      | size |",
      "      | Flat White | M    |",
      "    - | Cortado    | S    |      table row 2",
      "      | Latte      | L    |",
      "      | Mocha      | S    |",
      "    - | Tea        | M    |      table row 5",
      "",
      "  table row 2: missing from received",
      "  table row 5: missing from received",
    ]);
  });

  it("aligns rows by longest common run, so one extra row is one + line", () => {
    const message = failureOf(() =>
      ensure(orders).toMatchTable(table(["drink"], ["Flat White"], ["Mocha"]))
    );
    expect(body(message).slice(6)).toEqual([
      "      | drink      |",
      "      | Flat White |",
      "    + | Latte      |      received[1]",
      "      | Mocha      |",
      "",
      "  received[1]: not in the table",
    ]);
  });

  it("order matters: the same rows in another order fail", () => {
    expect(() =>
      ensure([...orders].reverse()).toMatchTable(open)
    ).toThrow(/do not match the table \(in order\)/);
  });

  it("an empty table matches an empty subject only", () => {
    ensure([]).toMatchTable(table(["drink", "size"]));
    expect(() => ensure(orders).toMatchTable(table(["drink", "size"]))).toThrow(
      /\+ \| Flat White \| M {4}\|/
    );
    expect(() => ensure([]).toMatchTable(table(["drink"], ["Latte"]))).toThrow(
      /- \| Latte \| {6}table row 1/
    );
  });

  it("a header-only table against an empty subject needs no matching column", () => {
    ensure([]).toMatchTable(table(["anything"]));
  });

  it("shows an empty cell as an empty string in the detail line", () => {
    const message = failureOf(() => ensure([{ note: "hi" }]).toMatchTable(table(["note"], [""])));
    expect(message).toContain('received[0].note: expected "", received hi');
  });

  it("a subject field the table names but a row lacks is a difference", () => {
    const message = failureOf(() =>
      ensure([{ drink: "Latte", size: "L" }, { drink: "Mocha" }]).toMatchTable(
        table(["drink", "size"], ["Latte", "L"], ["Mocha", "S"])
      )
    );
    expect(message).toContain("received[1].size: expected S, received (missing)");
    expect(message).toContain("+ | Mocha | (missing) |      received[1]");
  });

  it("a non-text subject value says the cell can't match it", () => {
    const message = failureOf(() =>
      ensure([{ at: new Date(0) }]).toMatchTable(table(["at"], ["1970-01-01"]))
    );
    expect(message).toContain("received[0].at: expected 1970-01-01, received 1970-01-01T00:00:00.000Z");
    expect(message).toContain("a table cell is text and this value is not");
  });

  it("a null subject value is a plain difference", () => {
    const message = failureOf(() => ensure([{ a: null }]).toMatchTable(table(["a"], ["x"])));
    expect(message).toContain("expected x, received null");
    expect(message).not.toContain("a table cell is text");
  });

  describe("rows built in code", () => {
    it("compare by value, deeply", () => {
      ensure(orders).toMatchTable(orders.map(({ ticket: _ticket, ...row }) => row));
      expect(() => ensure(orders).toMatchTable([{ shots: "2" } as never])).toThrow(/expected 2, received 2/);
    });

    it("accept the table's hashes()", () => {
      ensure(orders).toMatchTable({ hashes: () => open.hashes().map((row) => ({ ...row, shots: Number(row["shots"]) })) });
    });

    it("may hold matcher values at the cell, nested or not", () => {
      const timed = [
        { drink: "Flat White", shots: 2, createdAt: new Date() },
        { drink: "Latte", shots: 3, createdAt: new Date(0) },
      ];
      ensure(timed).toMatchTable([
        { drink: is.stringMatching(/^Flat/), shots: is.any(Number), createdAt: is.any(Date) },
        { drink: "Latte", shots: is.closeTo(3, 1), createdAt: new Date(0) },
      ]);
      ensure([{ order: { id: 7, lines: ["a", "b"] } }]).toMatchTable([
        { order: is.objectContaining({ id: is.any(Number) }) },
      ]);
    });

    it("lets a row leave a column out: that cell is not compared", () => {
      ensure(orders).toMatchTable([{ drink: "Flat White", shots: 2 }, { drink: "Latte" }, { drink: "Mocha", shots: 1 }]);
    });

    it("prints a failed matcher value the way Jest does, and only the cells that differ", () => {
      const message = failureOf(() =>
        ensure(orders).toMatchTable([
          { drink: is.stringMatching(/^F/), shots: is.any(Number) },
          { drink: is.stringContaining("Lat"), shots: is.closeTo(3, 1) },
          { drink: is.not.stringMatching(/^M/), shots: 1 },
        ])
      );
      expect(body(message).slice(6)).toEqual([
        "      | drink                  | shots                     |",
        "      | StringMatching /^F/    | Any<Number>               |",
        "      | StringContaining 'Lat' | NumberCloseTo 3 (1 digit) |",
        "    - | StringNotMatching /^M/ | 1                         |      expected[2]",
        "    + | Mocha                  | 1                         |      received[2]",
        "",
        "  received[2].drink: expected StringNotMatching /^M/, received Mocha",
      ]);
    });

    it("an unknown key is an error, not a difference", () => {
      expect(() => ensure(orders).toMatchTable([{ drnk: "Latte" } as never])).toThrow(
        'The column "drnk" matches no field of the subject rows. Did you mean "drink"? Fields: ticket, drink, size, shots.'
      );
    });

    it("rejects a row that is not an object", () => {
      expect(() => ensure(orders).toMatchTable(["Latte"] as never)).toThrow(
        'Expected row 0 of the table to be an object, like { drink: "Latte" }'
      );
    });
  });

  describe("usage errors", () => {
    it("a header that matches no field names the nearest field", () => {
      expect(() => ensure(orders).toMatchTable(table(["Drink", "Shot"], ["Latte", "3"]))).toThrow(
        'The column "Shot" matches no field of the subject rows. Did you mean "shots"? Fields: ticket, drink, size, shots.'
      );
    });

    it("no suggestion when nothing is close", () => {
      const message = failureOf(() => ensure(orders).toMatchTable(table(["colour"], ["red"])));
      expect(message).toContain('The column "colour" matches no field of the subject rows. Fields: ticket, drink, size, shots.');
      expect(message).not.toContain("Did you mean");
    });

    it("a subject that is not an array", () => {
      expect(() => ensure(orders[0]).toMatchTable(open as never)).toThrow(
        "Expected the value to be an array of rows to compare with a table"
      );
      expect(() => ensure(orders[0]).not.toMatchTable(open as never)).toThrow(/array of rows/);
    });

    it("an expected value that is not a table", () => {
      expect(() => ensure(orders).toMatchTable("nope" as never)).toThrow(
        "Expected the table to be the step's table (a DataTable) or an array of rows built in code"
      );
    });
  });

  it("negated: passes when the rows do not match, and fails when they do", () => {
    ensure(orders).not.toMatchTable(table(["drink"], ["Latte"]));
    expect(failureOf(() => ensure(orders).not.toMatchTable(open))).toContain(
      "Expected the rows not to match the table (in order), but they do."
    );
  });

  it("is an ordinary matcher: ensure.soft collects the failure", () => {
    expect(() =>
      ensure.all(() => {
        ensure.soft(orders).toMatchTable(table(["drink"], ["Latte"]));
        ensure.soft(orders).toMatchTable(open);
        ensure.soft(1).toBe(2);
      })
    ).toThrow(EnsureAggregateError);
  });

  it("returns the chain", () => {
    ensure(orders).toMatchTable(open).toMatchTableInAnyOrder(open).toHaveLength(3);
  });
});

describe("with the step's real DataTable", () => {
  const real = new DataTable([
    ["drink", "size", "shots"],
    ["Latte", "L", "3"],
    ["Flat White", "M", "2"],
  ]);

  it("compares its cells as text, and works for all three matchers", () => {
    ensure(orders.slice(0, 2)).toMatchTableInAnyOrder(real);
    ensure(orders).toContainTableRows(real);
    expect(() => ensure(orders.slice(0, 2)).toMatchTable(real)).toThrow(/in order/);
  });

  it("a transposed table reads the same way", () => {
    const vertical = new DataTable([
      ["drink", "Latte"],
      ["shots", "3"],
    ]).transpose();
    ensure([orders[1]]).toMatchTable(vertical);
  });
});

describe("toMatchTableInAnyOrder", () => {
  it("passes for the same rows in any order", () => {
    ensure([...orders].reverse()).toMatchTableInAnyOrder(open);
  });

  it("fails when a row is missing or extra, matched rows first", () => {
    const expected = table(["drink", "size", "shots"], ["Latte", "L", "1"], ["Flat White", "M", "2"]);
    const message = failureOf(() => ensure(orders).toMatchTableInAnyOrder(expected));
    expect(body(message)).toEqual([
      "ensure(received).toMatchTableInAnyOrder(expected)",
      "",
      "The rows do not match the table (in any order).",
      "",
      "Subject: received (3 rows). Compared: drink, size, shots. Not compared: ticket.",
      "",
      "      | drink      | size | shots |",
      "      | Flat White | M    | 2     |",
      "    - | Latte      | L    | 1     |      table row 1",
      "    + | Latte      | L    | 3     |      received[1]",
      "    + | Mocha      | S    | 1     |      received[2]",
      "",
      "  table row 1: closest is received[1], which differs in shots (expected 1, received 3)",
      "  received[2]: not in the table",
    ]);
  });

  it("says nothing about a closest row when no row is one cell away", () => {
    const message = failureOf(() =>
      ensure(orders).toMatchTableInAnyOrder(
        table(["drink", "size", "shots"], ["Tea", "M", "9"], ["Flat White", "M", "2"], ["Latte", "L", "3"], ["Mocha", "S", "1"])
      )
    );
    expect(message).toContain("table row 1: no received row matches it");
  });

  it("a table row needs its own subject row: duplicates must be duplicated", () => {
    const twice = table(["drink"], ["Latte"], ["Latte"]);
    expect(() => ensure([{ drink: "Latte" }]).toMatchTableInAnyOrder(twice)).toThrow(/table row 2/);
    ensure([{ drink: "Latte" }, { drink: "Latte" }]).toMatchTableInAnyOrder(twice);
  });

  it("matches overlapping matcher values by finding a pairing, not by taking the first", () => {
    ensure([{ n: 1 }, { n: 2 }]).toMatchTableInAnyOrder([{ n: is.any(Number) }, { n: 1 }]);
  });

  it("an empty table needs an empty subject", () => {
    ensure([]).toMatchTableInAnyOrder(table(["drink"]));
    expect(() => ensure(orders).toMatchTableInAnyOrder(table(["drink"]))).toThrow(/\+ \| Flat White/);
  });
});

describe("toContainTableRows", () => {
  it("passes when every table row is among the rows, extras allowed, any order", () => {
    ensure(orders).toContainTableRows(table(["drink", "shots"], ["Mocha", "1"], ["Flat White", "2"]));
  });

  it("fails naming the rows that are missing, and does not list the extra rows", () => {
    const message = failureOf(() =>
      ensure(orders).toContainTableRows(table(["drink", "size", "shots"], ["Flat White", "M", "2"], ["Latte", "L", "1"]))
    );
    expect(body(message)).toEqual([
      "ensure(received).toContainTableRows(expected)",
      "",
      "The rows do not contain every row of the table.",
      "",
      "Subject: received (3 rows). Compared: drink, size, shots. Not compared: ticket.",
      "",
      "      | drink      | size | shots |",
      "      | Flat White | M    | 2     |",
      "    - | Latte      | L    | 1     |      table row 2",
      "",
      "  table row 2: closest is received[1], which differs in shots (expected 1, received 3)",
    ]);
  });

  it("a repeated table row needs a repeated subject row", () => {
    const message = failureOf(() => ensure(orders).toContainTableRows(table(["drink"], ["Latte"], ["Latte"])));
    expect(message).toContain("    - | Latte |      table row 2");
    expect(message).toContain("table row 2: no received row matches it");
  });

  it("a header-only table is contained by anything", () => {
    ensure(orders).toContainTableRows(table(["drink"]));
    ensure([]).toContainTableRows(table(["drink"]));
  });

  it("negated: fails when every row is there", () => {
    ensure(orders).not.toContainTableRows(table(["drink"], ["Cortado"]));
    expect(failureOf(() => ensure(orders).not.toContainTableRows(table(["drink"], ["Latte"])))).toContain(
      "Expected the rows not to contain every row of the table, but they do."
    );
  });
});
