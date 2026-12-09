---
sidebar_position: 7
---

# Data tables

A table written under a step reaches your step code as a `DataTable`: a grid of strings with the accessors
cucumber-js has, the ones Cucumber-JVM adds, and `hashesBy` for tables keyed by a column. A step can also
[declare its table](#typed-tables-declare-the-table-in-the-steps-options) with `tableOf(...)`, which types `hashes()`
and converts each cell by a parameter type. The table matchers `toMatchTable`, `toMatchTableInAnyOrder` and
`toContainTableRows` compare either with real data.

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
  yourself (`Number(order.shots)`) so the conversion is visible in the step, or declare the column's type with
  [`tableOf`](#typed-tables-declare-the-table-in-the-steps-options) and let Autometa convert it.
- The class is `DataTable` from `@autometa/gherkin` (also available as `@autometa/core/gherkin`).
  `world.runtime.requireTable(...)` and its four shapes keep working; see
  [Coming from the older table shapes](#coming-from-the-older-table-shapes).

The examples on this page run: `examples/vitest-functions/features/tables/data-tables.feature`.

Autometa parses Gherkin with `@cucumber/gherkin` 43 and `@cucumber/messages` 35. Free-text descriptions may contain
`#` comment lines (supported since Gherkin 31); they are not part of the description.

## Typed tables: declare the table in the step's options

`requireDataTable()` gives strings, and the step converts them. When a step knows what its table looks like, say so
in the step's options and let Autometa read it: `world.table` is then typed, every cell is converted by a parameter
type, and a table that does not fit fails the step with a message that names the cell, before the handler runs.

```gherkin
When I place these orders
  | drink      | size | shots |
  | Flat White | M    | 2     |
  | Latte      | L    | 1     |
```

```ts title="src/steps/orders.steps.ts"
import { When, tableOf } from "../step-definitions";

const OrderRows = tableOf({ drink: "string", size: "word", shots: "int" });

When(
  "I place these orders",
  async (world) => {
    for (const order of world.table.hashes()) {
      // { drink: string; size: string; shots: number }
      await world.app.orders.place(order);
    }
  },
  { table: OrderRows }
);
```

- **`tableOf` comes from the steps environment**, next to `Given`, `When` and `Then` (`export const { When, tableOf } =
  stepsEnvironment`). Column types name the runner's [parameter types](../getting-started/cucumber-expressions.md): the
  built-in ones (`int`, `float`, `word`, `string`...) and your own. When the runner's expression types are a
  closed set, a name it does not know (`size: "drinkSiz"`) does not compile; with an open map it is reported when the
  step runs (`AM2305`). `tableOf` and `docStringOf` are also exported from `@autometa/gherkin`; that
  `tableOf` knows the built-in types only.
- **The declaration is the step's `table` option.** In this release options are the last argument of a step
  definition. `world.table` (and `this.table` in a `function` handler) is typed from the declaration. A step that
  declares no table has no `world.table`, and keeps reading with `world.runtime`.
- **The table is read before the handler runs**, and removed from the world when the step ends. If the world already
  has a property called `table`, the step's table shadows it for that step and the property is restored afterwards.
- The typed table is the [`DataTable`](#the-cucumber-js-core) with three typed accessors. `raw()`, `rows()`, `row(i)`,
  `cell(r, c)`, `column(i)`, `subTable(...)` and the rest still show the feature file as written, in strings.

| Call | Returns, for the table above |
| --- | --- |
| `table.hashes()` | `{ drink: string; size: string; shots: number }[]`: one typed object per body row |
| `table.column("shots")` | `number[]` |
| `table.hashesBy("drink")` | `Record<string, { drink: string; size: string; shots: number }>`, keyed by the text of the `drink` cell |
| `table.cell(1, 2)` | `"2"`, a string: grid positions read the grid |

`asInstances(Class)` on a typed table keeps its behaviour from [above](#class-instances-asinstances): it reads the
grid, so every value is the cell's text and `headerMap` is keyed by the headers as written, whatever the columns
declare. To build typed instances, map `hashes()` yourself.

`hashes()` returns copies, so editing a row never changes the table. `hashesBy(name)` refuses a key that appears
twice, naming both rows. `hashesBy()` with no argument, and `hashesBy(0)`, still read the grid as strings.

### Column forms

| Form | Example | Cell type |
| --- | --- | --- |
| a parameter-type name | `size: "drinkSize"` | what the parameter type's transformer returns |
| a parameter type as a value | `size: drinkSize` | the same; the value is looked up by its `name` in the runner's parameter types |
| a Standard Schema | `salary: Money` | the schema's output type, validated per cell |
| a column with options | `reportsTo: { type: "string", header: "Reports To" }` | names the header the column reads |
| an optional column | `notes: { type: "string", optional: true }` | `string \| undefined` |

```ts
const Staff = tableOf({
  name: "string",
  reportsTo: { type: "string", header: "Reports To" },
  age: { type: "int", optional: true },
  salary: Money, // any Standard Schema: zod, valibot, ArkType, or your own
});

Staff;
// world.table.hashes(): { name: string; reportsTo: string; age: number | undefined; salary: Money }[]
```

- **Headers match a key as written, or in camelCase.** `Reports To` reads as `reportsTo`, `first name` as `firstName`,
  and a header that is already `reportsTo` matches as it is. A column with a `header` reads exactly that header.
  Two headers that read as the same key are an error (`AM2312`).
- **An optional column may be left out of the table altogether.** Its value is then `undefined`.
- **A column the spec does not name is an error with a did-you-mean**, because the usual cause is a typo. Allow extra
  columns on purpose with `tableOf({ ... }, { extraColumns: "ignore" })`.
- **`tableOf()`** with no columns declares "a table of strings": required, untyped, unchecked.
- **Schemas** are [Standard Schemas](https://standardschema.dev): any object with a `~standard` property. Autometa
  depends on no schema library. A schema must validate synchronously; an asynchronous one fails the step (`AM2308`).

### A whole-row schema: `tableOf.schema`

One Standard Schema can read every row at once, which is the job a default object mapper does in Cucumber-JVM:

```ts
import { z } from "zod";

const OrderRow = z.object({
  drink: z.string(),
  shots: z.coerce.number().int().min(1), // the schema, not Autometa, decides to convert
});

When(
  "I place these orders",
  (world) => world.table.hashes(), // { drink: string; shots: number }[]
  { table: tableOf.schema(OrderRow) }
);
```

Each row reaches the schema as `Record<string, string>`. A header that is a plain word is the key as written;
anything else is camel-cased (`Reports To` is `reportsTo`), or named in `tableOf.schema(S, { headers: { Item: "name" } })`.
A failing row is `AM2307`, naming the row and the schema's issues. Autometa still converts nothing by itself.

### Parameter types in cells

A column's type is a parameter type, by the same name as in step text: `"drinkSize"` in a column means what
`{drinkSize}` means in an expression. Define it once and use it in both places.

```ts
{ name: "drinkSize", pattern: /S|M|L/, transform: (text) => text as "S" | "M" | "L" }
```

- **The whole cell has to match.** The pattern `/S|M|L/` accepts `M` and rejects `XM`, `MM` and `Medium`. The cell
  is not searched for a match. A cell that does not fit is `AM2305`:

  ```text
  AM2305: Cell 'XL' in column 'size' (row 1) does not match {drinkSize}; a cell is matched as a whole.
  ```

- **`string`, `word` and the anonymous type take the cell's text as it is.** In step text `{string}` needs quotes
  (`"Latte"`); in a cell it does not, and a quoted cell keeps its quotes. `word` still has no whitespace.
- `int`, `float` and the rest use their usual patterns and convert like step text.
- A transformer runs when the step runs, before the handler, with the world as `this`, and may be asynchronous. One
  that throws fails the step with `AM3301`, naming the cell.

### Empty cells

Gherkin trims cells, so a cell is text or empty. Cucumber-JVM makes an empty cell `null`; cucumber-js and Autometa
make it `""`, until a column says otherwise.

| Column | An empty cell is |
| --- | --- |
| untyped (`requireDataTable()`, `tableOf()`) | `""` |
| `string`, `word` or the anonymous type | `""` |
| any other type, required | an error naming the cell (`AM2306`): `int` cannot be empty, and an error beats a `NaN` |
| optional (`{ type: "int", optional: true }`) | `undefined`, and the type says `number \| undefined` |
| optional `string` | `undefined`, so absence and `""` can differ |
| a Standard Schema | handed to the schema, which decides (`z.string().min(1)` rejects it) |
| a parameter type whose pattern matches an empty cell | the transformer's result |

```text
AM2306: Cell '' in column 'shots' (row 2) is empty, and the column is required. Fill it in, or declare the column optional: shots: { type: "int", optional: true }
```

There are no built-in `[blank]` or `[empty]` tokens. A suite that wants a token writes a parameter type:

```ts
{
  name: "blankable",
  pattern: /.*/,
  transform: (text) => (text === "[blank]" ? "" : text === "" ? undefined : text),
}
// tableOf({ nickname: "blankable" })  ->  nickname: string | undefined
```

### Vertical tables with a declared table

`transpose: true` is a step option, Cucumber-JVM's `@Transpose`. Autometa transposes the table first, so the checks,
the conversions and the handler all see the transposed table, and the same declaration reads either layout.

```gherkin
When I place an order for "Flat White"
  | size  | M |
  | shots | 2 |
```

```ts
When(
  "I place an order for {string}",
  async (drink, world) => {
    const [options] = world.table.hashes(); // { size: string; shots: number }
    await world.app.orders.place({ drink, ...options });
  },
  { table: tableOf({ size: "word", shots: "int" }), transpose: true }
);
```

A vertical table with several value columns gives one record per column. `transpose: true` without a `table` does not
compile. `rowsHash()` stays the quick read for an untyped two-column key/value table.

### Optional tables

`tableOf(...).optional()` lets one step run with or without a table. `world.table` is then
`TypedTable | undefined`, so the handler has to branch:

```ts
When(
  "I check the menu",
  async (world) => {
    const regions = world.table?.column("region");
    await world.app.menu.check(regions);
  },
  { table: tableOf({ region: "menuRegion" }).optional() }
);
```

A step whose declared table is required fails with `AM2301` when the feature gives it none:

```text
AM2301: The step declares a table, but this step has none. Put the table under the step in the feature file, or make it optional: tableOf(...).optional()
```

A step that declares no table at all is unchanged: a table in the feature is still readable with
`world.runtime.requireDataTable()`. Autometa does not complain about a table (or doc string) the step did not declare;
that check needs a pass over the whole plan before the run, which comes later.

### Registered table types: `defineTableType`

A registered type converts the table to a value, as Cucumber-JVM's `@DataTableType` does. Declare it once, at the top
level of a module, and pass it as the step's `table` option. `table.value` is the converted value.

```ts title="src/support/tables.ts"
import { defineTableType } from "@autometa/gherkin";

export const orderLine = defineTableType({
  name: "orderLine",
  columns: { drink: "string", size: "word", shots: "int" },
  entry: (row) => new OrderLine(row.drink, row.size, row.shots), // row is typed from columns
});
```

```ts
When(
  "I place these order lines",
  async (world) => {
    for (const line of world.table.value) {
      await world.app.orders.placeLine(line); // OrderLine
    }
  },
  { table: orderLine }
);
```

| Kind | Definition | `table.value` |
| --- | --- | --- |
| entry | `defineTableType({ name, columns, entry: (row) => T })` | `T[]`: one per body row; `hashes()` still gives the typed rows |
| row | `defineTableType({ name, row: (cells) => T })` | `T[]`: one per row of a headerless table, `cells` is `string[]` |
| table | `defineTableType({ name, table: (table) => T })` | `T`: the whole table as one value |

```ts
export const coordinates = defineTableType({
  name: "coordinates", // | 51.5072 | -0.1276 |
  row: ([lat, lon]) => ({ lat: Number(lat), lon: Number(lon) }),
});

export const priceBoard = defineTableType({
  name: "priceBoard",
  table: (table) => new Map(Object.entries(table.hashesBy())),
});
```

- `columns` in an `entry` type takes the built-in type names, and custom types as parameter-type values or Standard
  Schemas. A custom name as a string (`size: "drinkSize"`) does not compile there, because the definition lives
  outside any runner; import the parameter type and pass the value. (A step's own `tableOf`, from the runner, does
  accept the runner's names.)
- The converter may be asynchronous and runs when the step runs, before the handler, with the world as `this`. One that
  throws fails the step with `AM3302`, naming the type and the row:

  ```text
  AM3302: The table type 'strict' failed to convert row 1: at most 3 shots
  ```

- `.optional()` works on a registered type too. `name` identifies the type in messages.
- **Registration on a node is not part of this release.** The design registers table types on a suite node
  (`tableTypes: [orderLine]`) so a step can only select a type registered above it; the runner has no nodes yet. Here
  a registered type is the value you pass as the `table` option, and any module may declare one.
- A node-wide default object mapper is deliberately absent. `tableOf.schema(S)` and `asInstances(Class)` do that job,
  per step and explicitly.

### A table and a doc string, declared together

Each declaration types its own member, and it does not matter which comes first in the feature:

```ts
When(
  "I place these orders with a note",
  async (world) => {
    await world.app.orders.placeAll(world.table.hashes(), { note: world.docString.content });
  },
  { table: OrderRows, docString: docStringOf() }
);
```

A declared doc string the feature does not supply is `AM2309` unless it is `.optional()`; see
[Doc strings](./step-runtime.md#declared-doc-strings-docstringof).

### Error codes

Every failure carries a stable code at the start of its message and is a `StepDataError`
(`@autometa/gherkin`, `error.code`). The same codes are reserved for the plan-time version of each check. Each code has a section with a message, a trigger and a fix in the [error-code registry](./error-codes.md#am23xx-step-data-tables-and-doc-strings).

| Code | When |
| --- | --- |
| `AM2301` | the step declares a table, and the feature step has none |
| `AM2303` | a column the step declares has no matching header |
| `AM2304` | a header matches no declared column (and `extraColumns` is `"error"`) |
| `AM2305` | a cell does not match its column's parameter type, or the type is unknown to the runner |
| `AM2306` | a required typed cell is empty |
| `AM2307` | a schema column, or a row schema, rejects a value |
| `AM2308` | a table or doc-string schema is asynchronous |
| `AM2309` | the step declares a doc string, and the feature step has none |
| `AM2310` | the doc string's content type differs from the declared one |
| `AM2311` | the doc string is not valid JSON, or fails its schema |
| `AM2312` | two headers read as the same key |
| `AM3301` | a parameter type's transformer threw while reading a cell |
| `AM3302` | a registered table or doc-string type's converter threw |
| `AM3303` | a `DataTable` accessor was used wrongly: an index outside the table, a missing or repeated header, `rowsHash()` on a table that is not two columns wide |

Problems in one table are reported together:

```text
AM2303: The table does not fit what the step declares:
  - AM2303: Column 'shots' is missing: the step declares 'drink', 'size', 'shots', and the table has 'drink', 'size', 'shot'. Did you mean 'shots' for 'shot'?
  - AM2304: Column 'shot' is not one of the columns the step declares ('drink', 'size', 'shots'). Did you mean 'shots'? Declare it, or allow extra columns: tableOf(columns, { extraColumns: "ignore" }).
```

These checks run when the step runs, before its handler: a step with a bad table fails there and its handler never
starts. Checking every step's table before any scenario runs needs the whole plan and comes later.

The examples in this section run: `examples/vitest-functions/features/tables/typed-tables.feature`, with the step code
in `src/steps/typed-tables.ts` and the declarations in `src/support/typed-tables.ts`.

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
- A step that declares its table reads a vertical one with the step option `transpose: true`; see
  [Typed tables](#vertical-tables-with-a-declared-table).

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
- On a [suite tree](../getting-started/suite-tree) world they are there too, as the world's `ensure` is this library's:
  `Then("the open orders are", ({ table, ensure }) => { ensure(openOrders, { label: "open orders" }).toMatchTable(table!); })`.
  A node's soft mode collects their failures like any other.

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
| `table.transpose()`, `@Transpose` | `table.transpose()`, `requireDataTable({ transpose: true })`, or the step option `{ table: tableOf(...), transpose: true }` |
| `@DataTableType` (entry, row, table) | `defineTableType({ name, columns, entry })`, `{ name, row }`, `{ name, table }`, passed as the step's `table` option |
| `asList(Author.class)`, `asMaps(...)`, the default object mapper | `tableOf({ ... })` typed rows, `tableOf.schema(S)`, `asInstances(Class)` |
| `expected.diff(actual)` | `ensure(actual).toMatchTable(expected)` |
| `expected.unorderedDiff(actual)` | `ensure(actual).toMatchTableInAnyOrder(expected)` |
| `hasTheSameRowsAs(expected)` (Hamcrest) | `toMatchTable` / `toMatchTableInAnyOrder` |
| an empty cell is `null` | an empty cell is `""`, or `undefined` in an optional typed column |
| `[blank]` replacement token | none: an empty cell is already `""`; define a [parameter type](../getting-started/cucumber-expressions.md) for any other token |

TypeScript has no run-time types for a default object mapper to target, so the conversion is chosen per step:
a `tableOf` spec, `tableOf.schema(S)`, a registered type or `asInstances(Class)`.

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

- registering table and doc-string types on a suite node (`tableTypes: [...]`, `docStringTypes: [...]`). A registered
  type is passed by value as the step's option instead;
- step options in the middle of the call (`When(expression, options, handler)`). Options are the last argument;
- a compile error for touching `table` or `docString` on a step that declared none, and the error for a feature that
  gives a step a table it did not declare. Both come with the new suite tree and the plan-time checks;
- the plan-time checks of a table against the feature (missing table, unknown columns, cells that do not fit): today
  each is reported when the step runs;
- one sentence defined once with a table and once without.

`toMatchTable` compares a typed table's cells as text, through its `raw()`, like any feature table. To compare by
value, pass the typed rows: `ensure(orders).toMatchTable(world.table.hashes())`.
