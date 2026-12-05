import { isObject, setOwn, type JsonObject, type JsonValue, type OpenApiDocument } from "../json";
import { SCHEMA_LIST_KEYS, SCHEMA_MAP_KEYS, SCHEMA_VALUE_KEYS } from "../load/walk";
import { escapeSegment, getAt, parsePointer, type Segments } from "../pointer";

const COMPONENT_PREFIX = "#/components/schemas/";

/** Keys whose values are data, not schemas: a `$ref` written inside them is not a reference. */
const DATA_KEYS = new Set(["example", "examples", "enum", "const", "default"]);

/** One pointer segment as it is written in a URI fragment: the pointer escapes, then percent-encoding (`%` itself included). */
const fragmentSegment = (segment: string): string => {
  const escaped = escapeSegment(segment);
  try {
    return encodeURI(escaped).replace(/#/g, "%23");
  } catch {
    // A lone surrogate cannot be encoded; the bytes it would stand for do not exist, so leave it.
    return escaped.replace(/%/g, "%25").replace(/#/g, "%23");
  }
};

/**
 * A JSON Schema that stands alone, for the schema at `pointer` in the document. The schema keeps
 * its shape; every local schema it reaches moves into `$defs`, so the result can be handed to a
 * tool that has never seen the spec. A component keeps its name (`#/components/schemas/X` is
 * `#/$defs/X`, and a pointer below it keeps its tail); a schema anywhere else in the document
 * (`#/components/parameters/Limit/schema`) is named `ref:` plus its pointer. Draft 2020-12, which
 * is what OpenAPI 3.1 uses.
 */
export const standaloneSchema = (document: OpenApiDocument, pointer: string): JsonObject => {
  const defs: JsonObject = {};
  /** Def name to where the schema is in the document. */
  const pending: Array<{ readonly name: string; readonly at: Segments }> = [];

  /** The `$defs` reference for a local `$ref`, collecting what it reaches. `undefined` for any other kind. */
  const relocate = (ref: string): string | undefined => {
    if (!ref.startsWith("#/")) return undefined;
    const segments = parsePointer(ref);
    if (ref.startsWith(COMPONENT_PREFIX) && segments.length >= 3) {
      const name = segments[2] as string;
      pending.push({ name, at: ["components", "schemas", name] });
      return `#/$defs/${[name, ...segments.slice(3)].map(fragmentSegment).join("/")}`;
    }
    const name = `ref:${segments.join("/")}`;
    pending.push({ name, at: segments });
    return `#/$defs/${fragmentSegment(name)}`;
  };

  /** A schema: its `$ref`, and the keywords whose values are schemas. Everything else is copied as it is. */
  const rewriteSchema = (value: JsonValue): JsonValue => {
    if (!isObject(value)) return value;
    const copy: JsonObject = {};
    for (const [key, item] of Object.entries(value)) {
      let next: JsonValue = item;
      if (key === "$ref" && typeof item === "string") {
        next = relocate(item) ?? item;
      } else if (DATA_KEYS.has(key)) {
        next = item;
      } else if (SCHEMA_VALUE_KEYS.has(key)) {
        next = rewriteSchema(item);
      } else if (SCHEMA_LIST_KEYS.has(key) && Array.isArray(item)) {
        next = item.map(rewriteSchema);
      } else if (SCHEMA_MAP_KEYS.has(key) && isObject(item)) {
        const map: JsonObject = {};
        for (const [name, entry] of Object.entries(item)) setOwn(map, name, rewriteSchema(entry));
        next = map;
      } else if (key === "discriminator" && isObject(item) && isObject(item.mapping)) {
        const mapping: JsonObject = {};
        for (const [name, target] of Object.entries(item.mapping)) {
          setOwn(mapping, name, (typeof target === "string" ? relocate(target) : undefined) ?? target);
        }
        next = { ...item, mapping };
      }
      setOwn(copy, key, next);
    }
    return copy;
  };

  const asSchema = (value: JsonValue | undefined): JsonObject => {
    if (value === undefined || value === true) return {};
    if (value === false) return { not: {} };
    return rewriteSchema(value) as JsonObject;
  };

  const segments = parsePointer(pointer);
  let root: JsonObject;
  if (pointer.startsWith(COMPONENT_PREFIX) && segments.length === 3) {
    root = { $ref: relocate(pointer) as string };
  } else {
    root = asSchema(getAt(document, segments));
  }

  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const key = entry.name;
    // An own-property check: `constructor` and `toString` are names a component may have.
    if (Object.prototype.hasOwnProperty.call(defs, key)) continue;
    setOwn(defs, key, {});
    setOwn(defs, key, asSchema(getAt(document, entry.at)));
  }

  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    ...root,
    ...(Object.keys(defs).length > 0 ? { $defs: defs } : {}),
  };
};
