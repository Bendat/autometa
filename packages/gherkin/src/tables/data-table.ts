import { STEP_DATA_ERROR_CODES, StepDataError } from "../step-data/errors";
import { defaultHeaderNormalizer } from "./record-mapper";

/**
 * Options for {@link DataTable.asInstances}.
 */
export interface DataTableInstanceOptions<T> {
  /**
   * Maps a table header to a property of the class: `{ Item: "item" }`. Headers that are not
   * listed are camel-cased (`Reports To` becomes `reportsTo`).
   */
  readonly headerMap?: Readonly<Record<string, Extract<keyof T, string>>>;
  /**
   * When true, a header that maps to no property of the instance is an error instead of being
   * assigned anyway. A property counts when `key in instance`, so give fields initial values.
   */
  readonly strict?: boolean;
}

/**
 * Options for {@link createDataTable}.
 */
export interface DataTableOptions {
  /**
   * Transpose the table before anything reads it. Use it for vertical (key/value) tables, so the
   * keys in the first column become the headers the accessors expect. Cucumber-JVM's
   * `@Transpose`.
   */
  readonly transpose?: boolean;
}

type Grid = readonly (readonly string[])[];

/**
 * A grid of strings: cucumber-js's `DataTable` plus Cucumber-JVM's accessors.
 *
 * - Cucumber-js core, with cucumber-js's behaviour: {@link raw}, {@link rows}, {@link hashes},
 *   {@link rowsHash}, {@link transpose}.
 * - Cucumber-JVM accessors: {@link row}, {@link column}, {@link cell}, {@link subTable},
 *   {@link height}, {@link width}, {@link isEmpty}.
 * - {@link hashesBy}: records keyed by a column (the replacement for the older `matrix` table).
 * - {@link asInstances}: one class instance per body row.
 *
 * Numbers are **grid positions**: the header row is row 0, as in {@link raw}. Names are headers.
 * Every cell is a string. Nothing is converted.
 *
 * ```gherkin
 * Given the menu
 *   | drink      | size |
 *   | Flat White | M    |
 * ```
 * ```ts
 * table.cell(1, 0); // "Flat White" (row 0 is the header)
 * table.hashes();   // [{ drink: "Flat White", size: "M" }]
 * ```
 */
export class DataTable {
  private readonly grid: readonly (readonly string[])[];

  /**
   * @param raw the table's rows, header included. Every row needs the same number of cells,
   * which Gherkin guarantees for a table in a feature file.
   */
  constructor(raw: Grid) {
    const width = raw[0]?.length ?? 0;
    raw.forEach((row, index) => {
      if (row.length !== width) {
        throw new RangeError(
          `A data table needs every row to have the same number of cells: row ${index} has ${row.length} and row 0 has ${width}.`
        );
      }
    });
    this.grid = raw.map((row) => Object.freeze([...row]));
  }

  /** Number of rows, the header row included. */
  get height(): number {
    return this.grid.length;
  }

  /** Number of columns. */
  get width(): number {
    return this.grid[0]?.length ?? 0;
  }

  /** True when the table has no rows or no columns. */
  get isEmpty(): boolean {
    return this.height === 0 || this.width === 0;
  }

  /** Every row, header included. Returns a copy. */
  raw(): string[][] {
    return this.grid.map((row) => [...row]);
  }

  /** Every row except the first (cucumber-js's meaning, not Cucumber-JVM's). Returns a copy. */
  rows(): string[][] {
    return this.grid.slice(1).map((row) => [...row]);
  }

  /**
   * One object per body row, keyed by the header row. A header that appears twice keeps the
   * last column's value, as in cucumber-js.
   */
  hashes(): Record<string, string>[] {
    const [header, ...body] = this.grid;
    if (!header) {
      return [];
    }
    return body.map((row) => recordOf(header, row));
  }

  /**
   * A two-column table as one object: the first column is the key, the second the value.
   * Throws when any row does not have exactly two cells, as cucumber-js does.
   */
  rowsHash(): Record<string, string> {
    if (!this.grid.every((row) => row.length === 2)) {
      const badRow = this.grid.findIndex((row) => row.length !== 2);
      throw misuse(
        `rowsHash() needs a table whose rows all have exactly two columns (a key and a value): row ${badRow} has ${(this.grid[badRow] as readonly string[]).length}.`
      );
    }
    return Object.fromEntries(this.grid.map(([key, value]) => [key as string, value as string]));
  }

  /** Swap rows and columns. */
  transpose(): DataTable {
    if (this.isEmpty) {
      return new DataTable([]);
    }
    const columns = Array.from({ length: this.width }, (_, column) =>
      this.grid.map((row) => row[column] as string)
    );
    return new DataTable(columns);
  }

  /** The whole grid row `index`, header row included (row 0). */
  row(index: number): string[] {
    this.assertIndex("row", index, this.height);
    return [...(this.grid[index] as readonly string[])];
  }

  /**
   * By position: grid column `index`, header cell included.
   * By header name: the cells below that header.
   */
  column(index: number): string[];
  column(header: string): string[];
  column(indexOrHeader: number | string): string[] {
    if (typeof indexOrHeader === "number") {
      const position = this.assertIndex("column", indexOrHeader, this.width);
      return this.grid.map((row) => row[position] as string);
    }
    const index = this.columnOfHeader(indexOrHeader);
    return this.grid.slice(1).map((row) => row[index] as string);
  }

  /** The cell at grid position `(row, column)`: `cell(1, 2)` is `raw()[1][2]`. */
  cell(row: number, column: number): string {
    this.assertIndex("row", row, this.height, `cell(${row}, ${column})`);
    this.assertIndex("column", column, this.width, `cell(${row}, ${column})`);
    return (this.grid[row] as readonly string[])[column] as string;
  }

  /**
   * A table made of part of this one. `from` positions are inclusive, `to` positions are
   * exclusive and default to the table's edge: `subTable(1, 0)` is the table without its header.
   */
  subTable(fromRow: number, fromColumn: number, toRow?: number, toColumn?: number): DataTable {
    const endRow = toRow ?? this.height;
    const endColumn = toColumn ?? this.width;
    const call = `subTable(${[fromRow, fromColumn, toRow, toColumn]
      .filter((value) => value !== undefined)
      .join(", ")})`;
    for (const [name, value, limit] of [
      ["fromRow", fromRow, this.height],
      ["toRow", endRow, this.height],
      ["fromColumn", fromColumn, this.width],
      ["toColumn", endColumn, this.width],
    ] as const) {
      if (!Number.isInteger(value) || value < 0 || value > limit) {
        throw misuse(
          `${call}: ${name} is ${value}, but it must be a whole number from 0 to ${limit} (this table has ${this.describeSize()}).`
        );
      }
    }
    if (fromRow > endRow || fromColumn > endColumn) {
      throw misuse(
        `${call}: the range is backwards (rows ${fromRow} to ${endRow}, columns ${fromColumn} to ${endColumn}); "to" must not be before "from".`
      );
    }
    return new DataTable(
      this.grid.slice(fromRow, endRow).map((row) => row.slice(fromColumn, endColumn))
    );
  }

  /**
   * Body rows keyed by one column's value, as `{ key: { header: cell, ... } }`.
   *
   * - With no argument the key is the first column; `hashesBy("drink")` names a header and
   *   `hashesBy(0)` a grid column.
   * - When the key column's own header is blank, as in the top-left corner of a two-way table,
   *   the key column is left out of each record. A named key column keeps its cell in the record.
   * - A key that appears twice is an error that names both rows.
   *
   * ```gherkin
   * |            | S    | M    |
   * | Flat White | 3.20 | 3.60 |
   * | Latte      | 3.40 | 3.90 |
   * ```
   * ```ts
   * table.hashesBy()["Latte"].M; // "3.90"
   * ```
   */
  hashesBy(keyColumn: string | number = 0): Record<string, Record<string, string>> {
    if (this.height === 0) {
      return {};
    }
    const keyIndex =
      typeof keyColumn === "number"
        ? this.assertIndex("column", keyColumn, this.width, `hashesBy(${keyColumn})`)
        : this.columnOfHeader(keyColumn, `hashesBy("${keyColumn}")`);
    const header = this.grid[0] as readonly string[];
    const dropKey = header[keyIndex] === "";
    const recordHeader = dropKey ? header.filter((_, index) => index !== keyIndex) : header;

    const rowOfKey = new Map<string, number>();
    const entries: [string, Record<string, string>][] = [];
    this.grid.slice(1).forEach((row, offset) => {
      const gridRow = offset + 1;
      const key = row[keyIndex] as string;
      const seen = rowOfKey.get(key);
      if (seen !== undefined) {
        throw misuse(
          `hashesBy(): the key "${key}" appears in rows ${seen} and ${gridRow} (column ${keyIndex}); keys must be unique. Row 0 is the header.`
        );
      }
      rowOfKey.set(key, gridRow);
      const cells = dropKey ? row.filter((_, index) => index !== keyIndex) : row;
      entries.push([key, recordOf(recordHeader, cells)]);
    });
    return Object.fromEntries(entries);
  }

  /**
   * One instance of `type` per body row. The class is constructed with `new` and no arguments,
   * then each cell is assigned (as a string) to the property its header maps to: the
   * `headerMap` entry, else the camel-cased header.
   *
   * ```ts
   * class Item { name = ""; reportsTo = ""; }
   * table.asInstances(Item, { headerMap: { Name: "name" } }); // Item[]
   * ```
   */
  asInstances<T extends object>(
    type: new () => T,
    options: DataTableInstanceOptions<T> = {}
  ): T[] {
    const { headerMap, strict = false } = options;
    return this.hashes().map((record) => {
      const instance = new type();
      for (const [header, value] of Object.entries(record)) {
        const property =
          headerMap !== undefined && Object.prototype.hasOwnProperty.call(headerMap, header)
            ? headerMap[header]
            : defaultHeaderNormalizer(header);
        if (property === undefined || (strict && !(property in instance))) {
          if (strict) {
            throw misuse(
              `asInstances(${type.name || "class"}): the header "${header}" maps to no property of the class${
                property === undefined ? "" : ` (looked for "${property}")`
              }. Add it to headerMap, or drop the strict option.`
            );
          }
          continue;
        }
        (instance as Record<string, unknown>)[property] = value;
      }
      return instance;
    });
  }

  private describeSize(): string {
    const rows = `${this.height} ${this.height === 1 ? "row" : "rows"}`;
    const columns = `${this.width} ${this.width === 1 ? "column" : "columns"}`;
    const rowRange = this.height === 0 ? "" : ` (0–${this.height - 1}; row 0 is the header)`;
    const columnRange = this.width === 0 ? "" : ` (0–${this.width - 1})`;
    return `${rows}${rowRange} and ${columns}${columnRange}`;
  }

  private assertIndex(
    axis: "row" | "column",
    index: number,
    limit: number,
    call = `${axis}(${index})`
  ): number {
    if (!Number.isInteger(index) || index < 0 || index >= limit) {
      throw misuse(
        `${call} is outside the table: it has ${this.describeSize()}.`
      );
    }
    return index;
  }

  private columnOfHeader(header: string, call = `column("${header}")`): number {
    const headers = this.grid[0] ?? [];
    const first = headers.indexOf(header);
    if (first === -1) {
      throw misuse(
        `${call}: this table has no header "${header}". Its headers are: ${
          headers.length === 0 ? "(none)" : headers.map((name) => `"${name}"`).join(", ")
        }.`
      );
    }
    const second = headers.indexOf(header, first + 1);
    if (second !== -1) {
      throw misuse(
        `${call}: the header "${header}" appears in columns ${first} and ${second}; read one by position instead.`
      );
    }
    return first;
  }
}

/** The coded error for a `DataTable` accessor used wrongly (AM3303). */
function misuse(message: string): StepDataError {
  return new StepDataError(STEP_DATA_ERROR_CODES.tableMisuse, message);
}

function recordOf(header: readonly string[], cells: readonly string[]): Record<string, string> {
  return Object.fromEntries(header.map((name, index) => [name, cells[index] as string]));
}

/**
 * Builds a {@link DataTable} from a raw grid, optionally transposed first.
 */
export function createDataTable(
  raw: Grid,
  options: DataTableOptions = {}
): DataTable {
  const table = new DataTable(raw);
  return options.transpose === true ? table.transpose() : table;
}
