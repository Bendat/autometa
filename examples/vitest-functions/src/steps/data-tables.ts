/**
 * Playbook: the table a step receives as a `DataTable`, and the table matchers.
 *
 * Scenarios: features/tables/data-tables.feature
 *
 * `world.runtime.requireDataTable()` returns the step's table as strings. Numbers in
 * accessors are grid positions (the header row is row 0); names are headers.
 * `requireDataTable({ transpose: true })` reads a vertical (key/value) table.
 */
import { is } from "@autometa/assertions";
import type { DataTable } from "@autometa/gherkin";

import { Given, Then, When, ensure } from "../step-definitions";
import { captureEnsureFailure, stripAnsi } from "../utils/expect-failure";
import type { BrewBuddyWorld } from "../world";

interface QueuedOrder {
  ticket: string;
  drink: string;
  size: string;
  shots: number;
}

class InventoryRow {
  item = "";
  quantity = "";
  reportsTo = "";
}

function tableOf(world: BrewBuddyWorld, options?: { transpose?: boolean }): DataTable {
  return world.runtime.requireDataTable(options);
}

/** Runs `read`, which must throw, and returns the message. */
function messageOfThrow(read: () => unknown): string {
  try {
    read();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("Expected the call to throw, but it returned");
}

// --- the cucumber-js core -------------------------------------------------------

Then("the table reads like cucumber-js", (world: BrewBuddyWorld) => {
  const table = tableOf(world);

  // raw() is every row, header included; rows() skips the header.
  ensure(table.raw()).toEqual([
    ["drink", "size", "shots"],
    ["Flat White", "M", "2"],
    ["Latte", "L", "1"],
    ["Mocha", "S", "1"],
  ]);
  ensure(table.rows()).toHaveLength(3);
  ensure(table.rows()[0]).toEqual(["Flat White", "M", "2"]);

  // hashes() is one object per body row. Every value is a string.
  ensure(table.hashes()).toEqual([
    { drink: "Flat White", size: "M", shots: "2" },
    { drink: "Latte", size: "L", shots: "1" },
    { drink: "Mocha", size: "S", shots: "1" },
  ]);

  // transpose() swaps rows and columns and returns a new table.
  ensure(table.transpose().raw()).toEqual([
    ["drink", "Flat White", "Latte", "Mocha"],
    ["size", "M", "L", "S"],
    ["shots", "2", "1", "1"],
  ]);

  // rowsHash() needs exactly two columns, like cucumber-js.
  ensure(() => table.rowsHash()).toThrow(/exactly two columns/);
});

Then("the key-value table reads as one object", (world: BrewBuddyWorld) => {
  // Cells are strings: "02" is not 2.
  ensure(tableOf(world).rowsHash()).toEqual({ region: "UK", currency: "GBP", retries: "02" });
});

// --- Cucumber-JVM accessors -----------------------------------------------------

Then("the table reads by grid position", (world: BrewBuddyWorld) => {
  const table = tableOf(world);

  ensure(table.height).toBe(4); // the header row counts
  ensure(table.width).toBe(3);
  ensure(table.isEmpty).toBe(false);

  ensure(table.row(0)).toEqual(["drink", "size", "shots"]); // row 0 is the header
  ensure(table.row(2)).toEqual(["Latte", "L", "1"]); // raw()[2]
  ensure(table.cell(1, 2)).toBe("2"); // raw()[1][2]

  // By position the whole grid column comes back, header cell included...
  ensure(table.column(1)).toEqual(["size", "M", "L", "S"]);
  // ...and by name only the cells below that header.
  ensure(table.column("size")).toEqual(["M", "L", "S"]);

  // subTable(fromRow, fromColumn, toRow?, toColumn?): from inclusive, to exclusive.
  ensure(table.subTable(1, 0).raw()).toEqual([
    ["Flat White", "M", "2"],
    ["Latte", "L", "1"],
    ["Mocha", "S", "1"],
  ]);
  ensure(table.subTable(1, 1, 3, 3).raw()).toEqual([
    ["M", "2"],
    ["L", "1"],
  ]);
});

Then("reading past the end of the table fails with a clear error", (world: BrewBuddyWorld) => {
  const table = tableOf(world);
  ensure(messageOfThrow(() => table.cell(5, 0))).toBe(
    "AM3303: cell(5, 0) is outside the table: it has 3 rows (0–2; row 0 is the header) and 3 columns (0–2)."
  );
  ensure(messageOfThrow(() => table.column("sizes"))).toBe(
    'AM3303: column("sizes"): this table has no header "sizes". Its headers are: "drink", "size", "shots".'
  );
  ensure(messageOfThrow(() => table.subTable(0, 0, 9, 3))).toContain("toRow is 9");
});

// --- vertical tables ------------------------------------------------------------

When(
  "I place an order for {string} described by a vertical table",
  (drink: string, world: BrewBuddyWorld) => {
    // The keys are in the first column. transpose: true turns them into headers.
    const [options] = tableOf(world, { transpose: true }).hashes();
    if (!options) {
      throw new Error("The vertical table has no values");
    }
    world.scenario.playbookOrder = { drink, size: options["size"] ?? "", shots: Number(options["shots"]) };
  }
);

Then("the order has size {string} and {int} shots", (size: string, shots: number, world: BrewBuddyWorld) => {
  ensure(world.scenario.playbookOrder).toEqual({ drink: "Flat White", size, shots });
});

Then("the vertical table gives two records when transposed", (world: BrewBuddyWorld) => {
  ensure(tableOf(world, { transpose: true }).hashes()).toEqual([
    { size: "M", shots: "2" },
    { size: "L", shots: "1" },
  ]);
});

// --- hashesBy -------------------------------------------------------------------

Then("the menu prices read by drink and size", (world: BrewBuddyWorld) => {
  // The corner cell is blank, so the key column is left out of each record.
  const prices = tableOf(world).hashesBy();
  ensure(prices).toEqual({
    "Flat White": { S: "3.20", M: "3.60", L: "4.00" },
    Latte: { S: "3.40", M: "3.90", L: "4.30" },
  });
  ensure(prices["Latte"]?.["M"]).toBe("3.90"); // what the matrix table's getCell("Latte", "M") read
});

Then("the table is keyed by its drink column", (world: BrewBuddyWorld) => {
  // A named key column keeps its cell in the record.
  ensure(tableOf(world).hashesBy("drink")).toEqual({
    "Flat White": { drink: "Flat White", size: "M", shots: "2" },
    Latte: { drink: "Latte", size: "L", shots: "1" },
  });
});

Then("reading the table keyed by drink fails naming both rows", (world: BrewBuddyWorld) => {
  const table = tableOf(world);
  ensure(messageOfThrow(() => table.hashesBy("drink"))).toBe(
    'AM3303: hashesBy(): the key "Latte" appears in rows 1 and 3 (column 0); keys must be unique. Row 0 is the header.'
  );
});

// --- asInstances ----------------------------------------------------------------

Then("the inventory table becomes InventoryRow instances", (world: BrewBuddyWorld) => {
  const rows = tableOf(world).asInstances(InventoryRow, { headerMap: { Item: "item" } });
  ensure(rows).toHaveLength(2);
  ensure(rows[0]).toBeInstanceOf(InventoryRow);
  // "Quantity" and "Reports To" are camel-cased; every value is a string.
  ensure(rows).toMatchObject([
    { item: "Beans", quantity: "12", reportsTo: "Sam" },
    { item: "Oat milk", quantity: "3", reportsTo: "Kit" },
  ]);
});

// --- the table matchers ---------------------------------------------------------

Given("the queue holds these orders", (world: BrewBuddyWorld) => {
  // Convert on purpose: the cells are strings, and a number is a decision.
  world.scenario.playbookQueue = tableOf(world)
    .hashes()
    .map((row): QueuedOrder => ({
      ticket: row["ticket"] ?? "",
      drink: row["drink"] ?? "",
      size: row["size"] ?? "",
      shots: Number(row["shots"]),
    }));
});

function queue(world: BrewBuddyWorld): QueuedOrder[] {
  const orders = world.scenario.playbookQueue;
  if (!orders) {
    throw new Error("The queue has not been filled: add a 'the queue holds these orders' step first.");
  }
  return orders;
}

Then("the open orders are", (world: BrewBuddyWorld) => {
  // Exactly the table's rows, in the table's order. Only the table's columns are compared:
  // the ticket column is not in the table, so it is not checked. A table cell is text, so
  // the number 2 matches the cell "2".
  ensure(queue(world), { label: "open orders" }).toMatchTable(tableOf(world));
});

Then("the open orders are, in any order", (world: BrewBuddyWorld) => {
  ensure(queue(world)).toMatchTableInAnyOrder(tableOf(world));
});

Then("the open orders include", (world: BrewBuddyWorld) => {
  // Every table row appears; the queue's other orders are fine.
  ensure(queue(world)).toContainTableRows(tableOf(world));
});

Then(
  "the open orders match the table, with a matcher value for the ticket",
  (world: BrewBuddyWorld) => {
    // A feature table cannot hold a matcher value, so build the rows in code. Rows built in
    // code compare by value, and any cell may be an is.* matcher value.
    const rows = tableOf(world)
      .hashes()
      .map((row) => ({
        ...row,
        ticket: is.stringMatching(/^TCK-\d+$/),
      }));
    ensure(queue(world)).toMatchTable(rows);
  }
);

Then("expecting this table fails showing the row diff", (world: BrewBuddyWorld) => {
  const failure = captureEnsureFailure(() =>
    ensure(queue(world), { label: "orders" }).toMatchTable(tableOf(world))
  );
  const message = stripAnsi(failure.message);
  const expected = [
    "The rows do not match the table (in order).",
    "Subject: orders (3 rows). Compared: drink, size, shots. Not compared: ticket.",
    "      | drink      | size | shots |",
    "      | Flat White | M    | 2     |",
    "    - | Latte      | L    | 1     |      table row 2",
    "    + | Latte      | L    | 3     |      orders[1]",
    "    + | Mocha      | S    | 1     |      orders[2]",
    "  orders[1].shots: expected 1, received 3",
    "  orders[2]: not in the table",
  ];
  const missing = expected.filter((line) => !message.includes(line));
  if (failure.matcher !== "toMatchTable" || missing.length > 0) {
    throw new Error(`Unexpected failure output (matcher ${failure.matcher}). Missing:\n${missing.join("\n")}\n\n${message}`);
  }
});

Then("expecting this table in any order fails naming the closest row", (world: BrewBuddyWorld) => {
  const failure = captureEnsureFailure(() => ensure(queue(world)).toMatchTableInAnyOrder(tableOf(world)));
  const message = stripAnsi(failure.message);
  for (const line of [
    "The rows do not match the table (in any order).",
    "    - | Latte      | L    | 1     |      table row 1",
    "    + | Latte      | L    | 3     |      received[1]",
    "table row 1: closest is received[1], which differs in shots (expected 1, received 3)",
  ]) {
    if (!message.includes(line)) {
      throw new Error(`Missing ${JSON.stringify(line)} in:\n${message}`);
    }
  }
});

Then("expecting these rows to be contained fails naming the closest row", (world: BrewBuddyWorld) => {
  const failure = captureEnsureFailure(() => ensure(queue(world)).toContainTableRows(tableOf(world)));
  const message = stripAnsi(failure.message);
  for (const line of [
    "The rows do not contain every row of the table.",
    "    - | Latte | L    | 1     |      table row 1",
    "table row 1: closest is received[1], which differs in shots (expected 1, received 3)",
  ]) {
    if (!message.includes(line)) {
      throw new Error(`Missing ${JSON.stringify(line)} in:\n${message}`);
    }
  }
});

Then("comparing with a misspelt header suggests the field", (world: BrewBuddyWorld) => {
  const failure = captureEnsureFailure(() => ensure(queue(world)).toMatchTable(tableOf(world)));
  const message = stripAnsi(failure.message);
  const line = 'The column "shot" matches no field of the subject rows. Did you mean "shots"?';
  if (!message.includes(line)) {
    throw new Error(`Missing ${JSON.stringify(line)} in:\n${message}`);
  }
});
