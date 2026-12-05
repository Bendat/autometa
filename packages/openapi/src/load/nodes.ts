import { isObject, type JsonObject, type JsonValue } from "../json";

import { SCHEMA_MAP_KEYS } from "./walk";

/** The key the bundler keeps the content of other files under, and the map of where each entry came from. */
export const EXTERNAL = "x-ext";
export const EXTERNAL_URLS = "x-ext-urls";

/** Keys whose values are data, not schemas: a `$ref` or `$anchor` written inside them means nothing. */
const DATA_KEYS = new Set(["example", "examples", "enum", "const", "default"]);

/** Keys whose value maps names the author chose to objects. */
const NAME_MAPS = new Set([
  ...SCHEMA_MAP_KEYS,
  "schemas",
  "parameters",
  "responses",
  "requestBodies",
  "headers",
  "securitySchemes",
  "links",
  "callbacks",
  "pathItems",
  "content",
  "encoding",
  "paths",
  "webhooks",
]);

/** Calls `visit` for each object that may be a schema, with its path; the names in a name map are never taken for keywords. */
export const eachNode = (value: JsonValue, path: readonly string[], visit: (node: JsonObject, path: readonly string[]) => void): void => {
  if (Array.isArray(value)) {
    value.forEach((item, index) => eachNode(item, [...path, String(index)], visit));
    return;
  }
  if (!isObject(value)) return;
  visit(value, path);
  // A Link Object's `requestBody` and `parameters` hold literal values, not OpenAPI structure.
  const isLink = path[path.length - 2] === "links" && !SCHEMA_MAP_KEYS.has(path[path.length - 3] as string);
  for (const [key, child] of Object.entries(value)) {
    if (isLink && (key === "requestBody" || key === "parameters")) continue;
    if (DATA_KEYS.has(key) || (key.startsWith("x-") && key !== EXTERNAL) || key === EXTERNAL_URLS) continue;
    if (NAME_MAPS.has(key) && isObject(child)) {
      // The keys of these are names the author chose (a schema may be called `default`), not keywords.
      for (const [name, entry] of Object.entries(child)) eachNode(entry, [...path, key, name], visit);
    } else {
      eachNode(child, [...path, key], visit);
    }
  }
};

