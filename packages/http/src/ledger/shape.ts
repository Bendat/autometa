/**
 * The field shape of a JSON response body: the paths in it and the JSON type at each, never a
 * value. Coverage compares it with an OpenAPI spec later to say which response fields were missing
 * or undocumented, whatever validator the user's own code used (design 7.7).
 *
 * `["data:object", "data.id:string", "data.items:array", "data.items[]:object", "data.items[].sku:string"]`
 *
 * - A path is the keys from the root joined with `.`, and `[]` for an array's elements. Every
 *   element of an array is merged into the one `[]` path, so a list of 10,000 orders is as small
 *   as a list of one. The same path with two types (a mixed array) is two entries.
 * - **A key can be data** (an email, an order id, a date), and no spec is attached to say which keys
 *   are names. An object whose keys are not all plain names, or that has many keys, is recorded as a
 *   map: its path ends in `.*` and every value merges under it. See {@link looksLikeData}.
 * - Paths are deduplicated and sorted (a parent before its children), and a body past the caps below
 *   is cut after the first {@link MAX_FIELD_PATHS} paths found, and says how many values it left out.
 * - The walk is lazy: it builds nothing per element and stops when its visit budget runs out, so a
 *   response of a million elements costs the same as one of ten thousand. A primitive whose type is
 *   already recorded under its path is skipped as it is met (the merge happens during the walk).
 */

/** Deepest level recorded. The root's children are level 1. */
export const MAX_FIELD_DEPTH = 8;
/** Most paths recorded; the rest are counted in `fieldsTruncated`. */
export const MAX_FIELD_PATHS = 200;
/** An object with more keys than this is a map, whatever its keys look like. */
export const MAX_OBJECT_KEYS = 50;
/** Most values looked at, so a huge body costs a bounded amount of work. */
const MAX_VISITED = 10_000;

const PROPERTY_NAME = /^[A-Za-z_$][A-Za-z0-9_$-]*$/;
const DIGIT_RUN = /\d{3}/;
const LONG_HEX = /^[0-9a-fA-F-]{16,}$/;
const MAX_NAME_LENGTH = 40;

/**
 * True for a key that may be data rather than a property name: not shaped like an identifier (so
 * anything with `@`, spaces, dots or a leading digit: emails, dates, numbers, most ids), a run of
 * three digits (`ord_123`), a long hex string (a UUID that happens to start with a letter), or over
 * 40 characters. The test is deliberately conservative: a real name such as `sha256` is recorded
 * as a map, which loses a name but never leaks a value.
 */
export function looksLikeData(key: string): boolean {
  return (
    key.length > MAX_NAME_LENGTH ||
    !PROPERTY_NAME.test(key) ||
    DIGIT_RUN.test(key) ||
    LONG_HEX.test(key)
  );
}

export interface FieldShape {
  /** Sorted, unique `path:type` entries, at most {@link MAX_FIELD_PATHS}. */
  readonly fields: string[];
  /** How many values the caps left out; `0` when nothing was cut. */
  readonly truncated: number;
}

type JsonType = "string" | "number" | "boolean" | "null" | "object" | "array";

function typeOf(value: unknown): JsonType | undefined {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  switch (typeof value) {
    case "string":
      return "string";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "object":
      return "object";
    default:
      return undefined;
  }
}

/**
 * The shape of `body`, or `undefined` when it is not a parsed JSON object or array (plain text, an
 * empty body, a stream, a binary body). Reads the value the client already parsed; never parses
 * again and keeps nothing of it.
 */
export function describeShape(body: unknown): FieldShape | undefined {
  if (body === null || typeof body !== "object") {
    return undefined;
  }
  // Binary and stream bodies are objects but not JSON.
  if (ArrayBuffer.isView(body) || body instanceof ArrayBuffer || typeof (body as { pipe?: unknown }).pipe === "function") {
    return undefined;
  }

  const found = new Set<string>();
  const dropped = new Set<string>();
  let visited = 0;
  let overBudget = 0;

  const add = (entry: string) => {
    if (found.has(entry)) return;
    if (found.size < MAX_FIELD_PATHS) {
      found.add(entry);
    } else {
      dropped.add(entry);
    }
  };

  const isContainer = (type: JsonType) => type === "object" || type === "array";

  // `path` is where `value` sits ("" for the root), `depth` its level.
  //
  // Children are walked one at a time and nothing is built per child: no tuple, no path string, no
  // key array. Every container child costs a visit and the walk stops when the visits run out, the
  // rest being counted from the array's length (or by counting keys). A primitive whose type already
  // sits under the same path is skipped without a visit, because it can add nothing: that is what
  // merges the elements of an array, and the values of a map, as they are walked.
  const visit = (value: unknown, path: string, depth: number) => {
    const type = typeOf(value);
    if (type === undefined) {
      return;
    }
    if (path !== "") {
      add(`${path}:${type}`);
    }
    if (!isContainer(type)) {
      return;
    }
    if (depth >= MAX_FIELD_DEPTH) {
      // Nothing below this level is recorded; count what is left out.
      overBudget += type === "array" ? (value as unknown[]).length : countKeys(value as object);
      return;
    }

    const merged = new Set<JsonType>();
    // Whether the child at this path is new: not a primitive of a type this container has already
    // described under the same path.
    const worthVisiting = (child: unknown, shared: boolean): boolean => {
      const childType = typeOf(child);
      if (childType === undefined) {
        return false;
      }
      if (shared && !isContainer(childType)) {
        if (merged.has(childType)) {
          return false;
        }
        merged.add(childType);
      }
      return true;
    };

    if (type === "array") {
      const elements = value as unknown[];
      const childPath = `${path}[]`;
      for (let index = 0; index < elements.length; index += 1) {
        const element = elements[index];
        if (!worthVisiting(element, true)) {
          continue;
        }
        visited += 1;
        if (visited > MAX_VISITED) {
          overBudget += elements.length - index;
          return;
        }
        visit(element, childPath, depth + 1);
      }
      return;
    }

    const object = value as Record<string, unknown>;
    const isMap = looksLikeMap(object);
    const prefix = path === "" ? "" : `${path}.`;
    const mapPath = `${prefix}*`;
    let exhausted = false;
    for (const key in object) {
      if (!hasOwn(object, key)) {
        continue;
      }
      if (exhausted) {
        overBudget += 1;
        continue;
      }
      const child = object[key];
      if (!worthVisiting(child, isMap)) {
        continue;
      }
      visited += 1;
      if (visited > MAX_VISITED) {
        exhausted = true;
        overBudget += 1;
        continue;
      }
      visit(child, isMap ? mapPath : `${prefix}${key}`, depth + 1);
    }
  };

  visit(body, "", 0);
  return {
    fields: [...found].sort(byPathThenType),
    truncated: dropped.size + overBudget,
  };
}

/** Parents before children (`data:object` before `data.id:string`), then by type. */
function byPathThenType(a: string, b: string): number {
  const [pathA, typeA] = splitEntry(a);
  const [pathB, typeB] = splitEntry(b);
  if (pathA !== pathB) {
    return pathA < pathB ? -1 : 1;
  }
  return typeA < typeB ? -1 : typeA > typeB ? 1 : 0;
}

function splitEntry(entry: string): [string, string] {
  const colon = entry.lastIndexOf(":");
  return [entry.slice(0, colon), entry.slice(colon + 1)];
}

const hasOwn = (value: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, key);

/** How many own enumerable keys `value` has, counted without building an array of them. */
function countKeys(value: object): number {
  let count = 0;
  for (const key in value) {
    if (hasOwn(value, key)) {
      count += 1;
    }
  }
  return count;
}

/**
 * True when an object's keys are data rather than names: more than {@link MAX_OBJECT_KEYS} of them,
 * or one that {@link looksLikeData}. Stops at the first reason, so a huge object costs at most
 * {@link MAX_OBJECT_KEYS} + 1 keys to decide.
 */
function looksLikeMap(value: object): boolean {
  let count = 0;
  for (const key in value) {
    if (!hasOwn(value, key)) {
      continue;
    }
    count += 1;
    if (count > MAX_OBJECT_KEYS || looksLikeData(key)) {
      return true;
    }
  }
  return false;
}
