import { createDataTable, type DataTable } from "../tables/data-table";
import { defaultHeaderNormalizer } from "../tables/record-mapper";
import { isAbsent, readJsonCell } from "./cell-value";
import {
  combineStepDataErrors,
  describeError,
  type CancellationSignal,
  rethrowIfCancelled,
  StepDataError,
  STEP_DATA_ERROR_CODES,
  throwIfCancelled,
} from "./errors";
import {
  describeIssues,
  isStandardSchema,
  validateSchemaSync,
  type StandardSchemaV1,
} from "./standard-schema";
import { suggest } from "./suggest";
import {
  getTableSpec,
  type ColumnSpec,
  type ColumnType,
  type ConvertedTable,
  type ParameterTypeLike,
  type TableSpecInternals,
  type TypedTable,
} from "./table-spec";

/** The outcome of reading one cell as a parameter type. */
export type CellResult =
  | { readonly matched: true; readonly value: unknown }
  | { readonly matched: false };

/**
 * One parameter type, ready to read cells. Whoever runs the steps supplies these (the executor
 * builds them from the runner's parameter types), because a transformer needs the world.
 */
export interface CellTypeParser {
  /** How the type reads in a message: `{drinkSize}`. */
  readonly label: string;
  /**
   * Reads the whole cell. Returns `{ matched: false }` when the cell is not of this type; a
   * transformer that throws throws here. `string`, `word` and the anonymous type take any text.
   */
  parse(cell: string): CellResult | Promise<CellResult>;
}

/** Finds the parser for a column type: a parameter-type name, or a parameter type as a value. */
export type CellTypeResolver = (
  type: string | ParameterTypeLike
) => CellTypeParser | undefined;

export interface ResolveTableContext {
  /** The world, which a registered table type's converter receives as `this`. */
  readonly world: unknown;
  readonly cellTypes: CellTypeResolver;
  /** Transpose the table first: for a vertical (key/value) table. */
  readonly transpose?: boolean;
  /**
   * Aborted when the step ends (it timed out, or was abandoned). Checked before every converter:
   * once it is aborted, no further cell, schema or table-type converter runs against the world,
   * and reading stops with a {@link StepDataCancelledError}.
   */
  readonly signal?: CancellationSignal;
}

export type ResolvedTable = DataTable | TypedTable<unknown> | ConvertedTable<unknown, unknown>;

interface TypedRows {
  /** The spec's keys, in spec order. */
  readonly keys: readonly string[];
  /** Typed rows, one per body row. */
  readonly rows: readonly Record<string, unknown>[];
  /** The text of each cell, by key, one object per body row. */
  readonly texts: readonly Record<string, string>[];
}

/**
 * Reads a step's table through its spec: transposes it when asked, matches headers to the spec's
 * columns, converts every cell and returns the typed table. Returns `undefined` when the step has
 * no table and the spec is optional; throws {@link StepDataError} (`AM23xx`, `AM33xx`) otherwise.
 *
 * Every problem in the table is reported together, each naming its cell.
 */
export async function resolveTable(
  spec: unknown,
  raw: readonly (readonly string[])[] | undefined,
  context: ResolveTableContext
): Promise<ResolvedTable | undefined> {
  const internals = getTableSpec(spec);
  if (raw === undefined) {
    if (internals.optional) {
      return undefined;
    }
    throw new StepDataError(
      STEP_DATA_ERROR_CODES.tableMissing,
      `The step declares a table${
        internals.name === undefined ? "" : ` (${internals.name})`
      }, but this step has none. Put the table under the step in the feature file, or make it optional: ${
        internals.name ?? "tableOf(...)"
      }.optional()`
    );
  }
  const table = createDataTable(raw, context.transpose === true ? { transpose: true } : {});

  switch (internals.kind) {
    case "untyped":
      return table;
    case "columns":
      return typedTable(table, await readColumns(internals, table, context));
    case "rowSchema":
      return typedTable(table, readRowSchema(internals, table, context));
    case "entry": {
      const data = await readColumns(internals, table, context);
      const value: unknown[] = [];
      for (const [index, row] of data.rows.entries()) {
        throwIfCancelled(context.signal);
        try {
          value.push(await (internals.entry as (this: unknown, row: unknown) => unknown).call(context.world, row));
        } catch (error) {
          rethrowIfCancelled(error, context.signal);
          throw new StepDataError(
            STEP_DATA_ERROR_CODES.typeTransformerFailed,
            `The table type '${internals.name ?? "(unnamed)"}' failed to convert row ${
              index + 1
            }${where(context)}: ${describeError(error)}`,
            { cause: error }
          );
        }
      }
      return typedTable(table, data, value);
    }
    case "row": {
      const value: unknown[] = [];
      for (const [index, cells] of table.raw().entries()) {
        throwIfCancelled(context.signal);
        try {
          value.push(await internals.rowFn?.call(context.world, cells));
        } catch (error) {
          rethrowIfCancelled(error, context.signal);
          throw new StepDataError(
            STEP_DATA_ERROR_CODES.typeTransformerFailed,
            `The table type '${internals.name ?? "(unnamed)"}' failed to convert row ${index}${where(
              context
            )}: ${describeError(error)}`,
            { cause: error }
          );
        }
      }
      return withValue(table, value);
    }
    default: {
      throwIfCancelled(context.signal);
      try {
        return withValue(table, await internals.tableFn?.call(context.world, table));
      } catch (error) {
        rethrowIfCancelled(error, context.signal);
        throw new StepDataError(
          STEP_DATA_ERROR_CODES.typeTransformerFailed,
          `The table type '${internals.name ?? "(unnamed)"}' failed to convert the table: ${describeError(
            error
          )}`,
          { cause: error }
        );
      }
    }
  }
}

function where(context: { readonly transpose?: boolean }): string {
  return context.transpose === true ? " (after transposing)" : "";
}

// ---------------------------------------------------------------------------------------------
// Matching headers to columns

function headerMatches(header: string, column: ColumnSpec): boolean {
  if (column.header !== undefined) {
    return header === column.header;
  }
  return header === column.key || defaultHeaderNormalizer(header) === column.key;
}

function quoteList(names: readonly string[]): string {
  return names.length === 0 ? "(none)" : names.map((name) => `'${name}'`).join(", ");
}

/**
 * Matches each spec column to the header it reads, and collects what does not fit: a column with no header
 * (`AM2303`), a header no column reads (`AM2304`, unless the spec ignores them or reads them with a type) and two headers
 * that read as one column (`AM2312`), as do two unnamed headers that are the same key when extra columns are read with a
 * type. Reads the header only, so nothing is converted and no world is needed. `extraIndexes` are the headers that
 * extra columns are read from, when the spec reads them.
 */
function headerProblems(
  internals: TableSpecInternals,
  header: readonly string[],
  context: { readonly transpose?: boolean }
): {
  readonly problems: StepDataError[];
  readonly indexByKey: ReadonlyMap<string, number>;
  readonly extraIndexes: readonly number[];
} {
  const problems: StepDataError[] = [];
  const indexByKey = new Map<string, number>();
  const claimed = new Set<number>();
  const ambiguous = new Set<number>();
  const missing: ColumnSpec[] = [];

  for (const column of internals.columns) {
    const matches = header.flatMap((name, index) => (headerMatches(name, column) ? [index] : []));
    if (matches.length === 0) {
      if (!column.optional) {
        missing.push(column);
      }
      continue;
    }
    if (matches.length > 1) {
      matches.forEach((index) => ambiguous.add(index));
      problems.push(
        new StepDataError(
          STEP_DATA_ERROR_CODES.columnAmbiguous,
          `Headers ${quoteList(matches.map((index) => header[index] as string))} all read as column '${
            column.key
          }'; give the table one of them${where(context)}.`
        )
      );
      continue;
    }
    const [index] = matches as [number];
    indexByKey.set(column.key, index);
    claimed.add(index);
  }

  const unexpected = header.flatMap((name, index) => (claimed.has(index) ? [] : [name]));
  for (const column of missing) {
    const guess = suggest(column.header ?? column.key, unexpected);
    problems.push(
      new StepDataError(
        STEP_DATA_ERROR_CODES.columnMissing,
        `Column '${column.header ?? column.key}' is missing${where(context)}: the step declares ${quoteList(
          internals.columns.map((spec) => spec.header ?? spec.key)
        )}, and the table has ${quoteList(header)}.${
          guess === undefined ? "" : ` Did you mean '${column.header ?? column.key}' for '${guess}'?`
        }`
      )
    );
  }
  if (internals.extraColumns === "error") {
    for (const name of unexpected) {
      const guess = suggest(
        name,
        missing.map((column) => column.header ?? column.key)
      );
      problems.push(
        new StepDataError(
          STEP_DATA_ERROR_CODES.columnUnexpected,
          `Column '${name}' is not one of the columns the step declares (${quoteList(
            internals.columns.map((spec) => spec.header ?? spec.key)
          )})${where(context)}.${
            guess === undefined ? "" : ` Did you mean '${guess}'?`
          } Declare it, or allow extra columns: tableOf(columns, { extraColumns: "ignore" }).`
        )
      );
    }
  }

  const extraIndexes =
    typeof internals.extraColumns === "object"
      ? header.flatMap((_, index) => (claimed.has(index) || ambiguous.has(index) ? [] : [index]))
      : [];
  problems.push(...extraColumnProblems(internals, header, extraIndexes, context));

  return { problems, indexByKey, extraIndexes };
}

/** The headers read as extra columns that cannot be: the same key twice, or the key of a column the step names by another header. */
function extraColumnProblems(
  internals: TableSpecInternals,
  header: readonly string[],
  extraIndexes: readonly number[],
  context: { readonly transpose?: boolean }
): StepDataError[] {
  const problems: StepDataError[] = [];
  const reported = new Set<string>();
  for (const index of extraIndexes) {
    const name = header[index] as string;
    if (reported.has(name)) {
      continue;
    }
    const same = extraIndexes.filter((other) => header[other] === name);
    const named = internals.columns.find((column) => column.key === name);
    if (same.length > 1) {
      reported.add(name);
      problems.push(
        new StepDataError(
          STEP_DATA_ERROR_CODES.columnAmbiguous,
          `Headers ${quoteList(same.map((other) => header[other] as string))} are the same key in the extra columns; ` +
            `give the table one of them${where(context)}.`
        )
      );
    } else if (named !== undefined) {
      reported.add(name);
      problems.push(
        new StepDataError(
          STEP_DATA_ERROR_CODES.columnAmbiguous,
          `Header '${name}' is the key of the column the step declares as '${named.header ?? named.key}'; ` +
            `rename it, so the extra columns do not read as that column${where(context)}.`
        )
      );
    }
  }
  return problems;
}

/** Matches each spec column to the header it reads, and finds the headers read as extra columns; throws when the table does not fit. */
function matchHeaders(
  internals: TableSpecInternals,
  header: readonly string[],
  context: ResolveTableContext
): { readonly indexByKey: ReadonlyMap<string, number>; readonly extraIndexes: readonly number[] } {
  const { problems, indexByKey, extraIndexes } = headerProblems(internals, header, context);
  if (problems.length > 0) {
    throw combineStepDataErrors(problems, "The table does not fit what the step declares:");
  }
  return { indexByKey, extraIndexes };
}

/**
 * The problems a table's header has with the columns a step declares, one `StepDataError` each (`AM2303`, `AM2304`,
 * `AM2312`), without reading a cell: the check `autometa verify` makes before a run. `header` is the table's first row
 * (its first column, when the step transposes it). A spec that declares no columns (an untyped table, a row schema, a row
 * or table converter) has no header to fit and gives none.
 */
export function checkTableHeader(
  spec: unknown,
  header: readonly string[],
  options: { readonly transpose?: boolean } = {}
): readonly StepDataError[] {
  const internals = getTableSpec(spec);
  if (internals.kind !== "columns" && internals.kind !== "entry") {
    return [];
  }
  return headerProblems(internals, header, options).problems;
}

// ---------------------------------------------------------------------------------------------
// Converting cells

/** The cell type that reads `#null`, `#notpresent`, JSON values and text: see `readJsonCell`. */
const JSON_CELL_TYPE = "json";

function isStringLikeName(type: ColumnType): boolean {
  return typeof type === "string" && ["string", "word", ""].includes(type);
}

function describeType(type: ColumnType): string {
  if (typeof type === "string") {
    return `{${type}}`;
  }
  // A callable schema (ArkType) has a function `name`, which is not a parameter type's name.
  if (isStandardSchema(type)) {
    return "its schema";
  }
  return "name" in type && typeof type.name === "string" ? `{${type.name}}` : "its schema";
}

/** The same test the declaration uses, so a callable schema is read as a schema, not a type. */
function isSchemaType(type: ColumnType): type is StandardSchemaV1 {
  return isStandardSchema(type);
}

/** A column read from a header the spec does not name, with the type `extraColumns` gives it. */
interface ExtraColumnSpec extends ColumnSpec {
  readonly extra: true;
}

async function readCell(
  column: ColumnSpec | ExtraColumnSpec,
  cell: string,
  position: string,
  context: ResolveTableContext
): Promise<{ readonly value: unknown } | { readonly problem: StepDataError }> {
  if (cell === "" && column.optional) {
    return { value: undefined };
  }
  const type = column.type;
  if (cell === "" && isStringLikeName(type)) {
    // A string column takes the cell's text as it is, empty or not.
    return { value: "" };
  }
  const subject = `Cell '${cell}' in column '${column.header ?? column.key}' (${position}${
    context.transpose === true ? ", after transposing" : ""
  })`;

  throwIfCancelled(context.signal);
  if (isSchemaType(type)) {
    const outcome = validateSchemaSync(type, cell);
    if (outcome.ok === "async") {
      return {
        problem: new StepDataError(
          STEP_DATA_ERROR_CODES.schemaAsync,
          `The schema for column '${column.key}' is asynchronous; table schemas must validate synchronously.`
        ),
      };
    }
    if (!outcome.ok) {
      return {
        problem: new StepDataError(
          STEP_DATA_ERROR_CODES.schemaRejected,
          `${subject} does not match its schema: ${describeIssues(outcome.issues)}`
        ),
      };
    }
    return { value: outcome.value };
  }

  const parser = context.cellTypes(type);
  if (parser === undefined && type === JSON_CELL_TYPE) {
    // `json` is built in, and a runner that registers a parameter type of that name reads its cells itself.
    const read = readJsonCell(cell);
    return read.ok
      ? { value: read.value }
      : {
          problem: new StepDataError(
            STEP_DATA_ERROR_CODES.cellMismatch,
            `${subject} is not a {json} cell: ${read.reason}.`
          ),
        };
  }
  if (parser === undefined) {
    return {
      problem: new StepDataError(
        STEP_DATA_ERROR_CODES.cellMismatch,
        `Unknown parameter type ${describeType(type)} in column '${column.key}': register it with the runner's parameter types.`
      ),
    };
  }
  try {
    const result = await parser.parse(cell);
    if (result.matched) {
      return { value: result.value };
    }
  } catch (error) {
    rethrowIfCancelled(error, context.signal);
    return {
      problem: new StepDataError(
        STEP_DATA_ERROR_CODES.transformerFailed,
        `${subject}: the ${parser.label} transformer failed: ${describeError(error)}`,
        { cause: error }
      ),
    };
  }
  if (cell === "" && !isStringLikeName(type)) {
    return {
      problem: new StepDataError(
        STEP_DATA_ERROR_CODES.cellEmpty,
        "extra" in column
          ? `${subject} is empty, and ${describeType(type)} does not read an empty cell. Fill it in, or read the extra columns with a type that does, such as "json" or "string".`
          : `${subject} is empty, and the column is required. Fill it in, or declare the column optional: ${
              column.key
            }: { type: ${typeof type === "string" ? `"${type}"` : "..."}, optional: true }`
      ),
    };
  }
  return {
    problem: new StepDataError(
      STEP_DATA_ERROR_CODES.cellMismatch,
      `${subject} does not match ${parser.label}; a cell is matched as a whole.`
    ),
  };
}

async function readColumns(
  internals: TableSpecInternals,
  table: DataTable,
  context: ResolveTableContext
): Promise<TypedRows> {
  const [header = [], ...body] = table.raw();
  const { indexByKey, extraIndexes } = matchHeaders(internals, header, context);
  const extraType = typeof internals.extraColumns === "object" ? internals.extraColumns.type : undefined;
  // One column per header the spec does not name, keyed by the header as written.
  const extras: (ExtraColumnSpec & { readonly index: number })[] =
    extraType === undefined
      ? []
      : extraIndexes.map((index) => ({
          key: header[index] as string,
          type: extraType,
          header: undefined,
          optional: false,
          extra: true as const,
          index,
        }));
  const keys = [...internals.columns.map((column) => column.key), ...extras.map((column) => column.key)];
  const rows: Record<string, unknown>[] = [];
  const texts: Record<string, string>[] = [];
  const problems: StepDataError[] = [];

  for (const [offset, cells] of body.entries()) {
    const row: Record<string, unknown> = {};
    const text: Record<string, string> = {};
    for (const column of internals.columns) {
      const index = indexByKey.get(column.key);
      const cell = index === undefined ? "" : (cells[index] as string);
      defineEntry(text, column.key, cell);
      if (index === undefined) {
        defineEntry(row, column.key, undefined);
        continue;
      }
      const result = await readCell(column, cell, `row ${offset + 1}`, context);
      if ("problem" in result) {
        problems.push(result.problem);
      } else if (!isAbsent(result.value)) {
        // `#notpresent`: the row has no such key.
        defineEntry(row, column.key, result.value);
      }
    }
    for (const column of extras) {
      const cell = cells[column.index] ?? "";
      defineEntry(text, column.key, cell);
      const result = await readCell(column, cell, `row ${offset + 1}`, context);
      if ("problem" in result) {
        problems.push(result.problem);
      } else if (!isAbsent(result.value)) {
        defineEntry(row, column.key, result.value);
      }
    }
    rows.push(row);
    texts.push(text);
  }

  if (problems.length > 0) {
    throw combineStepDataErrors(
      problems,
      `${problems.length} cells do not fit what the step declares (row 0 is the header):`
    );
  }
  return { keys, rows, texts };
}

/**
 * What a row holds under `key`: only its own property. A row is a plain object, so a key it does not have (`#notpresent`)
 * called `constructor`, `toString` or `__proto__` would otherwise read what `Object.prototype` has there.
 */
function ownValue<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

/** Sets an own property whatever the key is: a header called `__proto__` is a key, not a prototype. */
function defineEntry(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true });
}

/** A header that is a plain word is a key as written; anything else is camel-cased. */
function rowSchemaKey(header: string, headers: Readonly<Record<string, string>>): string {
  const named = Object.prototype.hasOwnProperty.call(headers, header) ? headers[header] : undefined;
  if (named !== undefined) {
    return named;
  }
  if (/^[A-Za-z0-9_$]+$/.test(header)) {
    return header;
  }
  return defaultHeaderNormalizer(header) ?? header;
}

function readRowSchema(
  internals: TableSpecInternals,
  table: DataTable,
  context: ResolveTableContext
): TypedRows {
  const schema = internals.rowSchema as StandardSchemaV1;
  const [header = [], ...body] = table.raw();
  const keyOf = header.map((name) => rowSchemaKey(name, internals.headers));
  const duplicates = keyOf.flatMap((key, index) =>
    keyOf.indexOf(key) === index ? [] : [key]
  );
  if (duplicates.length > 0) {
    throw new StepDataError(
      STEP_DATA_ERROR_CODES.columnAmbiguous,
      `Two headers read as the same key (${quoteList([...new Set(duplicates)])})${where(
        context
      )}; rename one, or map them with the headers option.`
    );
  }
  const headerKeys = [...keyOf];
  const rows: Record<string, unknown>[] = [];
  const texts: Record<string, string>[] = [];
  const problems: StepDataError[] = [];
  for (const [offset, cells] of body.entries()) {
    const input: Record<string, string> = {};
    keyOf.forEach((key, index) => {
      input[key] = cells[index] as string;
    });
    throwIfCancelled(context.signal);
    const outcome = validateSchemaSync(schema, input);
    if (outcome.ok === "async") {
      throw new StepDataError(
        STEP_DATA_ERROR_CODES.schemaAsync,
        "The row schema is asynchronous; table schemas must validate synchronously."
      );
    }
    if (!outcome.ok) {
      problems.push(
        new StepDataError(
          STEP_DATA_ERROR_CODES.schemaRejected,
          `Row ${offset + 1}${where(context)} does not match the row schema: ${describeIssues(
            outcome.issues
          )}`
        )
      );
      continue;
    }
    rows.push(outcome.value as Record<string, unknown>);
    texts.push(input);
  }
  if (problems.length > 0) {
    throw combineStepDataErrors(
      problems,
      `${problems.length} rows do not match the row schema (row 0 is the header):`
    );
  }
  // A schema may add or rename properties, so the columns are what it produced: the keys of the
  // transformed rows, in first-seen order. A table with no rows has no output to look at, so it
  // keeps the header keys.
  const outputKeys = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      outputKeys.add(key);
    }
  }
  const keys = rows.length === 0 ? headerKeys : [...outputKeys];
  return { keys, rows, texts };
}

// ---------------------------------------------------------------------------------------------
// The typed table

function withValue(table: DataTable, value: unknown): ConvertedTable<unknown, unknown> {
  const converted = Object.create(table) as object;
  Object.defineProperty(converted, "value", {
    value,
    enumerable: true,
    configurable: true,
  });
  return converted as ConvertedTable<unknown, unknown>;
}

function typedTable(
  table: DataTable,
  data: TypedRows,
  ...value: readonly [unknown] | readonly []
): TypedTable<unknown> | ConvertedTable<unknown, unknown> {
  const typed = Object.create(table) as Record<string, unknown>;
  const define = (name: string, member: unknown): void => {
    Object.defineProperty(typed, name, { value: member, configurable: true, enumerable: false });
  };

  define("hashes", () => data.rows.map((row) => ({ ...row })));

  define("column", (keyOrIndex: string | number) => {
    if (typeof keyOrIndex === "string" && data.keys.includes(keyOrIndex)) {
      return data.rows.map((row) => ownValue(row, keyOrIndex));
    }
    return table.column(keyOrIndex as never);
  });

  // asInstances keeps its raw behaviour (D-27): it reads the grid as strings, with headerMap keyed
  // by the original headers, not the typed rows hashes() now returns.
  define("asInstances", (...args: Parameters<DataTable["asInstances"]>) =>
    table.asInstances(...args)
  );

  define("hashesBy", (keyColumn?: string | number) => {
    if (typeof keyColumn !== "string") {
      return table.hashesBy(keyColumn);
    }
    if (!data.keys.includes(keyColumn)) {
      throw new RangeError(
        `hashesBy("${keyColumn}"): this table has no column "${keyColumn}". Its columns are: ${data.keys
          .map((key) => `"${key}"`)
          .join(", ")}.`
      );
    }
    const rowOfKey = new Map<string, number>();
    const entries: [string, unknown][] = [];
    data.rows.forEach((row, offset) => {
      // The text of the cell when the column is a header; a column a schema made up has no
      // cell, so its key is the produced value as text.
      const text = ownValue(data.texts[offset] as Record<string, string>, keyColumn);
      const key = text ?? String(ownValue(row, keyColumn));
      const seen = rowOfKey.get(key);
      if (seen !== undefined) {
        throw new RangeError(
          `hashesBy("${keyColumn}"): the key "${key}" appears in rows ${seen} and ${
            offset + 1
          }; keys must be unique. Row 0 is the header.`
        );
      }
      rowOfKey.set(key, offset + 1);
      entries.push([key, { ...row }]);
    });
    return Object.fromEntries(entries);
  });

  if (value.length > 0) {
    Object.defineProperty(typed, "value", {
      value: value[0],
      enumerable: true,
      configurable: true,
    });
  }
  return typed as unknown as TypedTable<unknown>;
}
