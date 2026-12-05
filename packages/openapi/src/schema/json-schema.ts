import { isObject, type JsonObject, type JsonValue, type OpenApiDocument } from "../json";
import { escapeSegment, getAt, parsePointer } from "../pointer";

const COMPONENT_PREFIX = "#/components/schemas/";

/** Keys whose values are data, not schemas: a `$ref` written inside them is not a reference. */
const DATA_KEYS = new Set(["example", "examples", "enum", "const", "default"]);

/**
 * A JSON Schema that stands alone, for the schema at `pointer` in the document. The schema keeps
 * its shape; every `#/components/schemas/X` it reaches moves into `$defs`, so the result can be
 * handed to a tool that has never seen the spec. Draft 2020-12, which is what OpenAPI 3.1 uses.
 */
export const standaloneSchema = (document: OpenApiDocument, pointer: string): JsonObject => {
  const defs: JsonObject = {};
  const pending: string[] = [];

  const rewrite = (value: JsonValue): JsonValue => {
    if (Array.isArray(value)) return value.map(rewrite);
    if (!isObject(value)) return value;
    const copy: JsonObject = {};
    for (const [key, item] of Object.entries(value)) {
      if (key === "$ref" && typeof item === "string" && item.startsWith(COMPONENT_PREFIX)) {
        const name = parsePointer(item)[2] as string;
        pending.push(name);
        copy[key] = `#/$defs/${escapeSegment(name)}`;
      } else {
        copy[key] = DATA_KEYS.has(key) ? item : rewrite(item);
      }
    }
    return copy;
  };

  const asSchema = (value: JsonValue | undefined): JsonObject => {
    if (value === undefined || value === true) return {};
    if (value === false) return { not: {} };
    return rewrite(value) as JsonObject;
  };

  const segments = parsePointer(pointer);
  let root: JsonObject;
  if (pointer.startsWith(COMPONENT_PREFIX) && segments.length === 3) {
    const name = segments[2] as string;
    pending.push(name);
    root = { $ref: `#/$defs/${escapeSegment(name)}` };
  } else {
    root = asSchema(getAt(document, segments));
  }

  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    const key = escapeSegment(name);
    if (key in defs) continue;
    defs[key] = asSchema(getAt(document, ["components", "schemas", name]));
  }

  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    ...root,
    ...(Object.keys(defs).length > 0 ? { $defs: defs } : {}),
  };
};
