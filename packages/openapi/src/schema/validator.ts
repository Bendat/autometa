import type { ErrorObject, ValidateFunction } from "ajv";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

import { AM4413, SpecError } from "../errors";
import { isObject, type OpenApiDocument } from "../json";
import { parsePointer } from "../pointer";

import { standaloneSchema } from "./json-schema";
import type {
  JsonSchemaOptions,
  PathSegment,
  StandardIssue,
  StandardJSONSchemaV1,
  StandardResult,
  StandardSchemaV1,
} from "./standard";

/** A schema from the spec that checks a value, and is also a Standard Schema and a Standard JSON Schema. */
export interface OpenApiSchema<T = unknown> {
  /** Where the schema is in the spec, for example `#/components/schemas/Order`. */
  readonly pointer: string;
  readonly "~standard": Omit<StandardSchemaV1<unknown, T>["~standard"], "validate"> &
    StandardJSONSchemaV1<unknown, T>["~standard"] & {
      /** Checks a value now: unlike the general Standard Schema, the result is never a promise. */
      readonly validate: (value: unknown) => StandardResult<T>;
    };
}

/** The part of a spec handle a schema needs: the document its `$ref`s point into. */
export interface SchemaSource {
  readonly document: OpenApiDocument;
}

interface AjvLike {
  addSchema(schema: object, key: string): void;
  compile(schema: object): ValidateFunction;
}
type AjvConstructor = new (options: object) => AjvLike;

const unwrap = <T>(module: unknown): T => {
  const candidate = module as { default?: unknown };
  return (candidate.default ?? module) as T;
};

const DOCUMENT_ID = "urn:autometa:openapi:document";

interface Compiled {
  readonly ajv: AjvLike;
  readonly byPointer: Map<string, ValidateFunction>;
}

const compiled = new WeakMap<object, Compiled>();

const compilerFor = (document: OpenApiDocument): Compiled => {
  const cached = compiled.get(document);
  if (cached) return cached;
  const Ajv = unwrap<AjvConstructor>(Ajv2020);
  // `strict: false`: the document holds OpenAPI keywords (`discriminator`, `xml`, `example`) that
  // are not JSON Schema, and a whole document is added so `$ref`s resolve inside it.
  const ajv = new Ajv({ strict: false, allErrors: true, verbose: true, validateSchema: false, allowUnionTypes: true });
  unwrap<(instance: AjvLike) => void>(addFormats)(ajv);
  ajv.addSchema(document, DOCUMENT_ID);
  const entry: Compiled = { ajv, byPointer: new Map() };
  compiled.set(document, entry);
  return entry;
};

const validatorFor = (document: OpenApiDocument, pointer: string): ValidateFunction => {
  const entry = compilerFor(document);
  const cached = entry.byPointer.get(pointer);
  if (cached) return cached;
  const validate = entry.ajv.compile({ $ref: `${DOCUMENT_ID}${pointer.startsWith("#") ? pointer : `#${pointer}`}` });
  entry.byPointer.set(pointer, validate);
  return validate;
};

const describeValue = (value: unknown): string => {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value === "number" && Number.isInteger(value) ? "integer" : typeof value;
};

/** `/lines/0/quantity` as `["lines", 0, "quantity"]`: a segment into an array is an index. */
const pathOf = (instancePath: string, value: unknown, extra?: string): PathSegment[] => {
  const path: PathSegment[] = [];
  let current: unknown = value;
  for (const segment of instancePath === "" ? [] : parsePointer(instancePath)) {
    if (Array.isArray(current)) {
      path.push(Number(segment));
      current = current[Number(segment)];
    } else {
      path.push(segment);
      current = isObject(current) ? current[segment] : undefined;
    }
  }
  if (extra !== undefined) path.push(extra);
  return path;
};

const issueOf = (error: ErrorObject, value: unknown): StandardIssue & { readonly keyword: string; readonly schemaPath: string } => {
  const params = error.params as Record<string, unknown>;
  let message: string;
  let extra: string | undefined;
  switch (error.keyword) {
    case "type":
      message = `expected ${Array.isArray(params.type) ? (params.type as string[]).join(" or ") : String(params.type)}, got ${describeValue(
        error.data
      )}`;
      break;
    case "required":
      extra = String(params.missingProperty);
      message = `missing required property "${extra}"`;
      break;
    case "additionalProperties":
      extra = String(params.additionalProperty);
      message = `unexpected property "${extra}"`;
      break;
    case "enum":
      message = `must be one of: ${(params.allowedValues as unknown[]).map((item) => JSON.stringify(item)).join(", ")}`;
      break;
    case "const":
      message = `must be ${JSON.stringify(params.allowedValue)}`;
      break;
    case "format":
      message = `must be a valid ${String(params.format)}`;
      break;
    case "oneOf":
    case "anyOf":
      message = `does not match ${error.keyword === "oneOf" ? "exactly one" : "any"} of the allowed shapes`;
      break;
    default:
      message = error.message ?? `fails "${error.keyword}"`;
  }
  return { message, path: pathOf(error.instancePath, value, extra), keyword: error.keyword, schemaPath: error.schemaPath };
};

const within = (error: ErrorObject, path: string): boolean =>
  error.instancePath === path || error.instancePath.startsWith(`${path}/`);

/**
 * Errors from inside one alternative of a `oneOf` or `anyOf` say little about what to change; the
 * combinator's own error says it. Ajv lists the alternatives' errors just before the combinator's,
 * so the run of errors under the same place, right before it, belongs to its alternatives.
 */
const withoutBranchErrors = (errors: readonly ErrorObject[]): ErrorObject[] => {
  const dropped = new Set<number>();
  const isCombinator = (error: ErrorObject): boolean => error.keyword === "oneOf" || error.keyword === "anyOf";
  errors.forEach((error, index) => {
    if (!isCombinator(error) || dropped.has(index)) return;
    for (let before = index - 1; before >= 0; before -= 1) {
      const candidate = errors[before] as ErrorObject;
      if (!within(candidate, error.instancePath)) break;
      // An earlier combinator's summary that is not one of this one's own alternatives is a
      // separate constraint (two `anyOf`s in an `allOf`): it, and what is before it, stay.
      if (isCombinator(candidate) && !dropped.has(before) && !candidate.schemaPath.startsWith(`${error.schemaPath}/`)) break;
      dropped.add(before);
    }
  });
  return errors.filter((_, index) => !dropped.has(index));
};

const unsupportedTarget = (target: string): SpecError =>
  new SpecError([
    {
      code: AM4413,
      severity: "error",
      message: `JSON Schema target "${target}" is not supported. The schemas come from an OpenAPI 3.1 spec, so only "draft-2020-12" is available.`,
    },
  ]);

/**
 * A schema from the spec. It checks a value with the spec's own JSON Schema (draft 2020-12, so
 * what the spec says is what is checked), reports problems as Standard Schema issues, and gives
 * the same schema back as a standalone JSON Schema.
 */
export const schemaFor = <T = unknown>(source: SchemaSource, pointer: string): OpenApiSchema<T> => {
  const jsonSchema = (options: JsonSchemaOptions): Record<string, unknown> => {
    if (options.target !== "draft-2020-12") throw unsupportedTarget(options.target);
    return standaloneSchema(source.document, pointer);
  };
  return {
    pointer,
    "~standard": {
      version: 1,
      vendor: "autometa",
      validate: (value: unknown): StandardResult<T> => {
        const validate = validatorFor(source.document, pointer);
        if (validate(value)) return { value: value as T };
        return { issues: withoutBranchErrors(validate.errors ?? []).map((error) => issueOf(error, value)) };
      },
      jsonSchema: { input: jsonSchema, output: jsonSchema },
    },
  };
};
