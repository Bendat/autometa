/**
 * A schema that accepts any body and returns it unchanged; its type parameter is not checked.
 *
 * @example
 * ```ts
 * import { AnySchema } from "@autometa/http";
 *
 * const body = AnySchema<{ drinks: string[] }>({ drinks: ["latte"] });
 * ```
 */
export function AnySchema<T = unknown>(data: T) {
  return data;
}

/**
 * A schema for no body: accepts `null`, `undefined` or the text `"null"` (returned as `null`), and throws otherwise.
 *
 * @example
 * ```ts
 * import { EmptySchema } from "@autometa/http";
 *
 * EmptySchema(undefined);
 * ```
 */
export function EmptySchema(data: unknown) {
  if (data !== null && data !== undefined && data !== "null") {
    throw new Error(`Expected null but received ${describeValue(data)}`);
  }
  return data === "null" ? null : data;
}

/**
 * A schema that accepts `null` or the text `"null"` and returns `null`. An empty response body is read as `undefined`,
 * which this refuses.
 *
 * @example
 * ```ts
 * import { NullSchema } from "@autometa/http";
 *
 * const nothing: null = NullSchema("null");
 * ```
 */
export function NullSchema(data: unknown) {
  if (data !== null && data !== "null") {
    throw new Error(`Expected null but received ${describeValue(data)}`);
  }
  return null;
}

/**
 * A schema that accepts only `undefined`, which is what an empty body is read as.
 *
 * @example
 * ```ts
 * import { UndefinedSchema } from "@autometa/http";
 *
 * UndefinedSchema(undefined);
 * ```
 */
export function UndefinedSchema(data: unknown) {
  if (data !== undefined) {
    throw new Error(`Expected undefined but received ${describeValue(data)}`);
  }
  return undefined;
}

/**
 * A schema for a boolean, or the text `"true"` or `"false"`, returned as a boolean.
 *
 * @example
 * ```ts
 * import { BooleanSchema } from "@autometa/http";
 *
 * const open: boolean = BooleanSchema("true");
 * ```
 */
export function BooleanSchema(data: unknown) {
  if (
    typeof data === "boolean" ||
    (typeof data === "string" && ["true", "false"].includes(data))
  ) {
    return typeof data === "boolean" ? data : data === "true";
  }
  throw new Error(`Expected boolean but received ${describeValue(data)}`);
}

/**
 * A schema for a number, or text of unsigned digits with an optional decimal point, returned as a number; signs and
 * exponents in text are refused.
 *
 * @example
 * ```ts
 * import { NumberSchema } from "@autometa/http";
 *
 * const price: number = NumberSchema("3.50");
 * ```
 */
export function NumberSchema(data: unknown) {
  if (typeof data === "number") {
    return data;
  }
  if (typeof data === "string" && /^(?:\d+|\d*\.\d+)$/.test(data)) {
    return Number(data);
  }
  throw new Error(`Expected number but received ${describeValue(data)}`);
}

/**
 * A schema that accepts only a string.
 *
 * @example
 * ```ts
 * import { StringSchema } from "@autometa/http";
 *
 * const name: string = StringSchema("latte");
 * ```
 */
export function StringSchema(data: unknown) {
  if (typeof data === "string") {
    return data;
  }
  throw new Error(`Expected string but received ${describeValue(data)}`);
}

/**
 * A schema that accepts an object or array, or text that parses as JSON (any JSON value), and returns the parsed value;
 * its type parameter is not checked.
 *
 * @example
 * ```ts
 * import { JSONSchema } from "@autometa/http";
 *
 * const order = JSONSchema<{ drink: string }>('{"drink":"latte"}');
 * ```
 */
export function JSONSchema<T = unknown>(data: unknown) {
  if (typeof data === "object" && data !== null) {
    return data as T;
  }
  if (typeof data === "string") {
    const parsed = tryParseJson<T>(data);
    if (parsed !== undefined) {
      return parsed;
    }
  }
  throw new Error(`Expected JSON but received ${describeValue(data)}`);
}

function describeValue(value: unknown) {
  return `<${typeof value}> ${String(value)}`;
}

function tryParseJson<T>(value: string) {
  try {
    return JSON.parse(value) as T;
  } catch {
    return undefined;
  }
}
