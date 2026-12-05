import { isObject, setOwn, type JsonObject, type JsonValue } from "../json";

/** What an OpenAPI object is, which decides where its `$ref`s and sub-schemas are. */
export type Context =
  | "document"
  | "components"
  | "paths"
  | "pathItem"
  | "operation"
  | "parameter"
  | "requestBody"
  | "response"
  | "header"
  | "mediaType"
  | "schema"
  | "example"
  | "link"
  | "callback"
  | "securityScheme"
  | "data";

/** The `components` section a `$ref` in a context is hoisted into, or `undefined` if it is inlined. */
export const SECTION_OF: Partial<Record<Context, string>> = {
  schema: "schemas",
  parameter: "parameters",
  requestBody: "requestBodies",
  response: "responses",
  header: "headers",
  example: "examples",
  link: "links",
  callback: "callbacks",
  securityScheme: "securitySchemes",
};

const COMPONENT_CONTEXT: Readonly<Record<string, Context>> = {
  schemas: "schema",
  responses: "response",
  parameters: "parameter",
  examples: "example",
  requestBodies: "requestBody",
  headers: "header",
  securitySchemes: "securityScheme",
  links: "link",
  callbacks: "callback",
  pathItems: "pathItem",
};

export const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace", "query"] as const;
export type Method = (typeof METHODS)[number];

/** Keys of a Schema Object whose value is a schema. */
export const SCHEMA_VALUE_KEYS = new Set([
  "additionalProperties",
  "items",
  "not",
  "if",
  "then",
  "else",
  "contains",
  "propertyNames",
  "unevaluatedItems",
  "unevaluatedProperties",
  "contentSchema",
]);
/** Keys of a Schema Object whose value is a list of schemas. */
export const SCHEMA_LIST_KEYS = new Set(["allOf", "anyOf", "oneOf", "prefixItems"]);
/** Keys of a Schema Object whose value maps names to schemas. */
export const SCHEMA_MAP_KEYS = new Set(["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"]);

/** How a `$ref` found while walking is rewritten. */
export type RefRewrite =
  | { readonly ref: string }
  /** The referenced value replaces the object (path items are inlined). */
  | { readonly inline: JsonValue };

export interface WalkHooks {
  /** Called for every `$ref` in a position that can hold one. Return `undefined` to keep it. */
  readonly ref?: (ref: string, context: Context, path: readonly string[], siblings: boolean) => RefRewrite | undefined;
  /** Called for every Schema Object after its children are done. */
  readonly schema?: (schema: JsonObject, path: readonly string[]) => JsonObject;
}

/**
 * Rebuilds `value` for a position of type `context`, applying the hooks. Positions that hold
 * data (examples, enum values, extensions) are copied as they are, so a `$ref` key inside an
 * example is never treated as a reference.
 */
export const rewrite = (
  value: JsonValue,
  context: Context,
  path: readonly string[],
  hooks: WalkHooks
): JsonValue => {
  if (context === "data" || !isObject(value)) {
    return value;
  }

  if (typeof value.$ref === "string" && hooks.ref) {
    const result = hooks.ref(value.$ref, context, path, Object.keys(value).length > 1);
    if (result !== undefined) {
      const { $ref: _ignored, ...siblings } = value;
      if ("inline" in result) {
        // The inlined value was walked by the hook; only the siblings are left to do.
        const inlined = result.inline;
        const walked = rewriteKeys(siblings, context, path, hooks);
        return isObject(inlined) ? { ...inlined, ...walked } : inlined;
      }
      return rewriteKeys({ ...value, $ref: result.ref }, context, path, hooks);
    }
  }
  return rewriteKeys(value, context, path, hooks);
};

const rewriteKeys = (
  source: JsonObject,
  context: Context,
  path: readonly string[],
  hooks: WalkHooks
): JsonObject => {
  const out: JsonObject = {};
  for (const [key, child] of Object.entries(source)) {
    setOwn(out, key, key === "$ref" ? child : rewriteChild(key, child, context, [...path, key], hooks));
  }
  return context === "schema" && hooks.schema ? hooks.schema(out, path) : out;
};

const mapOf = (
  value: JsonValue,
  context: Context,
  path: readonly string[],
  hooks: WalkHooks
): JsonValue => {
  if (!isObject(value)) {
    return value;
  }
  const out: JsonObject = {};
  for (const [name, child] of Object.entries(value)) {
    setOwn(out, name, rewrite(child, context, [...path, name], hooks));
  }
  return out;
};

/** Whether a `discriminator.mapping` value is a reference rather than a bare schema name. */
const isMappingReference = (value: string): boolean =>
  value.includes("/") || value.includes("#") || /\.(json|ya?ml)$/i.test(value);

/** Mapping values that are references are rewritten like the `$ref`s of the `oneOf` they sit beside. */
const discriminatorOf = (value: JsonValue, path: readonly string[], hooks: WalkHooks): JsonValue => {
  if (!isObject(value) || !isObject(value.mapping)) return value;
  const mapping: JsonObject = {};
  for (const [name, target] of Object.entries(value.mapping)) {
    if (typeof target !== "string" || !isMappingReference(target)) {
      setOwn(mapping, name, target);
      continue;
    }
    const rewritten = rewrite({ $ref: target }, "schema", [...path, "mapping", name], hooks);
    setOwn(mapping, name, isObject(rewritten) && typeof rewritten.$ref === "string" ? rewritten.$ref : target);
  }
  return { ...value, mapping };
};

const listOf = (
  value: JsonValue,
  context: Context,
  path: readonly string[],
  hooks: WalkHooks
): JsonValue =>
  Array.isArray(value) ? value.map((child, index) => rewrite(child, context, [...path, String(index)], hooks)) : value;

const rewriteChild = (
  key: string,
  child: JsonValue,
  context: Context,
  path: readonly string[],
  hooks: WalkHooks
): JsonValue => {
  switch (context) {
    case "document":
      if (key === "paths") return rewrite(child, "paths", path, hooks);
      if (key === "components") return rewrite(child, "components", path, hooks);
      if (key === "webhooks") return mapOf(child, "pathItem", path, hooks);
      return child;
    case "components": {
      const inner = COMPONENT_CONTEXT[key];
      return inner ? mapOf(child, inner, path, hooks) : child;
    }
    case "paths":
      // `x-*` entries hold data, not path items: a `$ref` inside one is never followed.
      return key.startsWith("x-") ? child : rewrite(child, "pathItem", path, hooks);
    case "pathItem":
      if (key === "parameters") return listOf(child, "parameter", path, hooks);
      if ((METHODS as readonly string[]).includes(key)) return rewrite(child, "operation", path, hooks);
      return child;
    case "operation":
      if (key === "parameters") return listOf(child, "parameter", path, hooks);
      if (key === "requestBody") return rewrite(child, "requestBody", path, hooks);
      if (key === "responses") return mapOf(child, "response", path, hooks);
      if (key === "callbacks") return mapOf(child, "callback", path, hooks);
      return child;
    case "callback":
      return key.startsWith("x-") ? child : rewrite(child, "pathItem", path, hooks);
    case "parameter":
    case "header":
      if (key === "schema") return rewrite(child, "schema", path, hooks);
      if (key === "content") return mapOf(child, "mediaType", path, hooks);
      if (key === "examples") return mapOf(child, "example", path, hooks);
      return child;
    case "requestBody":
      return key === "content" ? mapOf(child, "mediaType", path, hooks) : child;
    case "response":
      if (key === "headers") return mapOf(child, "header", path, hooks);
      if (key === "content") return mapOf(child, "mediaType", path, hooks);
      if (key === "links") return mapOf(child, "link", path, hooks);
      return child;
    case "mediaType":
      if (key === "schema") return rewrite(child, "schema", path, hooks);
      if (key === "examples") return mapOf(child, "example", path, hooks);
      if (key === "encoding" && isObject(child)) {
        const out: JsonObject = {};
        for (const [name, encoding] of Object.entries(child)) {
          setOwn(
            out,
            name,
            isObject(encoding) && encoding.headers !== undefined
              ? { ...encoding, headers: mapOf(encoding.headers, "header", [...path, name, "headers"], hooks) }
              : encoding
          );
        }
        return out;
      }
      return child;
    case "schema":
      if (key === "discriminator") return discriminatorOf(child, path, hooks);
      if (SCHEMA_VALUE_KEYS.has(key)) return rewrite(child, "schema", path, hooks);
      if (SCHEMA_LIST_KEYS.has(key)) return listOf(child, "schema", path, hooks);
      if (SCHEMA_MAP_KEYS.has(key)) return mapOf(child, "schema", path, hooks);
      return child;
    default:
      return child;
  }
};
