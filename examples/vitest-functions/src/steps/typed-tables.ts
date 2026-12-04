/**
 * Playbook: declaring a step's table and doc string, and reading them typed.
 *
 * Scenarios: features/tables/typed-tables.feature
 *
 * A step's options declare its table (`{ table: tableOf({ ... }) }`) and doc string
 * (`{ docString: docStringOf(...) }`). `world.table` and `world.docString` are then typed from the
 * declaration, and read from the feature before the handler runs: a cell that does not fit its
 * column fails the step first, naming the cell. A step that declares nothing is unchanged and
 * reads its table with `world.runtime.requireDataTable()` (see data-tables.ts).
 *
 * Column types name parameter types, as in step text, and a cell must match whole. This example's
 * expression types are an open map, so a misspelt name is not a compile error here; with a closed
 * map of parameter types it is.
 */
import { Then, When, docStringOf, ensure, tableOf } from "../step-definitions";
import {
  OrderLine,
  OrderPayloadSchema,
  coordinates,
  orderJson,
  orderLine,
  priceBoard,
  receipt,
} from "../support/typed-tables";

// --- tableOf: typed rows ----------------------------------------------------------

When(
  "I place these typed orders",
  (world) => {
    // { drink: string; size: string; shots: number }[]: shots is a number, not "2".
    world.scenario.playbookTyped = world.table.hashes();
  },
  { table: tableOf({ drink: "string", size: "word", shots: "int" }) }
);

Then("the typed orders arrived as text, a size and a number", (world) => {
  const orders = world.scenario.playbookTyped ?? [];
  ensure(orders.length).toBeGreaterThan(0);
  for (const order of orders) {
    ensure(typeof order.drink).toBe("string");
    ensure(["S", "M", "L"]).toContain(order.size);
    ensure(typeof order.shots).toBe("number");
  }
});

When(
  "I read these orders by column and by key",
  (world) => {
    const { table } = world;
    // column(name) gives that column's typed cells.
    ensure(table.column("shots")).toEqual([2, 1, 3]);
    // hashesBy(name) keys the typed rows by the text of that column.
    const byDrink = table.hashesBy("drink");
    ensure(byDrink["Latte"]).toEqual({ drink: "Latte", shots: 1 });
    ensure(byDrink["Mocha"]?.shots).toBe(3);
    // The grid accessors still show the feature file as written: strings.
    ensure(table.cell(1, 1)).toBe("2");
    ensure(table.row(0)).toEqual(["drink", "shots"]);
  },
  { table: tableOf({ drink: "string", shots: "int" }) }
);

When(
  "I read this staff list",
  (world) => {
    // "Reports To" and "First Name" match reportsTo and firstName; "age" matches as written.
    ensure(world.table.hashes()).toEqual([{ reportsTo: "Sam", firstName: "Kit", age: 31 }]);
  },
  { table: tableOf({ reportsTo: "string", firstName: "string", age: "int" }) }
);

// --- parameter types in cells -----------------------------------------------------

When(
  "I read these requests",
  (world) => {
    // httpMethod and menuRegion are this example's own parameter types (support/parameter-types.ts);
    // int and float are built in. Each cell is matched whole and converted like step text.
    ensure(world.table.hashes()).toEqual([
      { method: "GET", region: "North", retries: 3, price: 3.2 },
      { method: "POST", region: "EU", retries: 0, price: 4.5 },
    ]);
  },
  { table: tableOf({ method: "httpMethod", region: "menuRegion", retries: "int", price: "float" }) }
);

When(
  "the cells are read as they are written",
  (world) => {
    // {string} needs quotes in step text. In a cell it does not, and a quoted cell keeps its quotes.
    ensure(world.table.hashes()).toEqual([
      { quoted: '"Flat White"', spaced: "Flat White", anything: 'a, b and "c"' },
    ]);
  },
  { table: tableOf({ quoted: "string", spaced: "string", anything: "" }) }
);

// --- empty cells ------------------------------------------------------------------

When(
  "I read this table with empty cells",
  (world) => {
    const [lou, kit] = world.table.hashes();
    // A string column keeps an empty cell as "".
    ensure(lou?.nickname).toBe("");
    // An optional column gives undefined, and its type says so: number | undefined.
    ensure(lou?.age).toBeUndefined();
    ensure(lou?.notes).toBeUndefined();
    ensure(kit).toEqual({ name: "Kit", nickname: "K", age: 40, notes: "hi" });
  },
  {
    table: tableOf({
      name: "string",
      nickname: "string",
      age: { type: "int", optional: true },
      notes: { type: "string", optional: true },
    }),
  }
);

// --- transpose --------------------------------------------------------------------

When(
  "I read an order described by a vertical table",
  (world) => {
    // The keys are in the first column. transpose: true turns them into headers first, so the
    // same declaration reads a horizontal or a vertical table.
    const [options] = world.table.hashes();
    ensure(options).toEqual({ size: "M", shots: 2 });
    ensure(world.table.raw()).toEqual([
      ["size", "shots"],
      ["M", "2"],
    ]);
  },
  { table: tableOf({ size: "word", shots: "int" }), transpose: true }
);

When(
  "I read two orders described by a vertical table",
  (world) => {
    ensure(world.table.hashes()).toEqual([
      { size: "M", shots: 2 },
      { size: "L", shots: 1 },
    ]);
  },
  { table: tableOf({ size: "word", shots: "int" }), transpose: true }
);

// --- registered table types -------------------------------------------------------

When(
  "I place these order lines",
  (world) => {
    // world.table.value is OrderLine[]: converted before the handler ran.
    const lines = world.table.value;
    ensure(lines[0]).toBeInstanceOf(OrderLine);
    ensure(lines.map((line) => line.label)).toEqual(["2x Flat White (M)", "1x Latte (L)"]);
    // The typed rows are still there.
    ensure(world.table.hashes()[0]).toEqual({ drink: "Flat White", size: "M", shots: 2 });
  },
  { table: orderLine }
);

When(
  "I read these drop-off points",
  (world) => {
    ensure(world.table.value).toEqual([
      { lat: 51.5072, lon: -0.1276 },
      { lat: 48.8566, lon: 2.3522 },
    ]);
  },
  { table: coordinates }
);

When(
  "I read this price board",
  (world) => {
    const board = world.table.value;
    ensure(board.get("Flat White")).toEqual({ S: "3.20", M: "3.60" });
  },
  { table: priceBoard }
);

// --- an optional table ------------------------------------------------------------

When(
  "the step may have a table",
  (world) => {
    // optional(): the step runs with or without a table, and table is TypedTable | undefined.
    if (world.table === undefined) {
      ensure(world.runtime.hasTable).toBe(false);
      return;
    }
    ensure(world.table.hashes()).toEqual([{ a: 1 }]);
  },
  { table: tableOf({ a: "int" }).optional() }
);

// --- doc strings ------------------------------------------------------------------

When(
  "I read this note",
  (world) => {
    ensure(world.docString.content).toBe("Two oat milk, one decaf.");
    ensure(world.docString.contentType).toBe("text");
  },
  { docString: docStringOf({ contentType: "text" }) }
);

When(
  "I submit this typed order",
  (world) => {
    // docStringOf.json(Schema): parsed and checked before the step runs; value is OrderPayload.
    const order = world.docString.value;
    ensure(order).toEqual({ drink: "Latte", size: "L", shots: 1 });
    ensure(world.docString.contentType).toBe("json");
  },
  { docString: docStringOf.json(OrderPayloadSchema) }
);

When(
  "I submit this registered order",
  (world) => {
    ensure(world.docString.value).toEqual({ drink: "Mocha", size: "S", shots: 3 });
  },
  { docString: orderJson }
);

When(
  "I read this receipt",
  (world) => {
    ensure(world.docString.value).toEqual({ lines: ["1x Mocha", "Total: 3.60"], total: 2 });
  },
  { docString: receipt }
);

// --- a table and a doc string on one step ------------------------------------------

When(
  "I place these typed orders with a note",
  (world) => {
    // Each declaration types its own member; the order in the feature does not matter.
    ensure(world.table.column("shots").length).toBeGreaterThan(0);
    ensure(world.docString.content).toMatch(/call my name|Doc string first/);
  },
  { table: tableOf({ drink: "string", size: "word", shots: "int" }), docString: docStringOf() }
);
