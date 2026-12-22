import {
  defineDocStringType,
  defineTableType,
  docStringOf,
  tableOf as builtInTableOf,
  type ConvertedDocString,
  type ConvertedTable,
  type DataTable,
  type DocString,
  type StandardSchemaV1,
  type TypedTable,
} from "@autometa/gherkin";

import type { StepRuntimeHelpers } from "@autometa/executor";

import { createRunner } from "../index";

// Type-level tests: checked by `pnpm type-check` (this file is not executed).

type Assert<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false;

declare function schema<Output, Input = unknown>(): StandardSchemaV1<Input, Output>;

interface BrewWorld {
  readonly drinks: string[];
}
type BrewTypes = {
  readonly drinkSize: "S" | "M" | "L";
  readonly roast: "light" | "dark";
};

const runner = createRunner<BrewWorld, BrewTypes>();
const { When, Then, tableOf } = runner;

// ---------- a declared table types world.table ----------
const OrderRows = tableOf({ drink: "string", size: "drinkSize", shots: "int" });
type Order = { drink: string; size: "S" | "M" | "L"; shots: number };

When(
  "I place these orders",
  (world) => {
    const rows = world.table.hashes();
    type _rows = Assert<Equal<typeof rows, Order[]>>;
    const sizes = world.table.column("size");
    type _sizes = Assert<Equal<typeof sizes, ("S" | "M" | "L")[]>>;
    const byDrink = world.table.hashesBy("drink");
    type _byDrink = Assert<Equal<typeof byDrink, Record<string, Order>>>;
    // The rest of the world is unchanged.
    const drinks = world.drinks;
    type _drinks = Assert<Equal<typeof drinks, string[]>>;
    // Grid accessors stay strings.
    const cell = world.table.cell(1, 2);
    type _cell = Assert<Equal<typeof cell, string>>;
  },
  { table: OrderRows }
);

// ---------- with expression arguments, and the runtime helpers ----------
When(
  "I place {int} orders for {drinkSize}",
  (count, size, world) => {
    type _args = Assert<Equal<[typeof count, typeof size], [number, "S" | "M" | "L"]>>;
    type _table = Assert<Equal<ReturnType<typeof world.table.hashes>, Order[]>>;
  },
  { table: OrderRows }
);
When(
  "I place orders with the runtime",
  (runtime: StepRuntimeHelpers, world: BrewWorld & { table: TypedTable<Order> }) => {
    type _hasTable = Assert<Equal<typeof runtime.hasTable, boolean>>;
    type _world = Assert<Equal<ReturnType<typeof world.table.hashes>, Order[]>>;
  },
  { table: OrderRows }
);
When(
  "I place orders in a function",
  function () {
    type _this = Assert<Equal<ReturnType<typeof this.table.hashes>, Order[]>>;
  },
  { table: OrderRows }
);

// ---------- other options still combine with a declaration ----------
When("a tagged table step", () => undefined, { table: OrderRows, tags: ["@slow"], timeout: "5s" });

// ---------- a table of strings, a row schema, optional ----------
When("any table", ({ table }) => {
  type _t = Assert<Equal<ReturnType<typeof table.hashes>, Record<string, string>[]>>;
}, { table: tableOf() });

const RowSchema = schema<{ drink: string; shots: number }, Record<string, string>>();
When("a row schema", ({ table }) => {
  type _r = Assert<Equal<ReturnType<typeof table.hashes>, { drink: string; shots: number }[]>>;
}, { table: tableOf.schema(RowSchema) });

When("an optional table", ({ table }) => {
  type _o = Assert<Equal<typeof table, TypedTable<Order> | undefined>>;
  if (table) {
    table.hashes();
  }
  // @ts-expect-error the table may be undefined
  table.hashes();
}, { table: OrderRows.optional() });

// ---------- columns: optional, header, schema ----------
const Money = schema<{ amount: number }, string>();
When("a rich spec", ({ table }) => {
  type _r = Assert<
    Equal<
      ReturnType<typeof table.hashes>[number],
      {
        reportsTo: string;
        notes: string | undefined;
        salary: { amount: number };
        roast: "light" | "dark";
      }
    >
  >;
}, {
  table: tableOf({
    reportsTo: { type: "string", header: "Reports To" },
    notes: { type: "string", optional: true },
    salary: Money,
    roast: "roast",
  }),
});

// A misspelt type name is an error where the spec is written, naming the column.
// @ts-expect-error Unknown parameter type 'drinkSiz' in column 'size'
tableOf({ size: "drinkSiz" });
// A name the runner does not know is an error, even one the built-in tableOf could not know either.
builtInTableOf({ size: "int" });
// @ts-expect-error the built-in tableOf does not know this runner's parameter types
builtInTableOf({ size: "drinkSize" });

// ---------- transpose ----------
When("a vertical table", ({ table }) => {
  const [options] = table.hashes();
  type _o = Assert<Equal<typeof options, { size: "S" | "M" | "L"; shots: number } | undefined>>;
}, { table: tableOf({ size: "drinkSize", shots: "int" }), transpose: true });

// An open key/value table: the unnamed columns are read with a cell type, the runner's own included.
When("an open vertical table", ({ table }) => {
  const [fields] = table.hashes();
  type _fields = Assert<Equal<typeof fields, Record<string, unknown> | undefined>>;
}, { table: tableOf({}, { extraColumns: "json" }), transpose: true });
When("an open table of sizes", ({ table }) => {
  const [row] = table.hashes();
  type _row = Assert<Equal<typeof row, ({ shots: number } & Record<string, "S" | "M" | "L">) | undefined>>;
  const sizes = table.column("anything");
  type _column = Assert<Equal<typeof sizes, ("S" | "M" | "L")[]>>;
}, { table: tableOf({ shots: "int" }, { extraColumns: "drinkSize" }) });
// @ts-expect-error Unknown parameter type 'drinkSiz' in extraColumns
tableOf({}, { extraColumns: "drinkSiz" });

// @ts-expect-error transpose needs a table option
When("transpose alone", () => undefined, { transpose: true });
// @ts-expect-error transpose needs a table option, even with a doc string
When("transpose and doc string", () => undefined, { docString: docStringOf(), transpose: true });

// ---------- registered table types ----------
class OrderLine {
  constructor(readonly drink: string) {}
}
const orderLine = defineTableType({
  name: "orderLine",
  columns: { drink: "string", shots: "int" },
  entry: (row) => new OrderLine(row.drink),
});
When("order lines", ({ table }) => {
  type _v = Assert<Equal<typeof table.value, OrderLine[]>>;
  type _h = Assert<Equal<ReturnType<typeof table.hashes>, { drink: string; shots: number }[]>>;
  type _t = Assert<Equal<typeof table, ConvertedTable<{ drink: string; shots: number }, OrderLine[]>>>;
}, { table: orderLine });

const whole = defineTableType({ name: "whole", table: (t) => t.height });
When("a whole-table type", ({ table }) => {
  type _v = Assert<Equal<typeof table.value, number>>;
}, { table: whole });

const optionalLines = orderLine.optional();
When("optional lines", ({ table }) => {
  type _o = Assert<Equal<undefined extends typeof table ? true : false, true>>;
}, { table: optionalLines });

// ---------- doc strings ----------
When("a doc string", ({ docString }) => {
  type _t = Assert<Equal<typeof docString, DocString>>;
  type _f = Assert<Equal<[typeof docString.content, typeof docString.contentType], [string, string | undefined]>>;
}, { docString: docStringOf() });

const Note = schema<{ text: string }>();
When("a json doc string", ({ docString }) => {
  type _j = Assert<Equal<typeof docString, ConvertedDocString<{ text: string }>>>;
  type _v = Assert<Equal<typeof docString.value, { text: string }>>;
}, { docString: docStringOf.json(Note) });

When("an untyped json doc string", ({ docString }) => {
  type _v = Assert<Equal<typeof docString.value, unknown>>;
}, { docString: docStringOf.json() });

const orderJson = defineDocStringType({ name: "orderJson", contentType: "json", schema: Note });
When("a registered doc string", ({ docString }) => {
  type _v = Assert<Equal<typeof docString.value, { text: string }>>;
}, { docString: orderJson });

When("an optional doc string", ({ docString }) => {
  type _o = Assert<Equal<typeof docString, DocString | undefined>>;
}, { docString: docStringOf().optional() });

// ---------- both on one step ----------
When("a table and a doc string", ({ table, docString }) => {
  type _t = Assert<Equal<ReturnType<typeof table.hashes>, Order[]>>;
  type _d = Assert<Equal<typeof docString, DocString>>;
}, { table: OrderRows, docString: docStringOf() });

// ---------- a step that declares nothing is unchanged ----------
When("no declaration", (world) => {
  type _w = Assert<Equal<typeof world, BrewWorld>>;
  // @ts-expect-error the world has no table unless the step declares one
  world.table;
});
When("plain options", (world) => {
  // @ts-expect-error the world has no doc string unless the step declares one
  world.docString;
}, { tags: ["@a"] });
Then("a handler with {int} argument", (count: number) => {
  type _c = Assert<Equal<typeof count, number>>;
});

// A table-only step has no docString member.
When("table only", (world) => {
  // @ts-expect-error not declared
  world.docString;
}, { table: OrderRows });

// ---------- a declared member replaces a world member of the same name ----------
interface ShadowWorld {
  readonly table: DataTable;
  readonly docString: string;
  readonly drinks: string[];
}

const shadow = createRunner<ShadowWorld, BrewTypes>();
const OptionalOrders = shadow.tableOf({ drink: "string", shots: "int" }).optional();
type OptionalRow = { drink: string; shots: number };

// A required declaration wins over the world's own `table`.
shadow.When(
  "required table over a world table",
  (world) => {
    type _table = Assert<Equal<typeof world.table, TypedTable<OptionalRow>>>;
    const rows = world.table.hashes();
    type _rows = Assert<Equal<typeof rows, OptionalRow[]>>;
    // the other world members are untouched, including the one not declared
    type _doc = Assert<Equal<typeof world.docString, string>>;
    type _drinks = Assert<Equal<typeof world.drinks, string[]>>;
  },
  { table: shadow.tableOf({ drink: "string", shots: "int" }) }
);

// An optional declaration makes `table` possibly undefined, though the world's is required.
shadow.When(
  "optional table over a world table",
  (world) => {
    type _table = Assert<Equal<typeof world.table, TypedTable<OptionalRow> | undefined>>;
    // @ts-expect-error world.table is possibly undefined for this step
    world.table.hashes();
    const rows = world.table?.hashes();
    type _rows = Assert<Equal<typeof rows, OptionalRow[] | undefined>>;
    type _doc = Assert<Equal<typeof world.docString, string>>;
  },
  { table: OptionalOrders }
);

// The same for docString.
shadow.When(
  "optional doc string over a world doc string",
  (world) => {
    type _doc = Assert<Equal<typeof world.docString, DocString | undefined>>;
    // @ts-expect-error world.docString is possibly undefined for this step
    world.docString.content;
    const content = world.docString?.content;
    type _content = Assert<Equal<typeof content, string | undefined>>;
    type _table = Assert<Equal<typeof world.table, DataTable>>;
  },
  { docString: docStringOf().optional() }
);

shadow.When(
  "required doc string over a world doc string",
  (world) => {
    type _doc = Assert<Equal<typeof world.docString, DocString>>;
    type _content = Assert<Equal<typeof world.docString.content, string>>;
  },
  { docString: docStringOf() }
);

// Declaring both replaces both.
shadow.When(
  "both over a world with both",
  (world) => {
    type _table = Assert<Equal<typeof world.table, TypedTable<OptionalRow> | undefined>>;
    type _doc = Assert<Equal<typeof world.docString, ConvertedDocString<{ text: string }>>>;
  },
  { table: OptionalOrders, docString: docStringOf.json(Note) }
);

// A step that declares nothing keeps the world as it is.
shadow.When("declares nothing", (world) => {
  type _world = Assert<Equal<typeof world, ShadowWorld>>;
  type _table = Assert<Equal<typeof world.table, DataTable>>;
  type _doc = Assert<Equal<typeof world.docString, string>>;
});
shadow.When("declares only plain options", (world) => {
  type _world = Assert<Equal<typeof world, ShadowWorld>>;
}, { timeout: 1000 });

// The runtime-helper overload and `this` agree.
shadow.When(
  "optional table with a function handler",
  function (this: unknown, world: unknown) {
    return [this, world];
  },
  { table: OptionalOrders }
);
