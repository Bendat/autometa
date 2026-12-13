import {
  describeError,
  StepDataDefinitionError,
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
  type InferSchemaOutput,
  type StandardSchemaV1,
} from "./standard-schema";
import type { NoValue } from "./table-spec";
import { refuseUnknownKeys } from "./suggest";

/**
 * A step's doc string as the step receives it: its text, and the content type written after the
 * opening quotes (`"""json`; Gherkin calls it the media type).
 */
export interface DocString {
  readonly content: string;
  readonly contentType: string | undefined;
}

/** A doc string with the value its spec converted it to. */
export type ConvertedDocString<V> = DocString & { readonly value: V };

/**
 * What a step's `docString` option declares. `V` is the type of `docString.value` (none for
 * `docStringOf()`), and `Opt` whether the step may run without a doc string.
 */
export interface DocStringSpec<V = NoValue, Opt extends boolean = false> {
  /** Type-level only: carries `V` and `Opt`. Not present at run time. */
  readonly "~types": { readonly value: V; readonly optional: Opt };
  /** The step also runs when the feature gives it no doc string; `docString` is then `undefined`. */
  optional(): DocStringSpec<V, true>;
}

/** The loosest doc-string spec, for options that accept any. */
export type AnyDocStringSpec = DocStringSpec<unknown, boolean>;

/** A registered doc-string type: pass it as a step's `docString` option. */
export interface DocStringType<N extends string = string, V = unknown, Opt extends boolean = false>
  extends DocStringSpec<V, Opt> {
  readonly kind: "docStringType";
  readonly name: N;
  readonly contentType: string | undefined;
  /** The same type, for a step that may run without a doc string: it keeps its name, so it is still checked as registered. */
  optional(): DocStringType<N, V, true>;
}

export interface DocStringOf {
  /**
   * The doc string as text. With `contentType`, a feature whose doc string names a different
   * content type fails; a doc string with no content type is accepted.
   */
  (options?: { readonly contentType?: string }): DocStringSpec;
  /** JSON: `docString.value` is the parsed value, as `unknown`. */
  json(): DocStringSpec<unknown>;
  /** JSON checked by a Standard Schema: `docString.value` is the schema's output. */
  json<S extends StandardSchemaV1>(schema: S): DocStringSpec<InferSchemaOutput<S>>;
}

export interface DefineDocStringType {
  <N extends string, T>(definition: {
    readonly name: N;
    readonly contentType?: string;
    readonly transformer: (this: unknown, content: string) => T | Promise<T>;
  }): DocStringType<N, Awaited<T>>;
  <N extends string, S extends StandardSchemaV1>(definition: {
    readonly name: N;
    readonly contentType: "json";
    readonly schema: S;
  }): DocStringType<N, InferSchemaOutput<S>>;
}

// ---------------------------------------------------------------------------------------------
// Run time

export type DocStringSpecKind = "text" | "json" | "transform";

/** What a doc-string spec holds, for the code that reads a doc string. See {@link getDocStringSpec}. */
export interface DocStringSpecInternals {
  readonly kind: DocStringSpecKind;
  /** The registered type's name. */
  readonly name: string | undefined;
  readonly contentType: string | undefined;
  readonly schema: StandardSchemaV1 | undefined;
  readonly transformer: ((this: unknown, content: string) => unknown) | undefined;
  readonly optional: boolean;
}

const DOC_STRING_SPEC = Symbol.for("@autometa/gherkin/doc-string-spec");

type SpecCarrier = { readonly [DOC_STRING_SPEC]: DocStringSpecInternals };

function createSpec(internals: DocStringSpecInternals): AnyDocStringSpec {
  const spec = {
    [DOC_STRING_SPEC]: internals,
    optional() {
      return createSpec({ ...internals, optional: true });
    },
    ...(internals.name !== undefined
      ? { kind: "docStringType", name: internals.name, contentType: internals.contentType }
      : {}),
  };
  return Object.freeze(spec) as unknown as AnyDocStringSpec;
}

/** True for a value `docStringOf` or `defineDocStringType` returned. */
export function isDocStringSpec(value: unknown): value is AnyDocStringSpec {
  return typeof value === "object" && value !== null && DOC_STRING_SPEC in value;
}

/** The internals of a doc-string spec; throws a `StepDataDefinitionError` (AM2313) for anything else. */
export function getDocStringSpec(spec: unknown): DocStringSpecInternals {
  if (!isDocStringSpec(spec)) {
    throw new StepDataDefinitionError(
      "A step's docString option must come from docStringOf(...), docStringOf.json(...) or defineDocStringType(...)."
    );
  }
  return (spec as unknown as SpecCarrier)[DOC_STRING_SPEC];
}

function baseInternals(): DocStringSpecInternals {
  return {
    kind: "text",
    name: undefined,
    contentType: undefined,
    schema: undefined,
    transformer: undefined,
    optional: false,
  };
}

/**
 * Declares a step's doc string and types it:
 *
 * ```ts
 * When("I submit this order", (world) => {
 *   world.docString.content;     // string
 *   world.docString.contentType; // string | undefined
 *   world.docString.value;       // the schema's output
 * }, { docString: docStringOf.json(OrderSchema) });
 * ```
 */
export const docStringOf: DocStringOf = Object.assign(
  (options?: { readonly contentType?: string }) =>
    createSpec({ ...baseInternals(), contentType: options?.contentType }),
  {
    json(schema?: StandardSchemaV1) {
      if (schema !== undefined && !isStandardSchema(schema)) {
        throw new StepDataDefinitionError("docStringOf.json(...) needs a Standard Schema.");
      }
      return createSpec({ ...baseInternals(), kind: "json", contentType: "json", schema });
    },
  }
) as unknown as DocStringOf;

/**
 * Registers a doc-string type, Cucumber-JVM's `@DocStringType`. Declare it once at the top level
 * of a module and pass it as a step's `docString` option:
 *
 * ```ts
 * export const orderJson = defineDocStringType({ name: "orderJson", contentType: "json", schema: OrderSchema });
 * export const receipt = defineDocStringType({ name: "receipt", transformer: (text) => Receipt.parse(text) });
 * ```
 *
 * A `transformer` runs when the step runs, before the handler, with the world as `this`. With a
 * `schema` the doc string must be JSON, and is validated.
 */
export const defineDocStringType: DefineDocStringType = ((definition: {
  readonly name: unknown;
  readonly contentType?: string;
  readonly transformer?: (this: unknown, content: string) => unknown;
  readonly schema?: StandardSchemaV1;
}) => {
  if (typeof definition.name !== "string" || definition.name.trim() === "") {
    throw new StepDataDefinitionError("defineDocStringType needs a non-empty name.");
  }
  const { name } = definition;
  refuseUnknownKeys(`defineDocStringType('${name}')`, "key", definition, [
    "name",
    "contentType",
    "transformer",
    "schema",
  ]);
  if ((definition.transformer === undefined) === (definition.schema === undefined)) {
    throw new StepDataDefinitionError(
      `defineDocStringType('${name}') needs exactly one of transformer or schema.`
    );
  }
  if (definition.schema !== undefined) {
    if (!isStandardSchema(definition.schema)) {
      throw new StepDataDefinitionError(`defineDocStringType('${name}'): schema must be a Standard Schema.`);
    }
    return createSpec({
      ...baseInternals(),
      kind: "json",
      name,
      contentType: "json",
      schema: definition.schema,
    });
  }
  return createSpec({
    ...baseInternals(),
    kind: "transform",
    name,
    contentType: definition.contentType,
    transformer: definition.transformer,
  });
}) as unknown as DefineDocStringType;

// ---------------------------------------------------------------------------------------------
// Resolving a doc string against its spec

function normaliseContentType(contentType: string): string {
  const [primary = ""] = contentType.split(";", 1);
  return primary.trim().toLowerCase();
}

/** `json`, `application/json` and `application/problem+json` all say "json". */
function contentTypeNames(contentType: string): string[] {
  const normalised = normaliseContentType(contentType);
  const names = [normalised];
  const slash = normalised.indexOf("/");
  if (slash !== -1) {
    const subtype = normalised.slice(slash + 1);
    names.push(subtype);
    const plus = subtype.lastIndexOf("+");
    if (plus !== -1) {
      names.push(subtype.slice(plus + 1));
    }
  }
  return names;
}

/** True when the two content types name the same format. */
export function contentTypesMatch(declared: string, actual: string): boolean {
  const wanted = contentTypeNames(declared);
  return contentTypeNames(actual).some((name) => wanted.includes(name));
}

export interface DocStringInput {
  readonly content: string;
  readonly contentType?: string | undefined;
}

export interface ResolveDocStringContext {
  /** The world, which a registered type's transformer receives as `this`. */
  readonly world: unknown;
  /**
   * Aborted when the step ends. Checked before the JSON parse, the schema and the transformer;
   * once it is aborted reading stops with a {@link StepDataCancelledError}.
   */
  readonly signal?: CancellationSignal;
}

/**
 * Reads a step's doc string through its spec: checks the content type, parses JSON, validates a
 * schema or runs a registered transformer. Returns `undefined` when the step has no doc string
 * and the spec is optional; throws {@link StepDataError} (`AM23xx`, `AM33xx`) otherwise.
 */
export async function resolveDocString(
  spec: unknown,
  input: DocStringInput | undefined,
  context: ResolveDocStringContext
): Promise<DocString | ConvertedDocString<unknown> | undefined> {
  const internals = getDocStringSpec(spec);
  const label =
    internals.name === undefined
      ? "The step's doc string"
      : `The step's doc string (${internals.name})`;

  if (input === undefined) {
    if (internals.optional) {
      return undefined;
    }
    throw new StepDataError(
      STEP_DATA_ERROR_CODES.docStringMissing,
      `The step declares a doc string, but this step has none. Put the doc string under the step in the feature file, or make it optional: ${
        internals.name ?? "docStringOf(...)"
      }.optional()`
    );
  }

  const contentType = input.contentType;
  if (
    internals.contentType !== undefined &&
    contentType !== undefined &&
    contentType.trim() !== "" &&
    !contentTypesMatch(internals.contentType, contentType)
  ) {
    throw new StepDataError(
      STEP_DATA_ERROR_CODES.contentTypeMismatch,
      `${label} is "${contentType}", but the step expects "${internals.contentType}".`
    );
  }

  const docString: DocString = {
    content: input.content,
    contentType: contentType === undefined || contentType === "" ? undefined : contentType,
  };

  throwIfCancelled(context.signal);
  switch (internals.kind) {
    case "text":
      return Object.freeze(docString);
    case "json": {
      let parsed: unknown;
      try {
        parsed = JSON.parse(input.content);
      } catch (error) {
        throw new StepDataError(
          STEP_DATA_ERROR_CODES.docStringInvalid,
          `${label} is not valid JSON: ${describeError(error)}`,
          { cause: error }
        );
      }
      if (internals.schema === undefined) {
        return Object.freeze({ ...docString, value: parsed });
      }
      throwIfCancelled(context.signal);
      const outcome = validateSchemaSync(internals.schema, parsed);
      if (outcome.ok === "async") {
        throw new StepDataError(
          STEP_DATA_ERROR_CODES.schemaAsync,
          `${label} has an asynchronous schema; doc-string schemas must validate synchronously.`
        );
      }
      if (!outcome.ok) {
        throw new StepDataError(
          STEP_DATA_ERROR_CODES.docStringInvalid,
          `${label} does not match its schema: ${describeIssues(outcome.issues)}`
        );
      }
      return Object.freeze({ ...docString, value: outcome.value });
    }
    default: {
      const transformer = internals.transformer;
      if (transformer === undefined) {
        return Object.freeze(docString);
      }
      try {
        const value = await transformer.call(context.world, input.content);
        return Object.freeze({ ...docString, value });
      } catch (error) {
        rethrowIfCancelled(error, context.signal);
        throw new StepDataError(
          STEP_DATA_ERROR_CODES.typeTransformerFailed,
          `The doc string type '${internals.name ?? "(unnamed)"}' failed to convert the doc string: ${describeError(error)}`,
          { cause: error }
        );
      }
    }
  }
}
