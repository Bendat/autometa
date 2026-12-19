import type { DataTable } from "../tables/data-table";
import {
  isStandardSchema,
  type InferSchemaOutput,
  type StandardSchemaV1,
} from "./standard-schema";
import { StepDataDefinitionError } from "./errors";
import { refuseUnknownKeys } from "./suggest";

// ---------------------------------------------------------------------------------------------
// Cell types

/**
 * A custom parameter type as a value: the shape of an `@autometa/cucumber-expressions`
 * `ParameterTypeDefinition`. A column may name its type by this value instead of by name; the
 * type is then looked up by `name` in the runner's parameter types, and the column takes the
 * transformer's return type.
 */
export interface ParameterTypeLike<T = unknown> {
  readonly name: string;
  readonly pattern: RegExp | readonly RegExp[];
  readonly transform?: ((value: never, context: never) => T | Promise<T>) | undefined;
}

/** What a column's cells are: a parameter-type name, a parameter-type value or a Standard Schema. */
export type ColumnType = string | ParameterTypeLike | StandardSchemaV1;

/**
 * A column with options: `{ type: "int", optional: true }`, or `{ type: "string", header:
 * "Reports To" }` to name the header the column reads.
 */
export interface ColumnOptions<N extends string = string> {
  readonly type: N | ParameterTypeLike | StandardSchemaV1;
  /** The header this column reads, exactly as written in the feature. */
  readonly header?: string;
  /** The column may be absent, and an empty cell is `undefined`. */
  readonly optional?: true;
}

export type ColumnDef<N extends string = string> =
  | N
  | ParameterTypeLike
  | StandardSchemaV1
  | ColumnOptions<N>;

export type Columns<N extends string = string> = Record<string, ColumnDef<N>>;

/**
 * The `json` cell type every `tableOf` knows, whatever parameter types the runner has: it is a table cell type only, so
 * `{json}` is not a parameter type in step text.
 */
export interface JsonCellType {
  /** A cell read as JSON, `#null` or `#notpresent`, or else as text; the row has no key for `#notpresent`. */
  readonly json: unknown;
}

/** The parameter types the built-in cell types name, and what each produces. */
export interface BuiltInCellTypes extends JsonCellType {
  readonly int: number;
  readonly float: number;
  readonly number: number;
  readonly double: number;
  readonly byte: number;
  readonly short: number;
  readonly long: number;
  readonly bigdecimal: string;
  readonly biginteger: bigint;
  readonly word: string;
  readonly string: string;
  readonly "": string;
}

type ParameterTypeOutput<C> = C extends {
  readonly transform?: ((value: never, context: never) => infer T) | undefined;
}
  ? Awaited<T>
  : string;

type CellOut<C, M> = C extends StandardSchemaV1
  ? InferSchemaOutput<C>
  : C extends { readonly name: string; readonly pattern: unknown }
    ? ParameterTypeOutput<C>
    : C extends keyof M
      ? M[C]
      : never;

type ColumnOut<D, M> = D extends StandardSchemaV1
  ? CellOut<D, M>
  : D extends { readonly type: infer C }
    ? D extends { readonly optional: true }
      ? CellOut<C, M> | undefined
      : CellOut<C, M>
    : CellOut<D, M>;

type IsJsonColumn<D> = D extends "json" ? true : D extends { readonly type: "json" } ? true : false;

/** The keys of the columns that read their cells as `json`: a row may leave such a key out (`#notpresent`). */
type JsonColumnKeys<S> = { [K in keyof S]-?: IsJsonColumn<S[K]> extends true ? K : never }[keyof S];

type Flatten<T> = { [K in keyof T]: T[K] };

/**
 * The row a column spec produces: `{ drink: string; shots: number }`. A `json` column is `unknown`, and its key is
 * optional, because a cell of `#notpresent` leaves the key out.
 */
export type RowOf<S, M> = Flatten<
  { -readonly [K in Exclude<keyof S, JsonColumnKeys<S>>]: ColumnOut<S[K], M> } & {
    -readonly [K in JsonColumnKeys<S>]?: ColumnOut<S[K], M>;
  }
>;

type UnknownTypeMessage<C, K> = `Unknown parameter type '${C & string}' in column '${K & string}'`;

type BadType<C, K, M> = C extends ParameterTypeLike | StandardSchemaV1 | keyof M
  ? never
  : UnknownTypeMessage<C, K>;

type CheckColumn<D, K, M> = D extends StandardSchemaV1
  ? unknown
  : D extends string
    ? [BadType<D, K, M>] extends [never]
      ? unknown
      : { readonly error: BadType<D, K, M> }
    : D extends { readonly type: infer C }
      ? [BadType<C, K, M>] extends [never]
        ? unknown
        : { readonly type: { readonly error: BadType<C, K, M> } }
      : unknown;

/**
 * Maps every column that is fine to `unknown`, so `S & CheckColumns<S, M>` leaves `S` as written,
 * and a column whose type name is not a parameter type to a message naming the column.
 */
export type CheckColumns<S, M> = { [K in keyof S]: CheckColumn<S[K], K, M> };

/** What `extraColumns` may be: a mode, or the cell type that reads every column the spec does not name. */
export type ExtraColumns = "error" | "ignore" | ColumnType;

/** The error text of an `extraColumns` cell type that is not a parameter type. */
type UnknownExtraTypeMessage<C> = `Unknown parameter type '${C & string}' in extraColumns`;

type BadExtraType<C, M> = C extends ParameterTypeLike | StandardSchemaV1 | keyof M
  ? never
  : UnknownExtraTypeMessage<C>;

/** Leaves `extraColumns` as written when it is a parameter type, and turns a misspelt type name into a message. */
export type CheckExtraType<C, M> = C extends StandardSchemaV1
  ? unknown
  : [BadExtraType<C, M>] extends [never]
    ? unknown
    : { readonly error: BadExtraType<C, M> };

/** The row of a spec whose unnamed columns are read as `T`: the named columns' row, and a `T` for every other key. */
export type WithExtraColumns<R, T> = [keyof R] extends [never] ? Record<string, T> : R & Record<string, T>;

export interface TableSpecOptions {
  /**
   * What to do with a column in the feature that the spec does not name:
   *
   * - `"error"` (the default) fails with a did-you-mean, because the usual cause is a typo;
   * - `"ignore"` skips the column;
   * - a cell type (`"json"`, `"int"`, a runner's parameter-type name, a parameter type or a Standard
   *   Schema) reads every such column with it, and the row has a key for each, the header as written.
   *   It is how a table whose columns are not known in advance is read: `tableOf({}, { extraColumns:
   *   "json" })`, with `transpose: true` for a vertical `| field | value |` table. A named column keeps
   *   its own type. `"error"` and `"ignore"` are the modes, so a type cannot have either name.
   */
  readonly extraColumns?: ExtraColumns;
}

/** The options of a `tableOf` whose unnamed columns are an error or skipped. */
export interface TableSpecModeOptions {
  readonly extraColumns?: "error" | "ignore";
}

// ---------------------------------------------------------------------------------------------
// The table on the world

/**
 * A step's table when its options declare a spec. Everything on {@link DataTable} keeps its
 * meaning and its string cells (`raw`, `rows`, `row`, `cell`, `subTable`...: they show the
 * feature file as written); `hashes()`, `column(name)` and `hashesBy(name)` return the spec's
 * typed rows.
 */
export interface TypedTable<R> extends Omit<DataTable, "hashes" | "column" | "hashesBy"> {
  /** One typed object per body row, keyed by the spec's keys. */
  hashes(): R[];
  /** The typed cells of the column the spec calls `key`. */
  column<K extends keyof R & string>(key: K): R[K][];
  /** Grid column `index`, header cell included, as strings. */
  column(index: number): string[];
  /** Typed rows keyed by the text of the `keyColumn` cell. */
  hashesBy<K extends keyof R & string>(keyColumn: K): Record<string, R>;
  hashesBy(keyColumn?: number): Record<string, Record<string, string>>;
}

/** A typed table from a registered table type: the typed table plus its converted `value`. */
export type ConvertedTable<R, V> = TypedTable<R> & { readonly value: V };

/** Marks a spec that declares no registered value. */
export interface NoValue {
  readonly "~noValue": true;
}

/**
 * What a step's `table` option declares: how the table's rows read, and so how `table` is typed.
 * `R` is the row type, `V` the registered `value` type (none for `tableOf`), and `Opt` whether the
 * step may run without a table.
 */
export interface TableSpec<R, V = NoValue, Opt extends boolean = false> {
  /** Type-level only: carries `R`, `V` and `Opt`. Not present at run time. */
  readonly "~types": { readonly row: R; readonly value: V; readonly optional: Opt };
  /** The step also runs when the feature gives it no table; `table` is then `undefined`. */
  optional(): TableSpec<R, V, true>;
}

/** The loosest table spec, for options that accept any. */
export type AnyTableSpec = TableSpec<unknown, unknown, boolean>;

/**
 * Declares a table: `tableOf({ drink: "string", shots: "int" })`. Call it with no arguments for a
 * table of strings. The functions come in two forms: this one, whose type names are the built-in
 * parameter types, and the one on a runner's steps environment, which also accepts that runner's
 * own parameter types.
 */
export interface TableOf<M> {
  /** A table of strings: required, untyped, unchecked. */
  (): TableSpec<Record<string, string>>;
  <N extends string, S extends Columns<N>>(
    columns: S & CheckColumns<S, M & JsonCellType>,
    options?: TableSpecModeOptions
  ): TableSpec<RowOf<S, M & JsonCellType>>;
  /**
   * Every column the spec does not name is read with the cell type `extraColumns` names, and the row has
   * a key for each of them (the header as written): `tableOf({}, { extraColumns: "json" })` gives rows of
   * `Record<string, unknown>`, with `#null` as `null` and `#notpresent` leaving the key out.
   */
  <N extends string, S extends Columns<N>, X extends ColumnType>(
    columns: S & CheckColumns<S, M & JsonCellType>,
    options: { readonly extraColumns: X & CheckExtraType<X, M & JsonCellType> }
  ): TableSpec<WithExtraColumns<RowOf<S, M & JsonCellType>, CellOut<X, M & JsonCellType>>>;
  /**
   * Each row, as `Record<string, string>`, is validated by one Standard Schema; `hashes()` gives
   * its output type. A header that is a plain word is used as written; others are camel-cased
   * (`Reports To` is `reportsTo`), or named in `headers`. The schema must validate synchronously.
   */
  schema<S extends StandardSchemaV1<Record<string, string>, object>>(
    rowSchema: S,
    options?: { readonly headers?: Readonly<Record<string, string>> }
  ): TableSpec<InferSchemaOutput<S>>;
}

// ---------------------------------------------------------------------------------------------
// Registered table types: Cucumber-JVM's @DataTableType

/**
 * A registered table type: a spec that also converts the table to a value. Pass it as a step's
 * `table` option, `{ table: orderLine }`; the step's `table.value` is the converted value.
 */
export interface TableType<
  N extends string = string,
  R = unknown,
  V = unknown,
  Opt extends boolean = false,
> extends TableSpec<R, V, Opt> {
  readonly kind: "tableType";
  readonly name: N;
  /** The same type, for a step that may run without a table: it keeps its name, so it is still checked as registered. */
  optional(): TableType<N, R, V, true>;
}

/** `row`: each row, headerless, becomes one `T`; the cells are strings. */
export interface RowTableTypeDefinition<N extends string, T> {
  readonly name: N;
  readonly row: (this: unknown, cells: string[]) => T | Promise<T>;
}

/** `table`: the whole table becomes one `T`. */
export interface WholeTableTypeDefinition<N extends string, T> {
  readonly name: N;
  readonly table: (this: unknown, table: DataTable) => T | Promise<T>;
}

/**
 * Registers a table type, Cucumber-JVM's `@DataTableType`. Declare it once, at the top level of a
 * module, and pass it as a step's `table` option:
 *
 * ```ts
 * export const orderLine = defineTableType({
 *   name: "orderLine",
 *   columns: { drink: "string", shots: "int" },
 *   entry: (row) => new OrderLine(row.drink, row.shots),
 * });
 *
 * When("I place these order lines", (world) => {
 *   for (const line of world.table.value) { ... } // OrderLine[]
 * }, { table: orderLine });
 * ```
 *
 * - `entry` converts each body row (`value` is `T[]`); `columns` takes the built-in cell types by
 *   name, and custom ones as parameter-type values or Standard Schemas.
 * - `row` converts each row of a headerless table (`value` is `T[]`).
 * - `table` converts the whole table (`value` is `T`).
 *
 * The converter runs when the step runs, before its handler, with the world as `this`.
 */
export interface DefineTableType {
  <N extends string, V extends string, S extends Columns<V>, T>(definition: {
    readonly name: N;
    readonly columns: S & CheckColumns<S, BuiltInCellTypes>;
    readonly extraColumns?: "error" | "ignore";
    readonly entry: (this: unknown, row: RowOf<S, BuiltInCellTypes>) => T | Promise<T>;
  }): TableType<N, RowOf<S, BuiltInCellTypes>, Awaited<T>[]>;
  /** `extraColumns` takes what `tableOf`'s does: a cell type reads every column `columns` does not name, and the row gains `Record<string, T>`. */
  <N extends string, V extends string, S extends Columns<V>, X extends ColumnType, T>(definition: {
    readonly name: N;
    readonly columns: S & CheckColumns<S, BuiltInCellTypes>;
    readonly extraColumns: X & CheckExtraType<X, BuiltInCellTypes>;
    readonly entry: (
      this: unknown,
      row: WithExtraColumns<RowOf<S, BuiltInCellTypes>, CellOut<X, BuiltInCellTypes>>
    ) => T | Promise<T>;
  }): TableType<N, WithExtraColumns<RowOf<S, BuiltInCellTypes>, CellOut<X, BuiltInCellTypes>>, Awaited<T>[]>;
  <N extends string, T>(definition: RowTableTypeDefinition<N, T>): TableType<
    N,
    Record<string, string>,
    Awaited<T>[]
  >;
  <N extends string, T>(definition: WholeTableTypeDefinition<N, T>): TableType<
    N,
    Record<string, string>,
    Awaited<T>
  >;
}

// ---------------------------------------------------------------------------------------------
// Run time

/** One normalised column of a spec. */
export interface ColumnSpec {
  readonly key: string;
  readonly type: ColumnType;
  /** The header this column reads, when named explicitly. */
  readonly header: string | undefined;
  readonly optional: boolean;
}

export type TableSpecKind = "untyped" | "columns" | "rowSchema" | "entry" | "row" | "table";

/** What a spec holds, for the code that reads a table. Reach it with {@link getTableSpec}. */
export interface TableSpecInternals {
  readonly kind: TableSpecKind;
  /** The registered type's name. */
  readonly name: string | undefined;
  readonly columns: readonly ColumnSpec[];
  readonly rowSchema: StandardSchemaV1 | undefined;
  readonly headers: Readonly<Record<string, string>>;
  /** `"error"` or `"ignore"`, or the type every column the spec does not name is read with. */
  readonly extraColumns: "error" | "ignore" | { readonly type: ColumnType };
  readonly optional: boolean;
  readonly entry: ((this: unknown, row: never) => unknown) | undefined;
  readonly rowFn: ((this: unknown, cells: string[]) => unknown) | undefined;
  readonly tableFn: ((this: unknown, table: DataTable) => unknown) | undefined;
}

const TABLE_SPEC = Symbol.for("@autometa/gherkin/table-spec");

type SpecCarrier = { readonly [TABLE_SPEC]: TableSpecInternals };

function createSpec(internals: TableSpecInternals): AnyTableSpec {
  const spec = {
    [TABLE_SPEC]: internals,
    optional() {
      return createSpec({ ...internals, optional: true });
    },
    ...(internals.name !== undefined ? { kind: "tableType", name: internals.name } : {}),
  };
  return Object.freeze(spec) as unknown as AnyTableSpec;
}

/** True for a value `tableOf`, `tableOf.schema` or `defineTableType` returned. */
export function isTableSpec(value: unknown): value is AnyTableSpec {
  return typeof value === "object" && value !== null && TABLE_SPEC in value;
}

/** The internals of a table spec; throws a `StepDataDefinitionError` (AM2313) for anything else. */
export function getTableSpec(spec: unknown): TableSpecInternals {
  if (!isTableSpec(spec)) {
    throw new StepDataDefinitionError(
      "A step's table option must come from tableOf(...), tableOf.schema(...) or defineTableType(...)."
    );
  }
  return (spec as unknown as SpecCarrier)[TABLE_SPEC];
}

const EXTRA_COLUMN_MODES: readonly unknown[] = ["error", "ignore"];

function describeSetting(value: unknown): string {
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  return typeof value === "object" && value !== null ? "an object that is not a parameter type or a Standard Schema" : String(value);
}

/** Reads `extraColumns`, as `tableOf` and `defineTableType` take it: a mode, or a cell type. */
function normaliseOptions(options: { readonly extraColumns?: unknown } | undefined): TableSpecInternals["extraColumns"] {
  const setting = options?.extraColumns ?? "error";
  if (EXTRA_COLUMN_MODES.includes(setting)) {
    return setting as "error" | "ignore";
  }
  if (isColumnType(setting)) {
    return { type: setting };
  }
  throw new StepDataDefinitionError(
    `extraColumns must be "error", "ignore" or a cell type (a parameter-type name, a parameter type or a Standard Schema), but it is ${describeSetting(setting)}.`
  );
}

function isParameterTypeLike(value: unknown): value is ParameterTypeLike {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { name?: unknown }).name === "string" &&
    "pattern" in value
  );
}

function isColumnType(value: unknown): value is ColumnType {
  return typeof value === "string" || isStandardSchema(value) || isParameterTypeLike(value);
}

function normaliseColumns(columns: Readonly<Record<string, unknown>>): ColumnSpec[] {
  return Object.entries(columns).map(([key, definition]) => {
    if (isColumnType(definition)) {
      return { key, type: definition, header: undefined, optional: false };
    }
    if (typeof definition === "object" && definition !== null && "type" in definition) {
      const options = definition as ColumnOptions;
      if (!isColumnType(options.type)) {
        throw new StepDataDefinitionError(
          `Column '${key}': type must be a parameter-type name, a parameter type or a Standard Schema.`
        );
      }
      if (options.header !== undefined && typeof options.header !== "string") {
        throw new StepDataDefinitionError(`Column '${key}': header must be a string.`);
      }
      return {
        key,
        type: options.type,
        header: options.header,
        optional: options.optional === true,
      };
    }
    throw new StepDataDefinitionError(
      `Column '${key}': expected a parameter-type name, a parameter type, a Standard Schema or { type, header?, optional? }.`
    );
  });
}

function baseInternals(): TableSpecInternals {
  return {
    kind: "untyped",
    name: undefined,
    columns: [],
    rowSchema: undefined,
    headers: {},
    extraColumns: "error",
    optional: false,
    entry: undefined,
    rowFn: undefined,
    tableFn: undefined,
  };
}

function createTableOf<M>(): TableOf<M> {
  const tableOf = ((columns?: Columns, options?: TableSpecOptions) => {
    if (options !== undefined) {
      refuseUnknownKeys("tableOf(columns, options)", "option", options, ["extraColumns"]);
    }
    if (columns === undefined) {
      return createSpec(baseInternals());
    }
    return createSpec({
      ...baseInternals(),
      kind: "columns",
      columns: normaliseColumns(columns),
      extraColumns: normaliseOptions(options),
    });
  }) as unknown as TableOf<M>;
  tableOf.schema = ((
    rowSchema: StandardSchemaV1,
    options?: { readonly headers?: Readonly<Record<string, string>> }
  ) => {
    if (options !== undefined) {
      refuseUnknownKeys("tableOf.schema(schema, options)", "option", options, ["headers"]);
    }
    if (!isStandardSchema(rowSchema)) {
      throw new StepDataDefinitionError("tableOf.schema(...) needs a Standard Schema.");
    }
    return createSpec({
      ...baseInternals(),
      kind: "rowSchema",
      rowSchema,
      headers: { ...(options?.headers ?? {}) },
    });
  }) as unknown as TableOf<M>["schema"];
  return tableOf;
}

/**
 * Declares a step's table and types it:
 *
 * ```ts
 * const OrderRows = tableOf({ drink: "string", size: "int", notes: { type: "string", optional: true } });
 *
 * When("I place these orders", (world) => {
 *   for (const order of world.table.hashes()) {
 *     order; // { drink: string; size: number; notes: string | undefined }
 *   }
 * }, { table: OrderRows });
 * ```
 *
 * The type names are the built-in parameter types (`int`, `float`, `word`, `string`...). A
 * runner's `tableOf` (from its steps environment) also accepts its own parameter types.
 */
export const tableOf: TableOf<BuiltInCellTypes> = createTableOf<BuiltInCellTypes>();

/** `tableOf` for a runner whose parameter types are `M`. Used by the runner's steps environment. */
export function createTableOfFor<M>(): TableOf<M> {
  return tableOf as unknown as TableOf<M>;
}

function requireName(name: unknown): string {
  if (typeof name !== "string" || name.trim() === "") {
    throw new StepDataDefinitionError("defineTableType needs a non-empty name.");
  }
  return name;
}

export const defineTableType: DefineTableType = ((definition: {
  readonly name: unknown;
  readonly columns?: Columns;
  readonly extraColumns?: ExtraColumns;
  readonly entry?: TableSpecInternals["entry"];
  readonly row?: TableSpecInternals["rowFn"];
  readonly table?: TableSpecInternals["tableFn"];
}) => {
  const name = requireName(definition.name);
  refuseUnknownKeys(
    `defineTableType('${name}')`,
    "key",
    definition,
    ["name", "columns", "extraColumns", "entry", "row", "table"]
  );
  const given = [definition.entry, definition.row, definition.table].filter(
    (converter) => converter !== undefined
  );
  if (given.length !== 1) {
    throw new StepDataDefinitionError(
      `defineTableType('${name}') needs exactly one of entry (with columns), row or table.`
    );
  }
  if (definition.entry !== undefined) {
    if (definition.columns === undefined) {
      throw new StepDataDefinitionError(`defineTableType('${name}'): entry needs the columns it reads.`);
    }
    return createSpec({
      ...baseInternals(),
      kind: "entry",
      name,
      columns: normaliseColumns(definition.columns),
      extraColumns: normaliseOptions(definition),
      entry: definition.entry,
    });
  }
  if (definition.row !== undefined) {
    return createSpec({ ...baseInternals(), kind: "row", name, rowFn: definition.row });
  }
  return createSpec({ ...baseInternals(), kind: "table", name, tableFn: definition.table });
}) as unknown as DefineTableType;
