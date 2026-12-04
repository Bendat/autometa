---
sidebar_position: 7
---

# Data tables

A table written under a step reaches your step code as a `DataTable`: a grid of strings with the accessors
cucumber-js has, the ones Cucumber-JVM adds, and `hashesBy` for tables keyed by a column. The table matchers
`toMatchTable`, `toMatchTableInAnyOrder` and `toContainTableRows` compare it with real data.

```gherkin
When I place these orders
  | drink      | size | shots |
  | Flat White | M    | 2     |
  | Latte      | L    | 1     |
```

```ts title="src/steps/orders.steps.ts"
import { When } from "../step-definitions";

When("I place these orders", async (world) => {
  const table = world.runtime.requireDataTable();
  for (const order of table.hashes()) {
    // { drink: "Flat White", size: "M", shots: "2" }
    await world.app.orders.place({ ...order, shots: Number(order.shots) });
  }
});
```

- `world.runtime.requireDataTable()` returns the step's table and throws a clear error when the step has none.
  `world.runtime.getDataTable()` returns `undefined` instead. Neither one clears the table.
- **Every cell is a string.** Nothing is coerced: `"02"` stays `"02"` and `"true"` stays `"true"`. Convert a cell
  yourself (`Number(order.shots)`) so the conversion is visible in the step.
- The class is `DataTable` from `@autometa/gherkin` (also available as `@autometa/core/gherkin`).
  `world.runtime.requireTable(...)` and its four shapes keep working; see
  [Coming from the older table shapes](#coming-from-the-older-table-shapes).

The examples on this page run: `examples/vitest-functions/features/tables/data-tables.feature`.

Autometa parses Gherkin with `@cucumber/gherkin` 43 and `@cucumber/messages` 35. Free-text descriptions may contain
`#` comment lines (supported since Gherkin 31); they are not part of the description.

## A table and a doc string on one step

A step can carry a table and a doc string together (Gherkin 42 and later), written in either order. The table
comes from `requireDataTable()` and the doc string from `getDocstring()`; they are separate and reading one never
clears the other.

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
When("I place these orders with a note", async (world) => {
  const orders = world.runtime.requireDataTable().hashes();
  const note = world.runtime.getDocstring(); // "Two oat milk, one decaf."
  // world.runtime.getDocstringMediaType() is undefined: no tag followed the opening """
});
```

With the doc string first and a media type after the opening delimiter, the same step reads the same way:

```gherkin
When I place these orders with a JSON note
  """json
  { "note": "no sugar" }
  """
  | drink      | size | shots |
  | Flat White | M    | 2     |
```

`getDocstringMediaType()` returns `"json"` for this step. In a scenario outline, `<placeholders>` are replaced in
the table cells and in the doc string. Both arguments are also on the step in the Simple AST (`dataTable` and
`docString`), on the pickle step, and in the `table` and `docstring` fields of the step event envelope. The
examples run: `examples/vitest-functions/features/tables/table-and-docstring.feature`.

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
const table = world.runtime.requireDataTable();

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
world.runtime.requireDataTable().rowsHash(); // { region: "UK", currency: "GBP", retries: "02" }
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
const table = world.runtime.requireDataTable();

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
// RangeError: cell(5, 0) is outside the table: it has 3 rows (0 to 2; row 0 is the header) and 3 columns (0 to 2).

table.column("sizes");
// RangeError: column("sizes"): this table has no header "sizes". Its headers are: "drink", "size", "shots".

table.subTable(0, 0, 9, 3);
// RangeError: subTable(0, 0, 9, 3): toRow is 9, but it must be a whole number from 0 to 3 (this table has 3 rows ...
```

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

Ask for it transposed. The keys become headers, so `hashes()` reads it like any other table:

```ts
When("I place an order for {string} described by a vertical table", (drink, world) => {
  const [options] = world.runtime.requireDataTable({ transpose: true }).hashes();
  // options is { size: "M", shots: "2" }
});
```

- `requireDataTable({ transpose: true })` and `getDataTable({ transpose: true })` transpose the table first, so
  `raw()`, `height`, `hashes()` and every other accessor see the transposed table.
- A vertical table with several value columns gives one record per column:

  ```gherkin
  | size  | M | L |
  | shots | 2 | 1 |
  ```

  ```ts
  world.runtime.requireDataTable({ transpose: true }).hashes();
  // [{ size: "M", shots: "2" }, { size: "L", shots: "1" }]
  ```

- `rowsHash()` stays the quickest read for a two-column key/value table.
- `table.transpose()` does the same on a table you already hold. The option is Cucumber-JVM's `@Transpose`.

## Keyed records: `hashesBy`

`hashesBy()` keys each body row by one column. It replaces the older matrix table and its `getCell`.

```gherkin
Then the menu prices read by drink and size
  |            | S    | M    | L    |
  | Flat White | 3.20 | 3.60 | 4.00 |
  | Latte      | 3.40 | 3.90 | 4.30 |
```

```ts
const prices = world.runtime.requireDataTable().hashesBy();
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
  RangeError: hashesBy(): the key "Latte" appears in rows 1 and 3 (column 0); keys must be unique. Row 0 is the header.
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

const rows = world.runtime
  .requireDataTable()
  .asInstances(InventoryRow, { headerMap: { Item: "item" } });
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

```ts
Then("the open orders are", (world) => {
  ensure(openOrders, { label: "open orders" }).toMatchTable(world.runtime.requireDataTable());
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

### Rows built in code, and matcher values

A feature table cannot hold an `is.*` matcher value, but rows built in code can. Pass an array of rows (or any
object with a `hashes()` method) instead of the table: its cells are compared **by value** with the subject's
fields, so any cell may be a matcher value, at any depth.

```ts
import { is } from "@autometa/assertions";

Then("the open orders match, whatever their tickets", (world) => {
  const rows = world.runtime
    .requireDataTable()
    .hashes()
    .map((row) => ({ ...row, ticket: is.stringMatching(/^TCK-\d+$/) }));
  ensure(openOrders).toMatchTable(rows);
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

Matcher: toMatchTable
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

Matcher: toMatchTableInAnyOrder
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
| `table.transpose()`, `@Transpose` | `table.transpose()`, `requireDataTable({ transpose: true })` |
| `expected.diff(actual)` | `ensure(actual).toMatchTable(expected)` |
| `expected.unorderedDiff(actual)` | `ensure(actual).toMatchTableInAnyOrder(expected)` |
| `hasTheSameRowsAs(expected)` (Hamcrest) | `toMatchTable` / `toMatchTableInAnyOrder` |
| an empty cell is `null` | an empty cell is `""` |
| `[blank]` replacement token | none: an empty cell is already `""`; define a [parameter type](../getting-started/cucumber-expressions.md) for any other token |

The Cucumber-JVM conversions to typed objects (`asList(Author.class)`, `@DataTableType`, the default object
mapper) are not part of this release: every cell is a string, and `asInstances(Class)` builds class instances.

## Coming from cucumber-js

| cucumber-js | Autometa |
| --- | --- |
| a `DataTable` handler parameter | `world.runtime.requireDataTable()` |
| `table.raw()`, `rows()`, `hashes()`, `rowsHash()`, `transpose()` | the same, with the same behaviour |
| the table's cells | strings, as in cucumber-js |
| a handler with the wrong number of parameters fails at run time | `requireDataTable()` throws a clear error when the step has no table |

## Coming from the older table shapes

`world.runtime.requireTable(shape)` and its four shapes (`horizontal`, `vertical`, `headerless`, `matrix`) keep
working in this release, including their coercion, `keys`, `transformers` and `asInstances`. Two things are
deprecated and go in the next major release; the migration codemod will rewrite them.

:::warning Deprecated: `matrix` tables and `getCell`

- The **`matrix` shape** (`requireTable("matrix")`, `getTable("matrix")`, `consumeTable("matrix")`, `createTable(data,
  "matrix")` and the `MatrixTable` class) is marked `@deprecated`. Use `hashesBy()`:
  `table.getCell("Latte", "M")` becomes `dataTable.hashesBy()["Latte"]?.["M"]`.
- **`getCell(...)` and `getCellOrThrow(...)`** on the horizontal, vertical and matrix tables are marked
  `@deprecated`. Read the cell from the record: `table.getCell("size", 0)` becomes
  `dataTable.hashes()[0]?.size`. A record read has no row-index trap: `getCell`'s row index counted data rows,
  while `cell(r, c)` counts grid rows.

Your editor shows a strike-through on the deprecated names. Nothing was removed.
:::

| Older shape | Now |
| --- | --- |
| `requireTable("horizontal").records()` | `requireDataTable().hashes()` (strings, not coerced) |
| `requireTable("horizontal").getRow(i)` | `requireDataTable().hashes()[i]` |
| `requireTable("horizontal").getColumn(header)` | `requireDataTable().column(header)` |
| `requireTable("vertical").getRecord(0)` | `requireDataTable({ transpose: true }).hashes()[0]`, or `rowsHash()` for two columns |
| `requireTable("headerless").rows()` | `requireDataTable().raw()` (the older headerless `rows()` keeps the first row, `DataTable#rows()` does not) |
| `requireTable("headerless").row(i)` / `.cell(r, c)` | `requireDataTable().row(i)` / `.cell(r, c)` |
| `requireTable("matrix").getCell(r, c)` | `requireDataTable().hashesBy()[r]?.[c]` |
| `asInstances(Class, { headerMap })` | `requireDataTable().asInstances(Class, { headerMap })` |

The one behaviour difference is coercion: the older shapes turned `"2"` into `2` unless told not to, and
`DataTable` never does.

## Not in this release

Some parts of the data-table design need the new suite tree or a plan-time pass that the runner does not have yet.
They are not available today:

- typed tables (`tableOf(...)`, `tableOf.schema(...)`) and registered types (`defineTableType`,
  `defineDocStringType`), which are declared in a step's options and registered on a node;
- the plan-time checks of a table against the feature (missing table, unknown columns, cells that do not fit);
- one sentence defined once with a table and once without.

Until then the step reads the table from `world.runtime`, converts its strings itself, and the matchers compare
text. When typed tables arrive, the matchers take them without a change to step code that compares by table.
