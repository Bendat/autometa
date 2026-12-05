import { isObject, type JsonValue } from "./json";

export type Segments = readonly string[];

export const escapeSegment = (segment: string): string => segment.replace(/~/g, "~0").replace(/\//g, "~1");

export const unescapeSegment = (segment: string): string => segment.replace(/~1/g, "/").replace(/~0/g, "~");

/**
 * Splits a JSON pointer or a URI fragment (`#/a/b`, `/a/b`, `#`, ``) into segments. Percent
 * escapes in a fragment are decoded, as RFC 6901 section 6 asks.
 */
export const parsePointer = (pointer: string): Segments => {
  let text = pointer.startsWith("#") ? pointer.slice(1) : pointer;
  if (pointer.startsWith("#")) {
    try {
      text = decodeURIComponent(text);
    } catch {
      // Not valid percent-encoding: use the text as written.
    }
  }
  if (text === "" || text === "/") {
    return text === "/" ? [""] : [];
  }
  return text.replace(/^\//, "").split("/").map(unescapeSegment);
};

/**
 * `["paths", "/orders", "get"]` to `#/paths/~1orders/get`. A literal `%` becomes `%25`, because
 * `parsePointer` decodes percent escapes in a fragment: `/a%20b` must come back as `/a%20b`.
 */
export const toRef = (segments: Segments): string =>
  segments.length === 0 ? "#" : `#/${segments.map((segment) => escapeSegment(segment).replace(/%/g, "%25")).join("/")}`;

export const getAt = (root: JsonValue, segments: Segments): JsonValue | undefined => {
  let current: JsonValue | undefined = root;
  for (const segment of segments) {
    if (Array.isArray(current)) {
      const index = Number(segment);
      current = Number.isInteger(index) ? current[index] : undefined;
    } else if (isObject(current)) {
      current = Object.prototype.hasOwnProperty.call(current, segment) ? current[segment] : undefined;
    } else {
      return undefined;
    }
    if (current === undefined) {
      return undefined;
    }
  }
  return current;
};
