/**
 * Reading a step's table in the suite tree. A step's world has `table`, the step's `DataTable` (or `undefined` when
 * the feature step has none): its cells are the text of the feature file. The builder's `world.runtime` also gave
 * tables shaped by `requireTable("horizontal" | "vertical")`, with numbers and booleans already converted; these
 * helpers give the same shapes from `world.table`.
 */
import { tryGetAttachmentContext } from "@autometa/core/executor";
import { createTable, type DataTable } from "@autometa/core/gherkin";

interface TableWorld {
  readonly table: DataTable | undefined;
}

/** The step's table; throws when the feature step has none. Pass `{ transpose: true }` for a vertical table. */
export function requireDataTable(world: TableWorld, options?: { readonly transpose?: boolean }): DataTable {
  const table = world.table;
  if (!table) {
    throw new RangeError(
      "No data table is attached to the current step. Put the table directly under the step in the feature file."
    );
  }
  return options?.transpose === true ? table.transpose() : table;
}

/** The step's table with a header row, as records whose cells are converted (`"2"` is `2`, `"true"` is `true`). */
export function requireTable(world: TableWorld, shape: "horizontal"): ReturnType<typeof horizontal>;
/** The step's table as key and value rows (first column keys), cells converted. */
export function requireTable(world: TableWorld, shape: "vertical"): ReturnType<typeof vertical>;
export function requireTable(world: TableWorld, shape: "horizontal" | "vertical") {
  const raw = requireDataTable(world).raw();
  return shape === "horizontal" ? horizontal(raw) : vertical(raw);
}

function horizontal(raw: readonly (readonly string[])[]) {
  return createTable(raw, "horizontal");
}

function vertical(raw: readonly (readonly string[])[]) {
  return createTable(raw, "vertical");
}

/**
 * The tag after the opening `"""` of the step's doc string (`json` in `"""json`), or `undefined`. The tree's world has
 * the doc string's text only; the media type is read from the feature step that is running.
 */
export function docStringMediaType(): string | undefined {
  return tryGetAttachmentContext()?.step?.docStringMediaType;
}
