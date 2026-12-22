---
title: "Data tables"
sidebar_label: "Tables and doc strings"
description: "Read data tables and doc strings in a step as typed values."
slug: /reference/api/data-tables
---

# Data tables

A step that reads a table declares it in its options, `{ table: tableOf() }`, and the table reaches the step code as
`table` on the world: a grid of strings with the accessors cucumber-js has, the ones Cucumber-JVM adds, and `hashesBy`
for tables keyed by a column. A step that declares no table has none: a feature that gives it one fails the step
([AM2302](../technical/error-codes.md#am2302)). The table matchers `toMatchTable`, `toMatchTableInAnyOrder` and
`toContainTableRows` compare it with real data.

```gherkin
When I place these orders
  | drink      | size | shots |
  | Flat White | M    | 2     |
  | Latte      | L    | 1     |
```

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";

interface Order { drink: string; size: string; shots: number }

/** An in-memory order book, new for each scenario. */
class OrderBook {
  private readonly placed: Order[] = [];

  place(order: Order): void {
    this.placed.push(order);
  }

  placeAll(orders: Order[]): void {
    for (const order of orders) this.place(order);
  }
}

export const root = defineSuite({
  fixtures({ fixture }) {
    return { orders: fixture(() => new OrderBook()) };
  },
});
export const { When, tableOf } = root;

When("I place these orders", { table: tableOf() }, async ({ table, app }) => {
  for (const order of table.hashes()) {
    // { drink: "Flat White", size: "M", shots: "2" }
    await app.orders.place({ drink: order.drink, size: order.size, shots: Number(order.shots) });
  }
});
```

- The option is `{ table: tableOf() }`: the step says it reads a table, and `table` on its world is that table, not
  `undefined`. A step that may or may not be given one declares `tableOf().optional()`, and `table` is then
  `DataTable | undefined`. A table the step declares and the feature does not give is [AM2301](../technical/error-codes.md#am2301).
- **With no columns named, every cell is a string.** Nothing is coerced: `"02"` stays `"02"` and `"true"` stays
  `"true"`. Name the columns, `tableOf({ shots: "int" })`, to have them converted before the step runs (see
  [Typed tables](#typed-tables)), or convert a cell yourself (`Number(order.shots)`) so the conversion is visible.
- The class is `DataTable` from `@autometa/gherkin` (also available as `@autometa/autometa/gherkin`); a declared table
  has all its accessors, and `hashes()`, `column()` and `hashesBy()` are typed by the declaration.
- The snippets below call the accessors on `table`; in a step that is the `table` destructured from the world, as
  above, from a step that declares `{ table: tableOf() }`.
- A step that declares no table has no table, so `table` on its world is not a `DataTable`: reading it is a compile
  error, and a feature that gives the step one fails it when it starts.

Autometa parses Gherkin with `@cucumber/gherkin` 43 and `@cucumber/messages` 35. Free-text descriptions may contain
`#` comment lines (supported since Gherkin 31); they are not part of the description.

## Typed tables

`tableOf` names the columns a step reads and the type of each. Every cell is matched whole against its column's
type, as step text is matched against a parameter type, and converted before the handler runs, so a step
receives typed rows:

```ts
When(
  "I place these orders",
  { table: tableOf({ drink: "string", size: "word", shots: "int" }) },
  async ({ table, app }) => {
    // table.hashes() is { drink: string; size: string; shots: number }[]: shots is 2, not "2"
    await app.orders.placeAll(table.hashes());
  }
);
```

- `tableOf` is a member of the node (`export const { When, tableOf } = root`), so a column can name any parameter
  type the node or an ancestor registers (`region: "menuRegion"`), and a misspelt type is a compile error. The
  `tableOf` that `@autometa/gherkin` exports takes the built-in types.
- A header is matched to a key without regard to case or spacing: `Reports To` is `reportsTo`. A column may be
  `{ type: "int", optional: true }` for a cell that may be empty (`number | undefined`).
- A column the declaration does not name is an error ([AM2304](../technical/error-codes.md#am2304)) unless the declaration
  says what to do: `{ extraColumns: "ignore" }` skips it, and `{ extraColumns: "json" }` (or any cell type) reads it, for
  a table whose columns are not known in advance: [open tables](#open-tables-extracolumns-with-a-cell-type).
- `.optional()` on a declaration is for a step that runs with or without a table; `{ transpose: true }` beside the
  declaration reads a vertical table.
- A table that does not fit fails the step before its handler runs, with an error that names the cell
  ([AM2303](../technical/error-codes.md#am2303) to [AM2312](../technical/error-codes.md#am2312)). A header that does not fit the
  declared columns ([AM2303](../technical/error-codes.md#am2303), [AM2304](../technical/error-codes.md#am2304),
  [AM2312](../technical/error-codes.md#am2312)) is also found by `autometa verify`, before a run, at the feature line.

### Registered table types

`defineTableType` declares how a table becomes one value, once, at the top level of a module: a class per row
(`entry`), a function of a row's cells (`row`, for a headerless table), or a function of the whole table (`table`).
A type is registered where a node is declared (`tableTypes`), and a step of that node, or below it, names it:

```ts
export const orderLine = defineTableType({
  name: "orderLine",
  columns: { drink: "string", size: "word", shots: "int" },
  entry: (row) => new OrderLine(row.drink, row.size, row.shots),
});

export const root = defineSuite({ tableTypes: [orderLine] });
export const { When } = root;

When("I place these order lines", { table: orderLine }, ({ table }) => {
  table.value;      // OrderLine[]
  table.hashes();   // the typed rows are still there
});
```

`columns` may be empty and `extraColumns` a cell type, for a type that converts an open table: a key/value table read with `transpose: true`, [as `tableOf` reads it](#open-tables-extracolumns-with-a-cell-type).

A step that names a type its node and its ancestors do not list is a compile error ([AM2502](../technical/error-codes.md#am2502)
where it is not type-checked).

A converter runs before the handler with the step's world as `this`, so it can read the node's fixtures (`this.app.menu`). The
fixtures it names are made first, as the handler's are, so an asynchronous one is ready when the converter reads it.

### JSON cells: absent, null or a value

A column of type `json` reads each cell as the value it stands for, so one table can say that a field is missing, is `null`, is a number, or is text, in the same words. It is built in: `tableOf({ drink: "json" })` needs no registration, and a runner that registers a parameter type called `json` reads the cells itself.

A cell is, in this order:

| The cell | The value |
| --- | --- |
| `#null` | `null` |
| `#notpresent` | no value: the row has no such key |
| `\#null`, `\#notpresent` | the text `#null`, `#notpresent` |
| `\\#null` | the text `\#null`: each backslash is one level of escape |
| `200`, `-1.5`, `2e3` | a number (JSON's grammar: `007` and `1,5` are text) |
| `true`, `false` | a boolean |
| `"200"` | the text 200: a JSON string in double quotes is always text, `"#null"` included |
| `{"decaf":true}`, `[1, 2]` | an object or an array, in which `#null` and `#notpresent` are read the same way |
| anything else | the text as written: `Flat White`, `yes`, `null`, `#fff`, an empty cell |

It is JSON's own reading, not a guess: no words to booleans, no locales, no dates. A cell that opens like JSON (`{`, `[` or a double quote) and is not valid JSON, such as `"unfinished`, fails with [`AM2305`](../technical/error-codes.md#am2305), naming the cell, so a typo is not read as text.

The row is typed to match. A `json` column is `unknown`, and its key is optional, because a cell of `#notpresent` leaves it out of the row (`hashes()` returns objects without the key, and `column("drink")` has `undefined` there):

```ts title="src/groups/api/technical/orders.steps.ts" file=examples/suite-tree-cafe/src/groups/api/technical/orders.steps.ts region=json-columns
// Every column is `json`: a cell is `#null`, `#notpresent`, a JSON value, or else text. One table row can then say a field is
// absent, null, the wrong type or fine, in the same words the technical steps use in a request. The row is typed
// `{ drink?: unknown; quantity?: unknown }`: a key a cell left out with `#notpresent` is not in it.
When("I place an order with:", { table: tableOf({ drink: "json", quantity: "json" }) }, async ({ table, ordersApi }) => {
  const [order] = table.hashes();
  await ordersApi.route("orders").data(order).post();
});
```

A Scenario Outline then breaks one field at a time, in the three ways a request can be wrong, without a word of the suite's own for "missing" or "blank":

```gherkin title="src/groups/api/technical/technical.feature" file=examples/suite-tree-cafe/src/groups/api/technical/technical.feature region=json-outline
Scenario Outline: An order whose <case> is wrong, in the words a request uses
  When I place an order with:
    | drink   | quantity   |
    | <drink> | <quantity> |
  Then the cafe refuses the order

  Examples:
    | case                | drink       | quantity    |
    | drink is absent     | #notpresent | 2           |
    | drink is null       | #null       | 2           |
    | drink is a number   | 42          | 2           |
    | quantity is null    | latte       | #null       |
    | quantity is text    | latte       | two         |
    | quantity is a quote | latte       | "2"         |

Scenario Outline: A valid order is taken whatever else is left out
  When I place an order with:
    | drink   | quantity   |
    | <drink> | <quantity> |
  Then the cafe takes the order

  Examples:
    | drink | quantity    |
    | latte | 2           |
    | latte | #notpresent |
```

The [technical HTTP steps](../../how-to/http-and-apis/technical-http-steps.md#null-absent-and-the-overlay-step) read the same words in a request: `#null` and `#notpresent` in a body, and the value column of `Given the request body is the file {string} with:`. `absent` and `isAbsent` are exported from `@autometa/gherkin` for code that reads a cell the same way: `readJsonCell(cell)` is `{ ok: true, value }` or `{ ok: false, reason }`, with `null` for `#null` and `absent` for a cell that is `#notpresent`. A suite that reads a cell once and passes it on can keep the markers as values of their own with `parseJsonCell(cell)` (`nullMarker` and `absent`), `readMarker(text)` for one text, and `plainValue(value)` to turn them into `null` and "no key" for whoever is handed the value. A text is never read twice, so a quoted `"#null"` is never changed on the way.

### Doc strings

`docStringOf` is for the doc string what `tableOf` is for the table. The step reads an object: `content` is the text,
`contentType` is what follows the opening `"""` (`json` in `"""json`), and `value` is there when the declaration
converts the text:

```ts
When("I read this note", { docString: docStringOf() }, ({ docString }) => {
  docString.content;       // "Two oat milk, one decaf."
  docString.contentType;   // string | undefined
});

When("I submit this order", { docString: docStringOf.json(OrderSchema) }, ({ docString }) => {
  docString.value;         // the JSON, parsed and checked by any Standard Schema
});
```

`defineDocStringType` (a `contentType`, a `schema` or a `transformer`) registers a type the same way as a table
type, `docStringTypes: [orderJson]`. A step that declares no doc string has none, and a feature that gives it one fails
it ([AM2309](../technical/error-codes.md#am2309)).

### Open tables: `extraColumns` with a cell type

A table whose columns are not known in advance (a `| field | value |` table of any fields, or a grid whose columns are whatever the scenario names) has no keys to declare. `extraColumns` takes a cell type, and every column the spec does not name is read with it. The type is any a named column takes: a built-in (`"json"`, `"string"`, `"int"`, `"float"`...), a parameter type of the runner by name, a parameter type as a value, or a Standard Schema.

```gherkin
When I place an order with
  | status   | paid                  |
  | total    | 12.5                  |
  | coupon   | #null                 |
  | gift     | #notpresent           |
  | lines    | [{"sku":"a","qty":2}] |
```

```ts
When("I place an order with", { table: tableOf({}, { extraColumns: "json" }), transpose: true }, async ({ table, shop }) => {
  const [order] = table.hashes();
  // { status: "paid", total: 12.5, coupon: null, lines: [{ sku: "a", qty: 2 }] }
  // `gift` is not a key: `#notpresent` leaves it out
  await shop.orders.place(order);
});
```

- The key is the header as written (`Unit Price` stays `Unit Price`: it is not camel-cased, because it is data and not a name the step declares), and `#null`, `#notpresent`, numbers, booleans, objects and arrays read as in a [`json` column](#json-cells-absent-null-or-a-value). A cell that is not valid JSON fails with [`AM2305`](../technical/error-codes.md#am2305), naming the cell.
- `transpose: true` reads a vertical table the same way: the first column holds the keys, so the example above is one record. Without it, the header row holds the keys and each body row is a record.
- Named columns keep their own types, beside the open ones: `tableOf({ id: "int" }, { extraColumns: "json" })` reads `id` as a number and every other column as JSON. A header that reads as a named column (`ID`, `id`) is that column, not an extra one.
- The row is typed `RowOf<S> & Record<string, T>`, where `T` is the extra type's value type: `Record<string, unknown>` for `"json"` (and for a table of only extras), `{ id: number } & Record<string, unknown>` with the named column above. A misspelt type name is a compile error, as it is in a named column. `column(key)` and `hashesBy(key)` take any of the table's keys.
- `"error"` (the default) and `"ignore"` are the modes, so no type can be called either.
- Two headers that are the same key (`| total | total |`), or a header that is the key of a column the step names by another header, fail with [`AM2312`](../technical/error-codes.md#am2312). A declared column the table lacks is still [`AM2303`](../technical/error-codes.md#am2303). `autometa verify` makes the same checks on the header before a run, and does not report an unnamed column as [`AM2304`](../technical/error-codes.md#am2304) when `extraColumns` is a type or `"ignore"`.
- An empty cell is read by the type: text for `"string"` and `"json"`, and [`AM2306`](../technical/error-codes.md#am2306) for a type that cannot read it (`"int"`).
- A [registered table type](#registered-table-types) takes `extraColumns` exactly as `tableOf` does, with the same values and the same checks, and its `entry` converter is given the open row: `defineTableType({ name: "fields", columns: { id: "int" }, extraColumns: "json", entry: (row) => row })` converts rows typed `{ id: number } & Record<string, unknown>`. `table.hashes()` is typed the same.

#### JSON in step text

There is no built-in `{json}` parameter type: JSON in step text is ambiguous to match (a quoted string, a number and a word all look alike), so `json` is a table cell type only. A suite that wants a JSON value in an expression, in an outline's cell for example, defines the type it needs in one line over the same reading, `readJsonCell`:

```ts title="src/parameter-types.ts"
import { defineParameterType } from "@autometa/autometa";
import { readJsonCell } from "@autometa/autometa/gherkin";

// {jsonValue} reads what a `json` table cell reads: 2, true, "text", {"a":1}, [1, 2], #null.
export const jsonValue = defineParameterType({
  name: "jsonValue",
  regexp: /\{.*\}|\[.*\]|"[^"]*"|[^\s"]+/,
  transformer: (text: string) => {
    const read = readJsonCell(text);
    if (!read.ok) {
      throw new Error(read.reason);
    }
    return read.value;
  },
});
```

```ts
Then("the order total is {jsonValue}", (expected: unknown, { shop }) => {
  // "the order total is 12.5" -> 12.5, and `the order total is #null` -> null
});
```

Name it for what it reads (`jsonValue`): a type called `json` is read by a [table's `json` columns](#json-cells-absent-null-or-a-value) too, in place of the built-in reading.

### Unknown keys

A definition that names a key it does not take throws a `StepDataDefinitionError` (a `DiagnosticError`, not a `TypeError`; `error.code` is [`AM2313`](../technical/error-codes.md#am2313)) when its file loads, naming the nearest key it may have meant and the keys it does take. Each call below refuses its own keys this way:

- `tableOf(columns, options)` takes `extraColumns`, and `tableOf(...)` with `{ extraColumn: "ignore" }` fails with:
  `AM2313: tableOf(columns, options): unknown option 'extraColumn' (did you mean 'extraColumns'?). The only option is 'extraColumns'.`
- `tableOf.schema(schema, options)` takes `headers`, and `{ header: {...} }` fails with:
  `AM2313: tableOf.schema(schema, options): unknown option 'header' (did you mean 'headers'?). The only option is 'headers'.`
- `defineTableType({ name, ... })` takes `name`, `columns`, `extraColumns`, `entry`, `row` and `table`, and a
  `colums` key fails with:
  `AM2313: defineTableType('orderLine'): unknown key 'colums' (did you mean 'columns'?). The keys are 'name', 'columns', 'extraColumns', 'entry', 'row' and 'table'.`
- `defineDocStringType({ name, ... })` takes `name`, `contentType`, `transformer` and `schema`, and a `contenttype`
  key fails with:
  `AM2313: defineDocStringType('orderJson'): unknown key 'contenttype' (did you mean 'contentType'?). The keys are 'name', 'contentType', 'transformer' and 'schema'.`

A key with no near miss is listed as unknown with the keys the call takes, and several unknown keys are listed in the
order they are written. The other mistakes in a definition (no name, neither or both of `transformer` and `schema`, a schema that is not a Standard Schema) carry the same code.

### Error codes

A `DataTable` accessor that is used wrongly throws a `StepDataError` (`@autometa/gherkin`, `error.code`) with a stable
code at the start of its message. The [error-code registry](../technical/error-codes.md#am33xx-step-data-conversion) has a section
for it with a message, a trigger and a fix.

| Code | When |
| --- | --- |
| `AM3303` | a `DataTable` accessor was used wrongly: an index outside the table, a missing or repeated header, `rowsHash()` on a table that is not two columns wide |

## A table and a doc string on one step

A step can carry a table and a doc string together (Gherkin 42 and later), written in either order. The step declares
both, `{ table: tableOf(), docString: docStringOf() }`; the table is `table` and the doc string is `docString`, an
object with `content` and `contentType`. They are separate and reading one never clears the other.

```gherkin
When I place these orders with a note
  | drink      | size | shots |
  | Flat White | M    | 2     |
  | Latte      | L    | 1     |
  """
  Two oat milk, one decaf.
  """
```

```ts
When(
  "I place these orders with a note",
  { table: tableOf(), docString: docStringOf() },
  async ({ table, docString }) => {
    const orders = table.hashes();
    const note = docString.content; // "Two oat milk, one decaf."
  }
);
```

With the doc string first and a media type after the opening delimiter, the same step reads the same way. The media
type is `docString.contentType` (`"json"` here), and is kept in the feature file's AST and in the step event:

```gherkin
When I place these orders with a JSON note
  """json
  { "note": "no sugar" }
  """
  | drink      | size | shots |
  | Flat White | M    | 2     |
```

In a scenario outline, `<placeholders>` are replaced in the table cells and in the doc string. Both arguments are
also on the step in the Simple AST (`dataTable` and `docString`), on the pickle step, and in the `table` and
`docstring` fields of the step event envelope.

## Which numbers count what

> **Numbers are grid positions. Names are headers.**

The header row is **row 0**, exactly as in `raw()` and in Cucumber-JVM. `cell(1, 2)` is `raw()[1][2]`. A name
(`column("size")`, `hashesBy("drink")`) always means a header.

## The cucumber-js core

These five methods behave exactly as they do in cucumber-js.

```gherkin
Then the table reads like cucumber-js
  | drink      | size | shots |
  | Flat White | M    | 2     |
  | Latte      | L    | 1     |
  | Mocha      | S    | 1     |
```

| Method | Returns | For the table above |
| --- | --- | --- |
| `raw()` | every row, header included | `[["drink", "size", "shots"], ["Flat White", "M", "2"], ...]` |
| `rows()` | every row except the first | `[["Flat White", "M", "2"], ["Latte", "L", "1"], ["Mocha", "S", "1"]]` |
| `hashes()` | one object per body row, keyed by the header | `[{ drink: "Flat White", size: "M", shots: "2" }, ...]` |
| `rowsHash()` | a two-column table as one object | throws here: it needs exactly two columns |
| `transpose()` | a new table with rows and columns swapped | `[["drink", "Flat White", "Latte", "Mocha"], ["size", "M", "L", "S"], ...]` |

```ts
table.raw();    // string[][]
table.rows();   // string[][], no header
table.hashes(); // Record<string, string>[]
```

`rowsHash()` reads a two-column key/value table:

```gherkin
Then the environment is configured
  | region   | UK  |
  | currency | GBP |
  | retries  | 02  |
```

```ts
table.rowsHash(); // { region: "UK", currency: "GBP", retries: "02" }
```

If a header appears twice, `hashes()` keeps the last column's value, as cucumber-js does. `raw()`, `rows()` and
`row()` return copies, so editing a result never changes the table.

## The Cucumber-JVM accessors

```gherkin
Then the table reads by grid position
  | drink      | size | shots |
  | Flat White | M    | 2     |
  | Latte      | L    | 1     |
  | Mocha      | S    | 1     |
```

| Call | Returns | For the table above |
| --- | --- | --- |
| `height` | rows, header included | `4` |
| `width` | columns | `3` |
| `isEmpty` | no rows or no columns | `false` |
| `row(0)` | grid row 0: the header | `["drink", "size", "shots"]` |
| `row(2)` | grid row 2 | `["Latte", "L", "1"]` |
| `cell(1, 2)` | grid row 1, column 2 | `"2"` |
| `column(1)` | grid column 1, header cell included | `["size", "M", "L", "S"]` |
| `column("size")` | the cells below the header `size` | `["M", "L", "S"]` |
| `subTable(1, 0)` | rows 1 to the end, columns 0 to the end | the table without its header |
| `subTable(1, 1, 3, 3)` | rows 1 to 2, columns 1 to 2 | `[["M", "2"], ["L", "1"]]` |

```ts

table.height;               // 4
table.cell(1, 2);           // "2"
table.column(1);            // ["size", "M", "L", "S"]   (by position: the header cell is there)
table.column("size");       // ["M", "L", "S"]            (by name: only the cells below it)
table.subTable(1, 0).raw(); // the body rows, as a table
```

- `subTable(fromRow, fromColumn, toRow?, toColumn?)`: the `from` positions are inclusive, the `to` positions are
  exclusive and default to the edge of the table. It returns a `DataTable`, so every accessor works on it.
- There is no `rows(from, to)` or `columns(from, to)`: `subTable` does both, and `rows()` keeps cucumber-js's
  meaning.
- There is no `cell(row, "size")`. A row number there would have to mean "data row" while `cell(1, 2)` means "grid
  row". Use `hashes()[0].size`, which has no off-by-one.

### Reading outside the table

Out of range is an error with the table's size, never `undefined`:

```ts
table.cell(5, 0);
// AM3303: cell(5, 0) is outside the table: it has 3 rows (0–2; row 0 is the header) and 3 columns (0–2).

table.column("sizes");
// AM3303: column("sizes"): this table has no header "sizes". Its headers are: "drink", "size", "shots".

table.subTable(0, 0, 9, 3);
// AM3303: subTable(0, 0, 9, 3): toRow is 9, but it must be a whole number from 0 to 3 (this table has 3 rows ...
```

`rowsHash()` on a table that is not two columns wide is the same error:

```ts
table.rowsHash(); // the drinks table has three columns
// AM3303: rowsHash() needs a table whose rows all have exactly two columns (a key and a value): row 0 has 3.
```

The error is a `StepDataError` with `code: "AM3303"`, so a test can check `error.code` instead of the text.

`column("a")` also refuses a header that appears in two columns (`the header "a" appears in columns 0 and 2`):
read one by position instead.

### Empty, header-only and ragged tables

| Table | `height` | `isEmpty` | `hashes()` | `column("size")` |
| --- | --- | --- | --- | --- |
| no rows | `0` | `true` | `[]` | error: no header `size` |
| a header row only | `1` | `false` | `[]` | `[]` |
| a row of empty cells | `2` | `false` | `[{ drink: "", size: "" }]` | `[""]` |

An empty cell is `""`, as in cucumber-js. Gherkin rejects a table whose rows have different numbers of cells, so
the `DataTable` constructor does too (`row 1 has 1 and row 0 has 2`).

## Vertical tables: `transpose: true`

A vertical table keeps its keys in the first column:

```gherkin
When I place an order for "Flat White" described by a vertical table
  | size  | M |
  | shots | 2 |
```

Declare it transposed, `{ transpose: true }` beside the table. The keys become headers, so `hashes()` reads it like any
other table, and a typed declaration, `tableOf({ size: "word", shots: "int" })`, types the result:

```ts
When(
  "I place an order for {string} described by a vertical table",
  { table: tableOf(), transpose: true },
  (drink: string, { table }) => {
    const [options] = table.hashes();
    // options is { size: "M", shots: "2" }
  }
);
```

- The declaration's `transpose: true` reads the table transposed. `transpose()` on a table you already have does the
  same by hand. It returns a new table with rows and columns swapped, so `raw()`, `height`, `hashes()` and every other
  accessor of the result see the transposed table. The original is unchanged.
- A vertical table with several value columns gives one record per column:

  ```gherkin
  | size  | M | L |
  | shots | 2 | 1 |
  ```

  ```ts
  table.hashes();   // the step declares { table: tableOf(), transpose: true }
  // [{ size: "M", shots: "2" }, { size: "L", shots: "1" }]
  ```

- `rowsHash()` stays the quickest read for a two-column key/value table of strings. For one whose fields are any, with
  JSON values and the `#null` and `#notpresent` markers, declare `tableOf({}, { extraColumns: "json" })` with
  `transpose: true`: [open tables](#open-tables-extracolumns-with-a-cell-type).
- `transpose()` is Cucumber-JVM's `@Transpose`.

## Keyed records: `hashesBy`

`hashesBy()` keys each body row by one column. It replaces the older matrix table and its `getCell`.

```gherkin
Then the menu prices read by drink and size
  |            | S    | M    | L    |
  | Flat White | 3.20 | 3.60 | 4.00 |
  | Latte      | 3.40 | 3.90 | 4.30 |
```

```ts
const prices = table.hashesBy();
// {
//   "Flat White": { S: "3.20", M: "3.60", L: "4.00" },
//   Latte:        { S: "3.40", M: "3.90", L: "4.30" },
// }
prices["Latte"]?.["M"]; // "3.90"   (the matrix table wrote getCell("Latte", "M"))
```

- **With no argument the key is the first column.** `hashesBy("drink")` names a header and `hashesBy(0)` a grid
  column.
- **A blank header on the key column leaves that column out of each record** (the corner cell above). A key
  column with a name keeps its cell in the record:

  ```gherkin
  | drink      | size | shots |
  | Flat White | M    | 2     |
  | Latte      | L    | 1     |
  ```

  ```ts
  table.hashesBy("drink");
  // { "Flat White": { drink: "Flat White", size: "M", shots: "2" }, Latte: { drink: "Latte", size: "L", shots: "1" } }
  ```

- **A key that appears twice is an error that names both rows** (grid positions, header is row 0):

  ```text
  AM3303: hashesBy(): the key "Latte" appears in rows 1 and 3 (column 0); keys must be unique. Row 0 is the header.
  ```

- An unknown header or an out-of-range column is an error like the ones above. An empty key cell is a key like any
  other (`""`).

## Class instances: `asInstances`

`asInstances(Class)` builds one instance per body row. The class is constructed with `new` and no arguments; each
cell is then assigned, as a string, to the property its header maps to.

```gherkin
Then the inventory table becomes InventoryRow instances
  | Item     | Quantity | Reports To |
  | Beans    | 12       | Sam        |
  | Oat milk | 3        | Kit        |
```

```ts
class InventoryRow {
  item = "";
  quantity = "";
  reportsTo = "";
}

const rows = table.asInstances(InventoryRow, { headerMap: { Item: "item" } });
// InventoryRow[]: { item: "Beans", quantity: "12", reportsTo: "Sam" }, ...
```

- A header maps to a property by `headerMap` first, then by its camel-cased form (`Reports To` becomes
  `reportsTo`).
- `headerMap` values must be properties of the class: `{ Item: "itme" }` does not compile.
- `strict: true` turns a header that maps to no property (`key in instance`) into an error, so give fields initial
  values. Without it the cell is assigned anyway.
- Values are strings. A field that should be a number is converted in your step.

## Comparing a table with real data: the table matchers

A Then-step usually compares what the system holds with the table. Three `ensure` matchers do it, and they read
the step's table directly.

```gherkin
Given the queue holds these orders
  | ticket | drink      | size | shots |
  | TCK-1  | Flat White | M    | 2     |
  | TCK-2  | Latte      | L    | 3     |
  | TCK-3  | Mocha      | S    | 1     |
Then the open orders are
  | drink      | size | shots |
  | Flat White | M    | 2     |
  | Latte      | L    | 3     |
  | Mocha      | S    | 1     |
```

```ts title="src/suite.ts"
import { defineSuite, slot } from "@autometa/autometa";

interface Order { ticket: string; drink: string; size: string; shots: number }

export const root = defineSuite({ state: { openOrders: slot<Order[]>() } });
export const { Then, tableOf } = root;

Then("the open orders are", { table: tableOf() }, ({ table, state, ensure }) => {
  ensure(state.openOrders, { label: "open orders" }).toMatchTable(table);
});
```

| Matcher | Rows | Order | Cucumber-JVM |
| --- | --- | --- | --- |
| `toMatchTable(expected)` | exactly the table's rows | as in the table | `diff` |
| `toMatchTableInAnyOrder(expected)` | exactly the table's rows | any | `unorderedDiff` |
| `toContainTableRows(expected)` | every table row appears; extra rows are fine | any | none |

### What gets compared

- **The subject is an array of objects** (or of class instances). Anything else is a compile error, and an error at
  run time for an `unknown` value.
- **Only the table's columns are compared.** In the example the `ticket` column is not in the table, so it is not
  checked, and a failure lists it under "Not compared".
- **A header matches a field in three ways:** equal to the field name (`drink`), equal once camel-cased
  (`Reports To` reads `reportsTo`), or a dotted path into a nested object (`customer.name`). Getters on class
  instances are read.
- **A field a table row names but the subject row lacks is a difference** (shown as `(missing)`).
- **A header that matches no field of any subject row is an error**, not a difference, with a did-you-mean:

  ```text
  The column "shot" matches no field of the subject rows. Did you mean "shots"? Fields: ticket, drink, size, shots.
  ```

- **A feature table's cells are text.** A subject's string, number or boolean is compared through `String(value)`,
  so the number `2` matches the cell `"2"`. Nothing in the table is coerced: `"02"` does not match `2`. Any other
  subject value (a `Date`, an object) is a difference, and the message says a table cell is text.
- **Empty cells** are `""`: they match an empty string, not `undefined` or `null`.
- They are ordinary matchers: `.not` works, and `ensure.soft(rows).toMatchTable(table)` collects the failure.
- On a [suite tree](../../guide/suite-tree.md) world they are there too, as the world's `ensure` is this library's:
  `Then("the open orders are", { table: tableOf() }, ({ table, ensure }) => { ensure(openOrders, { label: "open orders" }).toMatchTable(table); })`.
  A node's soft mode collects their failures like any other.

### Rows built in code, and matcher values

A feature table cannot hold an `is.*` matcher value, but rows built in code can. Pass an array of rows (or any
object with a `hashes()` method) instead of the table: its cells are compared **by value** with the subject's
fields, so any cell may be a matcher value, at any depth.

```ts
import { ensure, is } from "@autometa/autometa";

Then("the open orders match, whatever their tickets", { table: tableOf() }, ({ table, state }) => {
  const rows = table
    .hashes()
    .map((row) => ({ ...row, shots: Number(row.shots), ticket: is.stringMatching(/^TCK-\d+$/) }));
  ensure(state.openOrders).toMatchTable(rows);
});

ensure(orders).toMatchTable([
  { drink: is.stringMatching(/^Flat/), shots: is.any(Number), createdAt: is.any(Date) },
  { drink: "Latte", shots: is.closeTo(3, 1) },
]);
```

- Values compare by deep equality, so a row built from `hashes()` holds strings: `shots: "2"` does not equal the
  number `2`. Convert it, or compare the table itself.
- The columns are the keys of the rows. A row may leave a column out: that cell is then not compared.
- Types check these rows against the subject's element type: a misspelt field (`{ drnk: "Latte" }`), a matcher of the
  wrong type (`shots: is.stringMatching(/1/)`) or a value of the wrong type (`size: "XL"`) does not compile.

### How a mismatch prints

`toMatchTable` prints the rows as a table with `-` and `+` prefixes, as Cucumber-JVM does, then names each wrong
cell by its path:

```gherkin
Then expecting this table fails showing the row diff
  | drink      | size | shots |
  | Flat White | M    | 2     |
  | Latte      | L    | 1     |
```

```text
ensure(received).toMatchTable(expected)
The rows do not match the table (in order).

Subject: orders (3 rows). Compared: drink, size, shots. Not compared: ticket.

      | drink      | size | shots |
      | Flat White | M    | 2     |
    - | Latte      | L    | 1     |      table row 2
    + | Latte      | L    | 3     |      orders[1]
    + | Mocha      | S    | 1     |      orders[2]

  orders[1].shots: expected 1, received 3
  orders[2]: not in the table
```

- Unprefixed rows matched. A `-` row is a table row the subject lacks (`table row 2` is a grid position, so the first
  body row is `table row 1`); a `+` row is a subject row the table lacks (`orders[1]` is its index).
- `toMatchTable` aligns the rows by their longest common run, so one extra row is one `+` line, not a cascade.
- The subject is named after the `label` given to `ensure`, else `received`.
- With matcher values, a failed one prints the way Jest prints it (`StringMatching /^F/`, `Any<Number>`), and the
  detail line names it: `received[2].drink: expected StringNotMatching /^M/, received Mocha`.

`toMatchTableInAnyOrder` and `toContainTableRows` print matched rows first, then `-` rows the subject lacks (and,
for any order, `+` subject rows the table lacks). When a missing row differs from a subject row in exactly one cell
of several, the message names that row:

```text
ensure(received).toMatchTableInAnyOrder(expected)
The rows do not match the table (in any order).

Subject: received (2 rows). Compared: drink, size, shots. Not compared: ticket.

      | drink      | size | shots |
      | Flat White | M    | 2     |
    - | Latte      | L    | 1     |      table row 1
    + | Latte      | L    | 3     |      received[1]

  table row 1: closest is received[1], which differs in shots (expected 1, received 3)
```

A table row needs a subject row of its own: a table that lists `Latte` twice needs two `Latte` rows.

## Coming from Cucumber-JVM

| Cucumber-JVM | Autometa |
| --- | --- |
| `table.cells()`, `table.asLists()` | `table.raw()` |
| `table.values()`, `table.asList()` | `table.raw().flat()` |
| `table.asMaps()`, `table.entries()` | `table.hashes()` |
| `table.asMap()` (key/value) | `table.rowsHash()` |
| `table.asMap()` with a blank top-left cell | `table.hashesBy()` |
| `table.row(i)` | `table.row(i)` (grid row, header is row 0) |
| `table.column(i)` | `table.column(i)` (grid column, header cell included) |
| `table.cell(r, c)` | `table.cell(r, c)` |
| `table.rows(from)`, `table.rows(from, to)` | `table.subTable(from, 0)`, `table.subTable(from, 0, to)` |
| `table.columns(from, to)` | `table.subTable(0, from, undefined, to)` |
| `table.subTable(fromRow, fromColumn, toRow, toColumn)` | `table.subTable(fromRow, fromColumn, toRow, toColumn)` (to is exclusive) |
| `table.height()`, `table.width()`, `table.isEmpty()` | `table.height`, `table.width`, `table.isEmpty` (properties) |
| `table.transpose()`, `@Transpose` | `table.transpose()` |
| `@DataTableType` (entry, row, table) | `defineTableType({ entry })`, `({ row })` or `({ table })`, registered with `tableTypes` and named in a step's `{ table }` option (see [Typed tables](#typed-tables)) |
| `asList(Author.class)`, `asMaps(...)`, the default object mapper | `table.hashes()` mapped in the step, or `asInstances(Class)` |
| `expected.diff(actual)` | `ensure(actual).toMatchTable(expected)` |
| `expected.unorderedDiff(actual)` | `ensure(actual).toMatchTableInAnyOrder(expected)` |
| `hasTheSameRowsAs(expected)` (Hamcrest) | `toMatchTable` / `toMatchTableInAnyOrder` |
| an empty cell is `null` | an empty cell is `""` |
| `[blank]` replacement token | none: an empty cell is already `""`; define a [parameter type](../../how-to/steps-and-data/cucumber-expressions.md) for any other token |

TypeScript has no run-time types for a default object mapper to target, so the conversion is written in the step:
a map over `hashes()`, or `asInstances(Class)`.

## Coming from cucumber-js

| cucumber-js | Autometa |
| --- | --- |
| a `DataTable` handler parameter | `table` on the world |
| `table.raw()`, `rows()`, `hashes()`, `rowsHash()`, `transpose()` | the same, with the same behaviour |
| the table's cells | strings, as in cucumber-js |
| a handler with the wrong number of parameters fails at run time | `table` is `undefined` when the step has no table, and its type says so |
