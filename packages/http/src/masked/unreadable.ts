import { bytesAsText, formFields } from "./redaction";
import { redact } from "./value-redaction";

/**
 * A body that cannot be read as an error is built (a `Blob`, a stream, an iterator) cannot be masked, so an error holds a
 * description of it in its place: its kind, and a `Blob`'s type and size, never its content.
 */

/** Past this many levels a body is left as it is: the masks and the wire read no further. */
const MAX_DEPTH = 500;

export const isBlob = (value: unknown): value is Blob => typeof Blob !== "undefined" && value instanceof Blob;

/** What stands for a value that cannot be read; `undefined` for one that can. */
function describeUnreadable(value: object): string | undefined {
  if (isBlob(value)) {
    const type = redact(value.type);
    return `‹omitted: Blob, ${value.size} ${value.size === 1 ? "byte" : "bytes"}${type ? ` of ${type}` : ""}›`;
  }
  const source = value as { getReader?: unknown; pipe?: unknown; next?: unknown; [Symbol.asyncIterator]?: unknown };
  // Known by its reader: the package compiles without the DOM's types.
  if (typeof source.getReader === "function") {
    return "‹omitted: ReadableStream›";
  }
  if (typeof source.pipe === "function" || typeof source[Symbol.asyncIterator] === "function") {
    return "‹omitted: stream›";
  }
  return typeof source.next === "function" ? "‹omitted: iterator›" : undefined;
}

/**
 * A body with everything in it that cannot be read described, or the body itself when all of it can. The values that were
 * described are added to `found`. An object that holds one is copied as a plain object, as it would be sent.
 */
export function withoutUnreadable(body: unknown, found = new Set<object>(), ancestors = new Set<object>(), depth = 0): unknown {
  if (typeof body !== "object" || body === null || bytesAsText(body) !== undefined || ArrayBuffer.isView(body)) {
    return body;
  }
  const described = describeUnreadable(body);
  if (described !== undefined) {
    found.add(body);
    return described;
  }
  if (ancestors.has(body) || depth > MAX_DEPTH) {
    return body;
  }
  ancestors.add(body);
  try {
    const inner = (part: unknown): unknown => withoutUnreadable(part, found, ancestors, depth + 1);
    const fields = formFields(body);
    if (fields) {
      const readable = fields.map(([name, value]): [string, unknown] => [name, inner(value)]);
      if (readable.every(([, value], at) => value === fields[at]?.[1])) return body;
      const form = new FormData();
      for (const [name, value] of readable) form.append(name, value as string);
      return form;
    }
    if (Array.isArray(body)) {
      const readable = body.map(inner);
      return readable.some((part, at) => part !== body[at]) ? readable : body;
    }
    let copy: Record<string, unknown> | undefined;
    for (const [key, part] of Object.entries(body)) {
      const readable = inner(part);
      if (readable !== part) {
        copy ??= { ...(body as Record<string, unknown>) };
        copy[key] = readable;
      }
    }
    return copy ?? body;
  } finally {
    ancestors.delete(body);
  }
}
