import { cloneJson, isObject, type JsonObject, type JsonValue, type OpenApiDocument } from "../json";

import type { SpecFamily } from "./validate";
import { rewrite } from "./walk";

/** The version string the normalised model declares. */
export const MODEL_VERSION = "3.1.0";

const isNull = (value: JsonValue): boolean => value === null;

/**
 * Rewrites one OpenAPI 3.0 Schema Object as JSON Schema 2020-12, the dialect of OpenAPI 3.1.
 *
 * - `nullable: true` with a `type` becomes a type list that includes `"null"`; an `enum` gains
 *   `null` when it lacks it, as the 3.1 migration guide says. `nullable: false` is dropped.
 * - `nullable: true` with no `type` (a `$ref`, or `allOf`, `oneOf` or `anyOf`) becomes
 *   `anyOf: [<the rest>, { type: "null" }]`. OpenAPI 3.0.3 says `nullable` does nothing without
 *   a `type`, but a spec that writes it means "or null", and treating it as a no-op would reject
 *   responses the author meant to allow.
 * - A boolean `exclusiveMinimum` or `exclusiveMaximum` becomes the number form.
 * - `example` becomes `examples: [example]`.
 */
export const upgradeSchema30 = (schema: JsonObject): JsonObject => {
  const out: JsonObject = { ...schema };

  const { nullable } = out;
  delete out.nullable;

  for (const [flag, bound] of [
    ["exclusiveMinimum", "minimum"],
    ["exclusiveMaximum", "maximum"],
  ] as const) {
    const exclusive = out[flag];
    if (typeof exclusive === "boolean") {
      delete out[flag];
      const limit = out[bound];
      if (exclusive && typeof limit === "number") {
        out[flag] = limit;
        delete out[bound];
      }
    }
  }

  if ("example" in out) {
    const example = out.example as JsonValue;
    delete out.example;
    if (!("examples" in out)) {
      out.examples = [example];
    }
  }

  if (nullable === true) {
    const type = out.type;
    if (typeof type === "string") {
      out.type = [type, "null"];
      if (Array.isArray(out.enum) && !out.enum.some(isNull)) {
        out.enum = [...out.enum, null];
      }
    } else if (Array.isArray(type)) {
      if (!type.includes("null")) out.type = [...type, "null"];
    } else if (Object.keys(out).length > 0) {
      return { anyOf: [out, { type: "null" }] };
    }
  }
  return out;
};

/**
 * Turns a bundled 3.0, 3.1 or 3.2 document into the normalised 3.1 model: the same document with 3.0's
 * schema dialect rewritten as 2020-12 and the version set to 3.1.0. A 3.1 or 3.2 document is returned
 * as a copy with nothing changed. The input is not modified.
 */
export const upgradeDocument = (document: OpenApiDocument, family: SpecFamily): OpenApiDocument => {
  // 3.1 is the model. A 3.2 document is a 3.1 one with more in it (a `query` operation, say), so it keeps its own version.
  if (family === "3.1" || family === "3.2") {
    return cloneJson(document);
  }
  const upgraded = rewrite(document, "document", [], { schema: (schema) => upgradeSchema30(schema) });
  const out: OpenApiDocument = isObject(upgraded) ? { ...upgraded } : {};
  out.openapi = MODEL_VERSION;
  return out;
};
