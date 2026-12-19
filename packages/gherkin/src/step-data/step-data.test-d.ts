import {
  defineDocStringType,
  defineTableType,
  docStringOf,
  tableOf,
  type ConvertedDocString,
  type ConvertedTable,
  type DocString,
  type DocStringSpec,
  type StandardSchemaV1,
  type TableOf,
  type TableSpec,
  type TypedTable,
} from "../index";

// Type-level tests: checked by `pnpm type-check` (this file is not executed).

type Assert<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false;

declare function schema<Output, Input = unknown>(): StandardSchemaV1<Input, Output>;

type RowOf<T> = T extends TableSpec<infer R, infer _V, infer _O> ? R : never;
type TableOf_<T> = T extends TableSpec<infer R, infer V, infer O>
  ? [V] extends [{ readonly "~noValue": true }]
    ? TypedTable<R> | (O extends true ? undefined : never)
    : ConvertedTable<R, V> | (O extends true ? undefined : never)
  : never;

// ---------- tableOf: built-in cell types ----------
const OrderRows = tableOf({ drink: "string", size: "word", shots: "int", price: "float" });
export type _row = Assert<
  Equal<RowOf<typeof OrderRows>, { drink: string; size: string; shots: number; price: number }>
>;

declare const table: TypedTable<{ drink: string; shots: number }>;
export type _hashes = Assert<Equal<ReturnType<typeof table.hashes>, { drink: string; shots: number }[]>>;
const shots = table.column("shots");
export type _column = Assert<Equal<typeof shots, number[]>>;
const byDrink = table.hashesBy("drink");
export type _hashesBy = Assert<Equal<typeof byDrink, Record<string, { drink: string; shots: number }>>>;
// Grid accessors stay strings: they show the feature file as written.
const headerRow = table.row(0);
const cell = table.cell(1, 1);
const gridColumn = table.column(1);
export type _grid = Assert<Equal<[typeof headerRow, typeof cell, typeof gridColumn], [string[], string, string[]]>>;

// @ts-expect-error a column the spec does not declare
table.column("size");
// @ts-expect-error hashesBy takes a declared column
table.hashesBy("size");

// ---------- optional columns, headers and schema columns ----------
const Money = schema<{ amount: number; currency: string }, string>();
const Staff = tableOf({
  name: "string",
  reportsTo: { type: "string", header: "Reports To" },
  notes: { type: "string", optional: true },
  age: { type: "int", optional: true },
  salary: Money,
  bonus: { type: Money, optional: true },
});
export type _staff = Assert<
  Equal<
    RowOf<typeof Staff>,
    {
      name: string;
      reportsTo: string;
      notes: string | undefined;
      age: number | undefined;
      salary: { amount: number; currency: string };
      bonus: { amount: number; currency: string } | undefined;
    }
  >
>;

// A parameter type as a value: the column takes the transformer's return type.
const drinkSize = {
  name: "drinkSize",
  pattern: /S|M|L/,
  transform: (text: unknown): "S" | "M" | "L" => text as "S" | "M" | "L",
};
const Sized = tableOf({ size: drinkSize });
export type _sized = Assert<Equal<RowOf<typeof Sized>, { size: "S" | "M" | "L" }>>;

// ---------- a runner's own parameter types ----------
declare const runnerTableOf: TableOf<{ readonly int: number; readonly string: string; readonly drinkSize: "S" | "M" | "L" }>;
const Sizes = runnerTableOf({ size: "drinkSize", shots: "int" });
export type _custom = Assert<Equal<RowOf<typeof Sizes>, { size: "S" | "M" | "L"; shots: number }>>;

// A misspelt type name fails at tableOf and names the column.
// @ts-expect-error Unknown parameter type 'drinkSiz' in column 'size'
runnerTableOf({ drink: "string", size: "drinkSiz" });
// @ts-expect-error a built-in-only tableOf does not know a runner's custom types
tableOf({ size: "drinkSize" });

// ---------- a row schema, and a table of strings ----------
const RowSchema = schema<{ drink: string; shots: number }, Record<string, string>>();
const FromSchema = tableOf.schema(RowSchema);
export type _schema = Assert<Equal<RowOf<typeof FromSchema>, { drink: string; shots: number }>>;
// @ts-expect-error a row schema must take Record<string, string>
tableOf.schema(schema<{ a: number }, number>());

const Plain = tableOf();
export type _plain = Assert<Equal<RowOf<typeof Plain>, Record<string, string>>>;

// ---------- optional ----------
const Maybe = OrderRows.optional();
export type _maybe = Assert<Equal<TableOf_<typeof Maybe> extends TypedTable<infer _R> | undefined ? true : false, true>>;
export type _maybeUndefined = Assert<Equal<undefined extends TableOf_<typeof Maybe> ? true : false, true>>;
export type _requiredNotUndefined = Assert<Equal<undefined extends TableOf_<typeof OrderRows> ? true : false, false>>;

// ---------- registered table types ----------
class OrderLine {
  constructor(
    readonly drink: string,
    readonly shots: number
  ) {}
}
const orderLine = defineTableType({
  name: "orderLine",
  columns: { drink: "string", shots: "int", note: { type: "string", optional: true } },
  entry: (row) => {
    type _entryRow = Assert<Equal<typeof row, { drink: string; shots: number; note: string | undefined }>>;
    return new OrderLine(row.drink, row.shots);
  },
});
export type _orderLine = Assert<Equal<TableOf_<typeof orderLine>["value"], OrderLine[]>>;
export type _orderLineRow = Assert<
  Equal<
    ReturnType<TableOf_<typeof orderLine>["hashes"]>[number],
    { drink: string; shots: number; note: string | undefined }
  >
>;

const point = defineTableType({
  name: "point",
  row: ([lat, lon]) => ({ lat: Number(lat), lon: Number(lon) }),
});
export type _point = Assert<Equal<TableOf_<typeof point>["value"], { lat: number; lon: number }[]>>;

const menuBoard = defineTableType({
  name: "menuBoard",
  table: (t) => new Map(Object.entries(t.hashesBy())),
});
export type _menuBoard = Assert<
  Equal<TableOf_<typeof menuBoard>["value"], Map<string, Record<string, string>>>
>;

const asyncType = defineTableType({
  name: "asyncType",
  columns: { n: "int" },
  entry: async (row) => ({ doubled: row.n * 2 }),
});
export type _asyncType = Assert<Equal<TableOf_<typeof asyncType>["value"], { doubled: number }[]>>;

// A custom type by name is not known to defineTableType: pass the parameter type as a value.
// @ts-expect-error Unknown parameter type 'drinkSize' in column 'size'
defineTableType({ name: "byName", columns: { size: "drinkSize" }, entry: (row) => row });
const byValue = defineTableType({ name: "byValue", columns: { size: drinkSize }, entry: (row) => row.size });
export type _byValue = Assert<Equal<TableOf_<typeof byValue>["value"], ("S" | "M" | "L")[]>>;

// ---------- doc strings ----------
type DocWorld<T> = T extends DocStringSpec<infer V, infer O>
  ? ([V] extends [{ readonly "~noValue": true }] ? DocString : ConvertedDocString<V>) | (O extends true ? undefined : never)
  : never;

const text = docStringOf();
export type _text = Assert<Equal<DocWorld<typeof text>, DocString>>;
const xml = docStringOf({ contentType: "xml" });
export type _xml = Assert<Equal<DocWorld<typeof xml>, DocString>>;
const anyJson = docStringOf.json();
export type _anyJson = Assert<Equal<DocWorld<typeof anyJson>["value"], unknown>>;
const Note = schema<{ text: string }>();
const typedJson = docStringOf.json(Note);
export type _typedJson = Assert<Equal<DocWorld<typeof typedJson>["value"], { text: string }>>;
export type _fields = Assert<Equal<[DocString["content"], DocString["contentType"]], [string, string | undefined]>>;
const maybeText = text.optional();
export type _optionalDoc = Assert<Equal<DocWorld<typeof maybeText>, DocString | undefined>>;

const orderJson = defineDocStringType({ name: "orderJson", contentType: "json", schema: Note });
export type _orderJson = Assert<Equal<DocWorld<typeof orderJson>["value"], { text: string }>>;
const receipt = defineDocStringType({
  name: "receipt",
  transformer: (content) => ({ lines: content.split("\n").length }),
});
export type _receipt = Assert<Equal<DocWorld<typeof receipt>["value"], { lines: number }>>;
const asyncReceipt = defineDocStringType({
  name: "asyncReceipt",
  transformer: async (content) => content.length,
});
export type _asyncReceipt = Assert<Equal<DocWorld<typeof asyncReceipt>["value"], number>>;

// ---------- json columns: unknown, and the key is optional (a row may leave it out with #notpresent) ----------
const Payloads = tableOf({ drink: "string", extras: "json", notes: { type: "json", optional: true } });
export type _json = Assert<
  Equal<RowOf<typeof Payloads>, { drink: string; extras?: unknown; notes?: unknown }>
>;
declare const payloads: TypedTable<RowOf<typeof Payloads>>;
export type _jsonHashes = Assert<
  Equal<ReturnType<typeof payloads.hashes>, { drink: string; extras?: unknown; notes?: unknown }[]>
>;
// @ts-expect-error an unknown cell type is still refused
tableOf({ drink: "string", extras: "jsonn" });

// ---------- extraColumns takes a cell type: unnamed columns are read with it ----------
const OpenJson = tableOf({}, { extraColumns: "json" });
export type _openJson = Assert<Equal<RowOf<typeof OpenJson>, Record<string, unknown>>>;
const OpenFloat = tableOf({}, { extraColumns: "float" });
export type _openFloat = Assert<Equal<RowOf<typeof OpenFloat>, Record<string, number>>>;

const NamedAndOpen = tableOf({ id: "int", note: { type: "string", optional: true } }, { extraColumns: "float" });
type NamedAndOpenRow = RowOf<typeof NamedAndOpen>;
export type _namedAndOpen = Assert<
  Equal<NamedAndOpenRow, { id: number; note: string | undefined } & Record<string, number>>
>;
// A named column keeps its own type; it is not narrowed by the extra type.
declare const namedAndOpenRow: NamedAndOpenRow;
export type _namedKept = Assert<Equal<[typeof namedAndOpenRow.id, typeof namedAndOpenRow.note], [number, string | undefined]>>;
export type _extraRead = Assert<Equal<(typeof namedAndOpenRow)["anything"], number>>;

// A json column among the named ones is still optional, and the extras are `unknown`.
const JsonBoth = tableOf({ id: "int", payload: "json" }, { extraColumns: "json" });
declare const jsonBothRow: RowOf<typeof JsonBoth>;
export type _jsonBoth = Assert<Equal<[typeof jsonBothRow.id, typeof jsonBothRow.payload, (typeof jsonBothRow)["other"]], [number, unknown, unknown]>>;

// The modes keep the row they had.
const Ignored = tableOf({ drink: "string" }, { extraColumns: "ignore" });
export type _ignored = Assert<Equal<RowOf<typeof Ignored>, { drink: string }>>;
const Errored = tableOf({ drink: "string" }, { extraColumns: "error" });
export type _errored = Assert<Equal<RowOf<typeof Errored>, { drink: string }>>;

// A runner's own type by name, and a parameter type as a value.
const OpenSizes = runnerTableOf({ shots: "int" }, { extraColumns: "drinkSize" });
export type _openSizes = Assert<Equal<RowOf<typeof OpenSizes>, { shots: number } & Record<string, "S" | "M" | "L">>>;
const OpenByValue = tableOf({}, { extraColumns: drinkSize });
export type _openByValue = Assert<Equal<RowOf<typeof OpenByValue>, Record<string, "S" | "M" | "L">>>;
const OpenBySchema = tableOf({}, { extraColumns: Money });
export type _openBySchema = Assert<Equal<RowOf<typeof OpenBySchema>, Record<string, { amount: number; currency: string }>>>;

// A transposed step reads the same spec: the table it gets is typed by the same row.
const OpenOptional = OpenJson.optional();
export type _openOptional = Assert<Equal<TableOf_<typeof OpenOptional> extends TypedTable<Record<string, unknown>> | undefined ? true : false, true>>;
declare const openTable: TypedTable<RowOf<typeof OpenJson>>;
const openColumn = openTable.column("anything");
export type _openColumn = Assert<Equal<typeof openColumn, unknown[]>>;
const openByKey = openTable.hashesBy("anything");
export type _openByKey = Assert<Equal<typeof openByKey, Record<string, Record<string, unknown>>>>;
declare const typedOpen: TypedTable<NamedAndOpenRow>;
const idColumn = typedOpen.column("id");
export type _idColumn = Assert<Equal<typeof idColumn, number[]>>;

// An extra type that is not a parameter type is refused where a named column's is.
// @ts-expect-error Unknown parameter type 'jsonn' in column 'extraColumns'
tableOf({}, { extraColumns: "jsonn" });
// @ts-expect-error a built-in-only tableOf does not know a runner's custom types
tableOf({}, { extraColumns: "drinkSize" });
// @ts-expect-error a runner's tableOf refuses a misspelt type name too
runnerTableOf({}, { extraColumns: "drinkSiz" });
// @ts-expect-error named columns are still checked beside an extra type
tableOf({ size: "drinkSiz" }, { extraColumns: "json" });

// ---------- a table type takes extraColumns as tableOf does ----------
const openLine = defineTableType({
  name: "openLine",
  columns: { id: "int" },
  extraColumns: "json",
  entry: (row) => {
    type _openRow = Assert<Equal<typeof row, { id: number } & Record<string, unknown>>>;
    return row;
  },
});
export type _openLine = Assert<Equal<TableOf_<typeof openLine>["value"], ({ id: number } & Record<string, unknown>)[]>>;
export type _openLineRow = Assert<
  Equal<ReturnType<TableOf_<typeof openLine>["hashes"]>[number], { id: number } & Record<string, unknown>>
>;
const onlyExtras = defineTableType({ name: "onlyExtras", columns: {}, extraColumns: "float", entry: (row) => row });
export type _onlyExtras = Assert<Equal<TableOf_<typeof onlyExtras>["value"], Record<string, number>[]>>;
const extraByValue = defineTableType({ name: "extraByValue", columns: { n: "int" }, extraColumns: drinkSize, entry: (row) => row });
export type _extraByValue = Assert<
  Equal<TableOf_<typeof extraByValue>["value"], ({ n: number } & Record<string, "S" | "M" | "L">)[]>
>;
const modeOnly = defineTableType({ name: "modeOnly", columns: { n: "int" }, extraColumns: "ignore", entry: (row) => row });
export type _modeOnly = Assert<Equal<TableOf_<typeof modeOnly>["value"], { n: number }[]>>;
// @ts-expect-error Unknown parameter type 'jsonn' in extraColumns
defineTableType({ name: "typo", columns: { n: "int" }, extraColumns: "jsonn", entry: (row) => row });
// @ts-expect-error a custom type is passed by value, as it is for a column
defineTableType({ name: "byName2", columns: { n: "int" }, extraColumns: "drinkSize", entry: (row) => row });
