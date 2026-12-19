/**
 * How a response says what its body is: the `Content-Type` header, read the way the web reads it (D-163). Nothing here
 * looks at the body; {@link transformResponse} decides what to do with it from what this says.
 */

/** What a body is read as: parsed JSON, a string, or the bytes as they arrived. */
export type BodyKind = "json" | "text" | "bytes";

/** The parts of a `Content-Type` value that decide how a body is read. */
export interface ContentType {
  /** The media type in lower case, such as `application/json`. */
  readonly mediaType: string;
  /** The `charset` parameter, unquoted and as written, when there is one. */
  readonly charset?: string;
}

/** The header record of a response, as a transport hands it over: names in any casing, a value or a list of values. */
export type ResponseHeaders = Readonly<Record<string, string | readonly string[] | undefined>>;

/** The value of the header `name`, whatever its casing; the first of several. `undefined` when it is absent or empty. */
export function headerValue(headers: ResponseHeaders | undefined, name: string): string | undefined {
  if (!headers) {
    return undefined;
  }
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== lower || value === undefined) {
      continue;
    }
    const first = typeof value === "string" ? value : value[0];
    return first !== undefined && first.trim().length > 0 ? first : undefined;
  }
  return undefined;
}

/** The media type and charset of the response's `Content-Type`, or `undefined` when it has none (or one with no type). */
export function parseContentType(headers: ResponseHeaders | undefined): ContentType | undefined {
  const raw = headerValue(headers, "content-type");
  if (raw === undefined) {
    return undefined;
  }
  const [type = "", ...parameters] = raw.split(";");
  const mediaType = type.trim().toLowerCase();
  if (mediaType.length === 0) {
    return undefined;
  }
  for (const parameter of parameters) {
    const at = parameter.indexOf("=");
    if (at === -1 || parameter.slice(0, at).trim().toLowerCase() !== "charset") {
      continue;
    }
    const charset = parameter
      .slice(at + 1)
      .trim()
      .replace(/^"(.*)"$/u, "$1")
      .trim();
    return charset.length > 0 ? { mediaType, charset } : { mediaType };
  }
  return { mediaType };
}

/**
 * How a media type is read: any JSON type (`application/json` and every `+json` suffix, such as
 * `application/problem+json`) is JSON; `text/*` and XML (`application/xml`, `+xml`) are text; everything else is bytes.
 */
export function kindOfMediaType(mediaType: string): BodyKind {
  if (mediaType === "application/json" || mediaType.endsWith("+json")) {
    return "json";
  }
  if (mediaType.startsWith("text/") || mediaType === "application/xml" || mediaType.endsWith("+xml")) {
    return "text";
  }
  return "bytes";
}

/** The bytes of a body that is a buffer or a view of one, exactly (not the buffer under a view); `undefined` otherwise. */
export function bytesOf(value: unknown): Uint8Array | undefined {
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return undefined;
}

/**
 * A binary body as a failure shows it: how large it is and what the server said it was (`3 bytes of image/png`). The
 * bytes are never shown, as text or otherwise.
 */
export function describeBytes(byteLength: number, headers: ResponseHeaders | undefined): string {
  const type = parseContentType(headers)?.mediaType ?? "unknown type";
  return `${byteLength} ${byteLength === 1 ? "byte" : "bytes"} of ${type}`;
}

/**
 * What a body is when it is not JSON, for a message that says why a JSON payload or a schema does not fit it: `3 bytes of
 * image/png` for bytes, `text (text/html)` for a string the server did not send as JSON. `undefined` for anything else
 * (a parsed document, a JSON string, no body).
 */
export function describeNonJsonBody(data: unknown, headers: ResponseHeaders | undefined): string | undefined {
  const bytes = bytesOf(data);
  if (bytes !== undefined) {
    return describeBytes(bytes.byteLength, headers);
  }
  if (typeof data !== "string") {
    return undefined;
  }
  const type = parseContentType(headers);
  if (type !== undefined && kindOfMediaType(type.mediaType) === "json") {
    return undefined;
  }
  return `text (${type?.mediaType ?? "no content type"})`;
}
