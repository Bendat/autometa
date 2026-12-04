import { CucumberExpression, type ParameterTypeRegistry } from "@cucumber/cucumber-expressions";
import {
  isDocStringSpec,
  isTableSpec,
  resolveDocString,
  resolveTable,
  throwIfCancelled,
  type CancellationSignal,
  type CellTypeResolver,
  type ConvertedDocString,
  type DocString,
  type ParameterTypeLike,
  type ResolvedTable,
  type SimpleStep,
} from "@autometa/gherkin";
import type { NormalizedStepOptions } from "@autometa/scopes";

/**
 * What a step that declares `table` and `docString` options receives on the world: the typed
 * table and the typed doc string. A member is present only when the step declares it; an
 * optional declaration whose feature step has no table (or doc string) gives `undefined`.
 */
export interface DeclaredStepData {
  readonly table?: ResolvedTable | undefined;
  readonly docString?: DocString | ConvertedDocString<unknown> | undefined;
}

const WORD = /^\S+$/;

const expressions = new WeakMap<ParameterTypeRegistry, Map<string, CucumberExpression>>();

/**
 * Reads a table cell as a parameter type, by the same name as in step text: `"int"` in a column
 * means what `{int}` means in an expression. The whole cell must match. `string`, `word` and the
 * anonymous type take the cell's text as it is, with no quotes (`word` still has no whitespace).
 * A transformer runs with the world as `this`, and may be asynchronous.
 */
export function createCellTypeResolver(
  registry: ParameterTypeRegistry,
  world: unknown
): CellTypeResolver {
  return (type: string | ParameterTypeLike) => {
    const name = typeof type === "string" ? type : type.name;
    const label = `{${name}}`;
    if (name === "string" || name === "") {
      return { label, parse: (cell) => ({ matched: true, value: cell }) };
    }
    if (name === "word") {
      return {
        label,
        parse: (cell) => (WORD.test(cell) ? { matched: true, value: cell } : { matched: false }),
      };
    }
    if (registry.lookupByTypeName(name) === undefined) {
      return undefined;
    }
    // The expression is built once per type; the world is passed in on every parse.
    const shared = expressions.get(registry) ?? new Map<string, CucumberExpression>();
    expressions.set(registry, shared);
    const compiled = shared.get(name) ?? new CucumberExpression(label, registry);
    shared.set(name, compiled);
    return {
      label,
      async parse(cell) {
        const match = compiled.match(cell);
        if (match === null) {
          return { matched: false };
        }
        const [first] = match;
        return { matched: true, value: await first?.getValue(world) };
      },
    };
  };
}

/** True when the step's options declare a table or a doc string. */
export function declaresStepData(options: NormalizedStepOptions): boolean {
  return options.table !== undefined || options.docString !== undefined;
}

/**
 * Reads the feature step's table and doc string through the step's declarations. Each is checked
 * on its own, and the order they are written in the feature does not matter. Throws
 * {@link StepDataError} when one does not fit. When `signal` aborts (the step has ended), no
 * further converter runs and it throws a `StepDataCancelledError`.
 */
export async function resolveDeclaredStepData(
  options: NormalizedStepOptions,
  gherkinStep: SimpleStep | undefined,
  registry: ParameterTypeRegistry,
  world: unknown,
  signal?: CancellationSignal
): Promise<DeclaredStepData> {
  const data: { table?: ResolvedTable | undefined; docString?: DeclaredStepData["docString"] } = {};

  if (options.table !== undefined) {
    if (!isTableSpec(options.table)) {
      throw new TypeError(
        "A step's table option must come from tableOf(...), tableOf.schema(...) or defineTableType(...)."
      );
    }
    data.table = await resolveTable(options.table, gherkinStep?.dataTable, {
      world,
      cellTypes: createCellTypeResolver(registry, world),
      ...(options.transpose === true ? { transpose: true } : {}),
      ...(signal === undefined ? {} : { signal }),
    });
  }

  if (options.docString !== undefined) {
    if (!isDocStringSpec(options.docString)) {
      throw new TypeError(
        "A step's docString option must come from docStringOf(...), docStringOf.json(...) or defineDocStringType(...)."
      );
    }
    throwIfCancelled(signal);
    const docString = gherkinStep?.docString;
    data.docString = await resolveDocString(
      options.docString,
      docString === undefined
        ? undefined
        : { content: docString.content, contentType: docString.mediaType },
      { world, ...(signal === undefined ? {} : { signal }) }
    );
  }

  return data;
}

const MEMBERS = ["table", "docString"] as const;

const restorers = new WeakMap<object, (() => void)[]>();

function isObjectLike(value: unknown): value is object {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

/**
 * Puts the declared table and doc string on the world as `table` and `docString` for the step.
 * A property the world already has under that name is shadowed until
 * {@link detachDeclaredStepData} puts it back.
 */
export function attachDeclaredStepData(world: unknown, data: DeclaredStepData): void {
  if (!isObjectLike(world)) {
    return;
  }
  detachDeclaredStepData(world);
  const undo: (() => void)[] = [];
  restorers.set(world, undo);
  for (const member of MEMBERS) {
    if (!(member in data)) {
      continue;
    }
    const previous = Object.getOwnPropertyDescriptor(world, member);
    if (previous !== undefined && previous.configurable === false) {
      throw new TypeError(
        `The world has a non-configurable '${member}' property, so the step's declared ${member} cannot be placed on it.`
      );
    }
    Object.defineProperty(world, member, {
      value: data[member],
      enumerable: false,
      configurable: true,
      writable: true,
    });
    undo.push(() => {
      if (previous === undefined) {
        Reflect.deleteProperty(world, member);
      } else {
        Object.defineProperty(world, member, previous);
      }
    });
  }
}

/** Removes what {@link attachDeclaredStepData} put on the world, and restores what it shadowed. */
export function detachDeclaredStepData(world: unknown): void {
  if (!isObjectLike(world)) {
    return;
  }
  const undo = restorers.get(world);
  if (undo === undefined) {
    return;
  }
  restorers.delete(world);
  for (const restore of undo.reverse()) {
    restore();
  }
}
