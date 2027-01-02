import { resolveDeclaredStepData, type DeclaredStepData } from "@autometa/executor";
import { STEP_DATA_ERROR_CODES, StepDataError, checkTableHeader, getDocStringSpec, getTableSpec, isDocStringSpec, isTableSpec, type SimpleStep } from "@autometa/gherkin";
import type { NormalizedStepOptions, StepExpression } from "@autometa/scopes";

import { invalid } from "./errors";
import type { NodeMeta } from "./registry";
import { stepCall } from "./step-expression";
import type { ParameterType, StepOptions } from "./types";

/**
 * A step's table and doc string, as its options declare them (data-tables DT4, DT12, DT13). A step that declares none has
 * none: a feature that gives it a table fails with `AM2302`, a doc string with `AM2309`, and a declaration that is not
 * `.optional()` fails with `AM2301` or `AM2309` when the feature gives nothing. The first two are checked here, by
 * {@link undeclaredStepData}, which looks at the declaration and at what the feature step has and touches no run-time
 * state: slice 3b's plan-time check calls it with the pickle's step. At run time the executor calls it when the step
 * starts, before the handler and before anything is converted.
 */

/** What a feature step has under it. */
export interface StepDataPresence {
  readonly hasTable: boolean;
  readonly hasDocString: boolean;
  /**
   * The table's header as the feature writes it: its first row, and its first column for a step that transposes. Given
   * where the plan knows it (a header with an outline's `<placeholder>` is not given), so the columns can be checked
   * without reading a cell.
   */
  readonly tableHeader?: { readonly row?: readonly string[]; readonly column?: readonly string[] };
}

/** The step a problem is about, as a message names it: the step definition's text. */
export interface StepDataSubject {
  readonly keyword: string;
  readonly expression: StepExpression;
}

/**
 * The problems a feature step has with a step that declares no table or doc string it gives: none, one (a table or a
 * doc string) or two. Each is a `StepDataError`: `AM2302` for a table, `AM2309` for a doc string.
 */
export function undeclaredStepData(subject: StepDataSubject, options: StepOptions, presence: StepDataPresence): readonly StepDataError[] {
  const problems: StepDataError[] = [];
  const named = stepCall(subject.keyword, subject.expression);
  if (presence.hasTable && options.table === undefined) {
    problems.push(
      new StepDataError(
        STEP_DATA_ERROR_CODES.tableNotDeclared,
        `${named} has a table in the feature, but its definition declares none. ` +
          "Declare it in the step's options, { table: tableOf() }, or remove the table from the feature."
      )
    );
  }
  if (presence.hasDocString && options.docString === undefined) {
    problems.push(
      new StepDataError(
        STEP_DATA_ERROR_CODES.docStringNotDeclared,
        `${named} has a doc string in the feature, but its definition declares none. ` +
          "Declare it in the step's options, { docString: docStringOf() }, or remove the doc string from the feature."
      )
    );
  }
  return problems;
}

/**
 * The problems a feature step has with the table and doc string a step declares, found without running it: what
 * {@link undeclaredStepData} finds, and a declaration that is not `.optional()` while the feature gives nothing (`AM2301` for
 * a table, `AM2309` for a doc string, with the message the step's start gives). This is what the plan reads for a bound step,
 * so `autometa verify` reports before a run what the run would fail with. When the table's header is known, it is also
 * matched to the declared columns: a column the step does not declare (`AM2304`), one it declares and the table lacks
 * (`AM2303`) and two headers for one column (`AM2312`). The converters are not run and no cell is read: a cell that does
 * not fit its column's type is found when the step starts.
 */
export function stepDataProblems(subject: StepDataSubject, options: StepOptions, presence: StepDataPresence): readonly StepDataError[] {
  const problems: StepDataError[] = [...undeclaredStepData(subject, options, presence)];
  if (presence.hasTable && presence.tableHeader !== undefined && options.table !== undefined && isTableSpec(options.table)) {
    const transpose = options.transpose === true;
    // The header the step reads; absent when it holds an outline's placeholder, which only the run can fill in.
    const header = transpose ? presence.tableHeader.column : presence.tableHeader.row;
    if (header !== undefined) {
      problems.push(...checkTableHeader(options.table, header, { transpose }));
    }
  }
  if (!presence.hasTable && options.table !== undefined && isTableSpec(options.table)) {
    const { name, optional } = getTableSpec(options.table);
    if (!optional) {
      problems.push(
        new StepDataError(
          STEP_DATA_ERROR_CODES.tableMissing,
          `The step declares a table${name === undefined ? "" : ` (${name})`}, but this step has none. ` +
            `Put the table under the step in the feature file, or make it optional: ${name ?? "tableOf(...)"}.optional()`
        )
      );
    }
  }
  if (!presence.hasDocString && options.docString !== undefined && isDocStringSpec(options.docString)) {
    const { name, optional } = getDocStringSpec(options.docString);
    if (!optional) {
      problems.push(
        new StepDataError(
          STEP_DATA_ERROR_CODES.docStringMissing,
          `The step declares a doc string, but this step has none. ` +
            `Put the doc string under the step in the feature file, or make it optional: ${name ?? "docStringOf(...)"}.optional()`
        )
      );
    }
  }
  return problems;
}

/** One error for what {@link undeclaredStepData} found: the only one as it is, two as one message with a line each. */
export function undeclaredStepDataError(problems: readonly StepDataError[]): StepDataError | undefined {
  const [first, second] = problems;
  if (first === undefined || second === undefined) {
    return first;
  }
  return new StepDataError(first.code, `${first.message.slice(first.code.length + 2)}\n  - ${second.message}`);
}

/**
 * What a step's options may carry, checked when the step is registered: `table` and `docString` come from the builders
 * (`tableOf`, `docStringOf`, `defineTableType`, `defineDocStringType`), `transpose` is a boolean and needs a `table`, and a
 * registered type is registered on the node or an ancestor (D-41 5; the compiler says the same, with the message at the
 * option). `chain` is the node's chain, nearest last; a step pack's step has none and is not checked for registration.
 */
export function checkStepData(where: string, options: Readonly<Record<string, unknown>>, chain: readonly NodeMeta[] | undefined): void {
  const { table, docString, transpose } = options;
  if (table !== undefined) {
    if (!isTableSpec(table)) {
      throw invalid(`${where}: table must come from tableOf(...), tableOf.schema(...) or defineTableType(...).`);
    }
    requireRegistered(where, "table", getTableSpec(table).name, chain?.flatMap((node) => node.own.tableTypes.map((type) => type.name)));
  }
  if (docString !== undefined) {
    if (!isDocStringSpec(docString)) {
      throw invalid(`${where}: docString must come from docStringOf(...), docStringOf.json(...) or defineDocStringType(...).`);
    }
    requireRegistered(where, "docString", getDocStringSpec(docString).name, chain?.flatMap((node) => node.own.docStringTypes.map((type) => type.name)));
  }
  if (transpose !== undefined) {
    if (typeof transpose !== "boolean") {
      throw invalid(`${where}: transpose must be true or false, not ${typeof transpose}.`);
    }
    if (table === undefined) {
      throw invalid(`${where}: transpose reads a table that the step declares, and this step declares none. Add { table: tableOf(...) } to its options.`);
    }
  }
}

function requireRegistered(where: string, option: "table" | "docString", name: string | undefined, registered: readonly string[] | undefined): void {
  if (name === undefined || registered === undefined || registered.includes(name)) {
    return;
  }
  const kind = option === "table" ? "table" : "doc-string";
  const slot = option === "table" ? "tableTypes" : "docStringTypes";
  throw invalid(
    `${where}: the ${kind} type "${name}" is not registered on this node or an ancestor. ` +
      `List it where the node is declared, ${slot}: [${name}], so the steps of the node and below it can use it.`
  );
}

/** What the step's declarations made of its table and doc string: `table` and `docString` are there when the step declares them. */
export type ReadStepData = DeclaredStepData;

/**
 * Reads a step's table and doc string through what its options declare: the executor's conversion (`resolveDeclaredStepData`),
 * with the cell types of the feature's runner. Each declaration is checked on its own, whichever order the feature wrote
 * them in. A table or doc string that does not fit throws a `StepDataError` (`AM2301`, `AM2303` to `AM2312`, `AM3301`,
 * `AM3302`), naming the cell. `signal` aborts when the step ends, and no converter runs after that.
 */
export async function readStepData(
  options: StepOptions,
  given: { readonly table: readonly (readonly string[])[] | undefined; readonly docString: { readonly content: string; readonly mediaType?: string } | undefined },
  registry: Parameters<typeof resolveDeclaredStepData>[2],
  world: unknown,
  signal: AbortSignal
): Promise<ReadStepData> {
  if (options.table === undefined && options.docString === undefined) {
    return {};
  }
  const step = {
    keyword: "",
    text: "",
    ...(given.table !== undefined ? { dataTable: given.table.map((row) => [...row]) } : {}),
    ...(given.docString !== undefined ? { docString: { ...given.docString } } : {}),
  } as unknown as SimpleStep;
  const declared = { tags: [], mode: "default", ...(options.table !== undefined ? { table: options.table } : {}), ...(options.transpose !== undefined ? { transpose: options.transpose } : {}), ...(options.docString !== undefined ? { docString: options.docString } : {}) } as unknown as NormalizedStepOptions;
  return resolveDeclaredStepData(declared, step, registry, world, signal);
}

/**
 * The functions a step's declarations run with the world as `this` (DT13): a registered table type's `entry`, `row` or
 * `table` converter, the `resolve` of each parameter type its columns name, and a registered doc-string type's
 * `transformer`. The executor reads the fixtures they name before
 * it reads the data, as it does for the handler, so a converter's first read of an asynchronous fixture finds it ready.
 * Only the converters of data the feature step has: an optional declaration with nothing to read runs no converter, so it
 * makes no fixture.
 */
export function converterFunctions(
  options: StepOptions,
  presence: StepDataPresence,
  parameterTypes: readonly ParameterType[] = []
): readonly ((...args: never[]) => unknown)[] {
  const found: ((...args: never[]) => unknown)[] = [];
  if (presence.hasTable && options.table !== undefined && isTableSpec(options.table)) {
    const { entry, rowFn, tableFn, columns, extraColumns } = getTableSpec(options.table);
    found.push(...[entry, rowFn, tableFn].filter((fn): fn is (...args: never[]) => unknown => fn !== undefined));
    const columnTypes = [...columns.map((column) => column.type), ...(typeof extraColumns === "object" ? [extraColumns.type] : [])];
    // A column names its type by name or gives the type itself; a schema has no name to match.
    const names = new Set(columnTypes.map((type) => (typeof type === "string" ? type : (type as { readonly name?: unknown }).name)));
    for (const { name, resolve } of parameterTypes) {
      if (resolve !== undefined && names.has(name)) {
        found.push(resolve as (...args: never[]) => unknown);
      }
    }
  }
  if (presence.hasDocString && options.docString !== undefined && isDocStringSpec(options.docString)) {
    const { transformer } = getDocStringSpec(options.docString);
    if (transformer !== undefined) {
      found.push(transformer);
    }
  }
  return found;
}
