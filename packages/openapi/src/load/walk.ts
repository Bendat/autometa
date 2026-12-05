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
  | "encoding"
  | "schema"
  | "example"
  | "link"
  | "callback"
  | "securityScheme"
  | "data";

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
export interface RefRewrite {
  readonly ref: string;
}

export interface WalkHooks {
  /** Called for every `$ref` in a position that can hold one. Return `undefined` to keep it. */
  readonly ref?: (ref: string, context: Context, path: readonly string[]) => RefRewrite | undefined;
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
    const result = hooks.ref(value.$ref, context, path);
    if (result !== undefined) return rewriteKeys({ ...value, $ref: result.ref }, context, path, hooks);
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

/** Where a child sits in its parent: one object, a list of them, or a map from author-chosen names to them. */
export interface Slot {
  readonly shape: "one" | "list" | "map";
  readonly context: Context;
}

const one = (context: Context): Slot => ({ shape: "one", context });
const list = (context: Context): Slot => ({ shape: "list", context });
const map = (context: Context): Slot => ({ shape: "map", context });

/**
 * The OpenAPI grammar, described once: what the value under `key` of an object of kind `context` is.
 * `undefined` means the value is data (an example, a literal in a Link Object, an `x-*` extension) and is
 * never read as OpenAPI structure. Every traversal below asks this and nothing else.
 */
export const slotOf = (context: Context, key: string): Slot | undefined => {
  switch (context) {
    case "document":
      if (key === "paths") return one("paths");
      if (key === "components") return one("components");
      if (key === "webhooks") return map("pathItem");
      return undefined;
    case "components": {
      const inner = COMPONENT_CONTEXT[key];
      return inner ? map(inner) : undefined;
    }
    // Every key of `paths` and of a callback is a path (or an expression) holding a path item; `x-*` entries are data.
    case "paths":
    case "callback":
      return key.startsWith("x-") ? undefined : one("pathItem");
    case "pathItem":
      if (key === "parameters") return list("parameter");
      return (METHODS as readonly string[]).includes(key) ? one("operation") : undefined;
    case "operation":
      if (key === "parameters") return list("parameter");
      if (key === "requestBody") return one("requestBody");
      if (key === "responses") return map("response");
      if (key === "callbacks") return map("callback");
      return undefined;
    case "parameter":
    case "header":
      if (key === "schema") return one("schema");
      if (key === "content") return map("mediaType");
      if (key === "examples") return map("example");
      return undefined;
    case "requestBody":
      return key === "content" ? map("mediaType") : undefined;
    case "response":
      if (key === "headers") return map("header");
      if (key === "content") return map("mediaType");
      if (key === "links") return map("link");
      return undefined;
    case "mediaType":
      if (key === "schema") return one("schema");
      if (key === "examples") return map("example");
      if (key === "encoding") return map("encoding");
      return undefined;
    case "encoding":
      return key === "headers" ? map("header") : undefined;
    case "schema":
      if (SCHEMA_VALUE_KEYS.has(key)) return one("schema");
      if (SCHEMA_LIST_KEYS.has(key)) return list("schema");
      if (SCHEMA_MAP_KEYS.has(key)) return map("schema");
      return undefined;
    default:
      return undefined;
  }
};

/** Calls `visit` for every object that is OpenAPI structure, with what it is and where it is. Data is not visited. */
export const walkDocument = (
  value: JsonValue,
  context: Context,
  path: readonly string[],
  visit: (node: JsonObject, context: Context, path: readonly string[]) => void
): void => {
  if (!isObject(value)) return;
  visit(value, context, path);
  for (const [key, child] of Object.entries(value)) {
    const slot = slotOf(context, key);
    if (slot === undefined) continue;
    if (slot.shape === "one") walkDocument(child, slot.context, [...path, key], visit);
    else if (slot.shape === "list" && Array.isArray(child)) {
      child.forEach((item, index) => walkDocument(item, slot.context, [...path, key, String(index)], visit));
    } else if (slot.shape === "map" && isObject(child)) {
      for (const [name, entry] of Object.entries(child)) walkDocument(entry, slot.context, [...path, key, name], visit);
    }
  }
};

const rewriteChild = (
  key: string,
  child: JsonValue,
  context: Context,
  path: readonly string[],
  hooks: WalkHooks
): JsonValue => {
  const slot = slotOf(context, key);
  if (slot === undefined) return child;
  const at = path; // already ends with `key`
  if (slot.shape === "one") return rewrite(child, slot.context, at, hooks);
  if (slot.shape === "list") {
    return Array.isArray(child) ? child.map((item, index) => rewrite(item, slot.context, [...at, String(index)], hooks)) : child;
  }
  if (!isObject(child)) return child;
  const out: JsonObject = {};
  for (const [name, entry] of Object.entries(child)) setOwn(out, name, rewrite(entry, slot.context, [...at, name], hooks));
  return out;
};
