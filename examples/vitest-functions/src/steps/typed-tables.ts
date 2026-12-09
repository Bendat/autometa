/**
 * Playbook: declaring a step's table and doc string, and reading them typed.
 *
 * Scenarios: features/tables/typed-tables.feature
 *
 * A declaration says how a table's rows (`tableOf({ ... })`, `defineTableType(...)`) or a doc string
 * (`docStringOf(...)`, `defineDocStringType(...)`) are read. In the builder a step named them in its options and got
 * `world.table` and `world.docString` typed from them. A suite-tree step has no such option yet, so each step reads
 * its own with `readTable(world, declaration)` and `readDocString(world, declaration)` (support/step-data.ts): the
 * declarations, the typed rows, the converted `value` and the errors that name the cell are the same. A step that
 * declares nothing reads its table with `requireDataTable(world)` (see data-tables.ts).
 *
 * Column types name parameter types, as in step text, and a cell must match whole. The `tableOf` of
 * support/step-data.ts is typed with this example's parameter types, so a misspelt column type is a compile error.
 */
import { docStringOf } from "@autometa/core/gherkin";
import { ensure } from "@autometa/core";

import { Then, When } from "../suite";
import {
  OrderLine,
  OrderPayloadSchema,
  coordinates,
  orderJson,
  orderLine,
  priceBoard,
  receipt,
} from "../support/typed-tables";
import { readDocString, readTable, tableOf } from "../support/step-data";
import { recall } from "../world";

// --- tableOf: typed rows ----------------------------------------------------------

When(
  "I place these typed orders",
  async (world) => {
    const table = await readTable(world, tableOf({ drink: "string", size: "word", shots: "int" }));
    // { drink: string; size: string; shots: number }[]: shots is a number, not "2".
    world.state.playbookTyped = table.hashes();
  }
);

Then("the typed orders arrived as text, a size and a number", (world) => {
  const orders = recall(world.state, "playbookTyped") ?? [];
  ensure(orders.length).toBeGreaterThan(0);
  for (const order of orders) {
    ensure(typeof order.drink).toBe("string");
    ensure(["S", "M", "L"]).toContain(order.size);
    ensure(typeof order.shots).toBe("number");
  }
});

When(
  "I read these orders by column and by key",
  async (world) => {
    const table = await readTable(world, tableOf({ drink: "string", shots: "int" }));
    // column(name) gives that column's typed cells.
    ensure(table.column("shots")).toEqual([2, 1, 3]);
    // hashesBy(name) keys the typed rows by the text of that column.
    const byDrink = table.hashesBy("drink");
    ensure(byDrink["Latte"]).toEqual({ drink: "Latte", shots: 1 });
    ensure(byDrink["Mocha"]?.shots).toBe(3);
    // The grid accessors still show the feature file as written: strings.
    ensure(table.cell(1, 1)).toBe("2");
    ensure(table.row(0)).toEqual(["drink", "shots"]);
  }
);

When(
  "I read this staff list",
  async (world) => {
    const table = await readTable(world, tableOf({ reportsTo: "string", firstName: "string", age: "int" }));
    // "Reports To" and "First Name" match reportsTo and firstName; "age" matches as written.
    ensure(table.hashes()).toEqual([{ reportsTo: "Sam", firstName: "Kit", age: 31 }]);
  }
);

// --- parameter types in cells -----------------------------------------------------

When(
  "I read these requests",
  async (world) => {
    const table = await readTable(world, tableOf({ method: "httpMethod", region: "menuRegion", retries: "int", price: "float" }));
    // httpMethod and menuRegion are this example's own parameter types (support/parameter-types.ts);
    // int and float are built in. Each cell is matched whole and converted like step text.
    ensure(table.hashes()).toEqual([
      { method: "GET", region: "North", retries: 3, price: 3.2 },
      { method: "POST", region: "EU", retries: 0, price: 4.5 },
    ]);
  }
);

When(
  "the cells are read as they are written",
  async (world) => {
    const table = await readTable(world, tableOf({ quoted: "string", spaced: "string", anything: "" }));
    // {string} needs quotes in step text. In a cell it does not, and a quoted cell keeps its quotes.
    ensure(table.hashes()).toEqual([
      { quoted: '"Flat White"', spaced: "Flat White", anything: 'a, b and "c"' },
    ]);
  }
);

// --- empty cells ------------------------------------------------------------------

When(
  "I read this table with empty cells",
  async (world) => {
    const table = await readTable(world, tableOf({
      name: "string",
      nickname: "string",
      age: { type: "int", optional: true },
      notes: { type: "string", optional: true },
    }));
    const [lou, kit] = table.hashes();
    // A string column keeps an empty cell as "".
    ensure(lou?.nickname).toBe("");
    // An optional column gives undefined, and its type says so: number | undefined.
    ensure(lou?.age).toBeUndefined();
    ensure(lou?.notes).toBeUndefined();
    ensure(kit).toEqual({ name: "Kit", nickname: "K", age: 40, notes: "hi" });
  }
);

// --- transpose --------------------------------------------------------------------

When(
  "I read an order described by a vertical table",
  async (world) => {
    const table = await readTable(world, tableOf({ size: "word", shots: "int" }), { transpose: true });
    // The keys are in the first column. transpose: true turns them into headers first, so the
    // same declaration reads a horizontal or a vertical table.
    const [options] = table.hashes();
    ensure(options).toEqual({ size: "M", shots: 2 });
    ensure(table.raw()).toEqual([
      ["size", "shots"],
      ["M", "2"],
    ]);
  }
);

When(
  "I read two orders described by a vertical table",
  async (world) => {
    const table = await readTable(world, tableOf({ size: "word", shots: "int" }), { transpose: true });
    ensure(table.hashes()).toEqual([
      { size: "M", shots: 2 },
      { size: "L", shots: 1 },
    ]);
  }
);

// --- registered table types -------------------------------------------------------

When(
  "I place these order lines",
  async (world) => {
    const table = await readTable(world, orderLine);
    // table.value is OrderLine[]: converted before the handler ran.
    const lines = table.value;
    ensure(lines[0]).toBeInstanceOf(OrderLine);
    ensure(lines.map((line) => line.label)).toEqual(["2x Flat White (M)", "1x Latte (L)"]);
    // The typed rows are still there.
    ensure(table.hashes()[0]).toEqual({ drink: "Flat White", size: "M", shots: 2 });
  }
);

When(
  "I read these drop-off points",
  async (world) => {
    const table = await readTable(world, coordinates);
    ensure(table.value).toEqual([
      { lat: 51.5072, lon: -0.1276 },
      { lat: 48.8566, lon: 2.3522 },
    ]);
  }
);

When(
  "I read this price board",
  async (world) => {
    const table = await readTable(world, priceBoard);
    const board = table.value;
    ensure(board.get("Flat White")).toEqual({ S: "3.20", M: "3.60" });
  }
);

// --- an optional table ------------------------------------------------------------

When(
  "the step may have a table",
  async (world) => {
    const table = await readTable(world, tableOf({ a: "int" }).optional());
    // optional(): the step runs with or without a table, and table is TypedTable | undefined.
    if (table === undefined) {
      ensure((table !== undefined)).toBe(false);
      return;
    }
    ensure(table.hashes()).toEqual([{ a: 1 }]);
  }
);

// --- doc strings ------------------------------------------------------------------

When(
  "I read this note",
  async (world) => {
    const docString = await readDocString(world, docStringOf({ contentType: "text" }));
    ensure(docString.content).toBe("Two oat milk, one decaf.");
    ensure(docString.contentType).toBe("text");
  }
);

When(
  "I submit this typed order",
  async (world) => {
    const docString = await readDocString(world, docStringOf.json(OrderPayloadSchema));
    // docStringOf.json(Schema): parsed and checked before the step runs; value is OrderPayload.
    const order = docString.value;
    ensure(order).toEqual({ drink: "Latte", size: "L", shots: 1 });
    ensure(docString.contentType).toBe("json");
  }
);

When(
  "I submit this registered order",
  async (world) => {
    const docString = await readDocString(world, orderJson);
    ensure(docString.value).toEqual({ drink: "Mocha", size: "S", shots: 3 });
  }
);

When(
  "I read this receipt",
  async (world) => {
    const docString = await readDocString(world, receipt);
    ensure(docString.value).toEqual({ lines: ["1x Mocha", "Total: 3.60"], total: 2 });
  }
);

// --- a table and a doc string on one step ------------------------------------------

When(
  "I place these typed orders with a note",
  async (world) => {
    const table = await readTable(world, tableOf({ drink: "string", size: "word", shots: "int" }));
    const docString = await readDocString(world, docStringOf());
    // Each declaration types its own member; the order in the feature does not matter.
    ensure(table.column("shots").length).toBeGreaterThan(0);
    ensure(docString.content).toMatch(/call my name|Doc string first/);
  }
);
