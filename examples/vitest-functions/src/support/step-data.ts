/**
 * Reading a step's table and doc string through a declaration, by hand.
 *
 * The builder let a step declare them in its options (`{ table: tableOf({ ... }), docString: docStringOf.json(Schema) }`)
 * and put the result on `world.table` and `world.docString` before the handler ran. A suite-tree step takes `timeout` and
 * `tags` as options only, and `world.table` is the plain `DataTable`, so there is no declaration slot to put these in
 * yet (`tableTypes` and `docStringTypes` on a node are accepted, but no host reads them). The same declarations still
 * work: `tableOf`, `defineTableType`, `docStringOf` and `defineDocStringType` are the gherkin package's, and
 * `readTable` and `readDocString` apply them to the step that is running, the way the executor does. Cell types name
 * parameter types as in step text; they are looked up in the registry below, which holds the built-in types and this
 * example's own (`support/parameter-types.ts`).
 */
import { createCellTypeResolver } from "@autometa/core/executor";
import {
  createTableOfFor,
  resolveDocString,
  resolveTable,
  type ConvertedDocString,
  type ConvertedTable,
  type DataTable,
  type DocString,
  type DocStringSpec,
  type NoValue,
  type TableSpec,
  type TypedTable,
} from "@autometa/core/gherkin";
import { ParameterType, ParameterTypeRegistry } from "@cucumber/cucumber-expressions";

import type { HttpMethod } from "../utils/http";
import type { MenuRegion } from "../utils/regions";
import { brewBuddyParameterTypes } from "./parameter-types";
import { docStringMediaType } from "./tables";

/** `tableOf` that also accepts this example's parameter types as column types. */
export const tableOf = createTableOfFor<{
  readonly int: number;
  readonly float: number;
  readonly number: number;
  readonly word: string;
  readonly string: string;
  readonly "": string;
  readonly httpMethod: HttpMethod;
  readonly menuRegion: MenuRegion;
}>();

const registry = new ParameterTypeRegistry();
for (const type of brewBuddyParameterTypes) {
  registry.defineParameterType(
    new ParameterType(
      type.name,
      type.regexp as RegExp[],
      null,
      function (this: unknown, ...groups: string[]) {
        return type.transformer.apply(this, groups);
      },
      true,
      false
    )
  );
}

interface StepDataWorld {
  readonly table: DataTable | undefined;
  readonly docString: string | undefined;
}

type TableResult<R, V, Opt extends boolean> =
  | (V extends NoValue ? TypedTable<R> : ConvertedTable<R, V>)
  | (Opt extends true ? undefined : never);

/** The step's table, read through `spec`: typed rows, and `value` for a registered table type. */
export async function readTable<R, V, Opt extends boolean>(
  world: StepDataWorld,
  spec: TableSpec<R, V, Opt>,
  options?: { readonly transpose?: boolean }
): Promise<TableResult<R, V, Opt>> {
  const raw = world.table?.raw();
  const table = await resolveTable(spec, raw, {
    world,
    cellTypes: createCellTypeResolver(registry, world),
    ...(options?.transpose === true ? { transpose: true } : {}),
  });
  return table as TableResult<R, V, Opt>;
}

type DocStringResult<V, Opt extends boolean> =
  | (V extends NoValue ? DocString : ConvertedDocString<V>)
  | (Opt extends true ? undefined : never);

/** The step's doc string, read through `spec`: its content type, and `value` for a schema or a registered type. */
export async function readDocString<V, Opt extends boolean>(
  world: StepDataWorld,
  spec: DocStringSpec<V, Opt>
): Promise<DocStringResult<V, Opt>> {
  const input =
    world.docString === undefined ? undefined : { content: world.docString, contentType: docStringMediaType() };
  const docString = await resolveDocString(spec, input, { world });
  return docString as DocStringResult<V, Opt>;
}
