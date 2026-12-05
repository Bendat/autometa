/** A JSON value, as the YAML and JSON readers produce it. */
export type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject;

export interface JsonObject {
  [key: string]: JsonValue;
}

export const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Sets an own property, also for `__proto__`: plain assignment of that key would invoke the
 * prototype setter and silently drop it.
 */
export const setOwn = <T>(target: Record<string, T>, key: string, value: T): void => {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
};

/** A JSON Schema, in the 2020-12 dialect OpenAPI 3.1 uses. Booleans are valid schemas too. */
export type JsonSchema = JsonObject | boolean;

/** A whole OpenAPI document. The model reads the parts it knows and leaves the rest alone. */
export type OpenApiDocument = JsonObject;

/** Copies a JSON value; nothing in the loaders mutates its input. */
export const cloneJson = <T extends JsonValue>(value: T): T => {
  if (Array.isArray(value)) {
    return value.map((item) => cloneJson(item)) as T;
  }
  if (isObject(value)) {
    const copy: JsonObject = {};
    for (const [key, item] of Object.entries(value)) {
      setOwn(copy, key, cloneJson(item));
    }
    return copy as T;
  }
  return value;
};

/** Sorts object keys at every depth, so the same document always prints the same way. */
export const canonicalJson = (value: JsonValue): string => {
  const sort = (input: JsonValue): JsonValue => {
    if (Array.isArray(input)) {
      return input.map(sort);
    }
    if (isObject(input)) {
      const sorted: JsonObject = {};
      for (const key of Object.keys(input).sort()) {
        setOwn(sorted, key, sort(input[key] as JsonValue));
      }
      return sorted;
    }
    return input;
  };
  return JSON.stringify(sort(value));
};
