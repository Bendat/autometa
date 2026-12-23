import { excerptOf, HTTPBodyError, parserReason } from "./body-errors";
import {
  bytesOf,
  kindOfMediaType,
  parseContentType,
  type BodyKind,
  type ContentType,
  type ResponseHeaders,
} from "./content-type";

/** What {@link transformResponse} needs to know about the response a body came with. */
export interface ResponseBodyContext {
  /** The response's status. A 204, 205 and 304 have no body whatever a transport handed over. Default 200. */
  readonly status?: number;
  /** The request's method. A response to a `HEAD` has no body. */
  readonly method?: string;
  /** The response's headers, in any casing; the `Content-Type` decides how the body is read. */
  readonly headers?: ResponseHeaders;
  /** Read the body as this, whatever its content type says (`.parseAs(kind)` on the client). */
  readonly parseAs?: BodyKind | undefined;
}

/** The statuses whose responses have no body, by the HTTP specification. */
const BODYLESS_STATUSES: ReadonlySet<number> = new Set([204, 205, 304]);

/**
 * Reads a response body by its `Content-Type`, as the web does (D-163), and never by guessing:
 *
 * - **JSON** (`application/json` and any `+json` type, such as `application/problem+json`) is parsed. A body that claims
 *   to be JSON and is not fails with `AM4110` on a success status (2xx), which shows the status, the content type and
 *   the start of the body. On any other status it stays text, decoded by its charset, so the status handling runs on
 *   it: a proxy's HTML 502 that kept `application/json` is a 502 (and is retried), not a parse error.
 * - **Text** (`text/*`, `application/xml` and any `+xml` type) is a string, decoded by the `charset` parameter (UTF-8
 *   when there is none). A charset the runtime cannot decode fails with `AM4111`.
 * - **Anything else** is a `Uint8Array` of the bytes.
 * - **No body** (a 204, 205 or 304, a `HEAD`, an empty body) is `undefined`.
 * - **No `Content-Type`** is a string when the bytes are valid UTF-8 and bytes when they are not. It is never taken for
 *   JSON: a server that omits the header must not get its `"123"` turned into a number.
 *
 * `context.parseAs` overrides all of this for a server that sends the wrong type.
 *
 * A transport hands over bytes (the fetch transport and the axios recipe do), and a body it has already turned into
 * something else is respected: a string is taken as the decoded text, and an object, a number or a stream as the
 * parsed body, which is returned as it is.
 *
 * @example
 * ```ts
 * import { transformResponse } from "@autometa/http";
 *
 * const order = transformResponse('{"drink":"latte"}', { headers: { "content-type": "application/json" } });
 * ```
 */
export function transformResponse(data: unknown, context: ResponseBodyContext = {}): unknown {
  const status = context.status ?? 200;
  if (BODYLESS_STATUSES.has(status) || context.method?.toUpperCase() === "HEAD") {
    return undefined;
  }
  if (data === null || data === undefined) {
    return undefined;
  }

  const bytes = bytesOf(data);
  if (bytes === undefined && typeof data !== "string") {
    return data;
  }
  if (bytes?.byteLength === 0 || data === "") {
    return undefined;
  }

  const type = parseContentType(context.headers);
  const kind = context.parseAs ?? (type ? kindOfMediaType(type.mediaType) : undefined);
  const where: Reading = { status, type, overridden: context.parseAs !== undefined };

  switch (kind) {
    case "json":
      return readJson(bytes === undefined ? (data as string) : decodeUtf8(bytes), where, () =>
        bytes === undefined ? (data as string) : decodeLeniently(bytes, type)
      );
    case "text":
      return bytes === undefined ? data : decodeText(bytes, type, where);
    case "bytes":
      return bytes === undefined ? new TextEncoder().encode(data as string) : copyOf(bytes);
    default: {
      if (bytes === undefined) {
        return data;
      }
      const text = tryDecodeUtf8(bytes);
      return text === undefined ? copyOf(bytes) : text;
    }
  }
}

interface Reading {
  readonly status: number;
  readonly type: ContentType | undefined;
  /** True when `.parseAs(...)` chose how to read the body, not the content type. */
  readonly overridden: boolean;
}

/** A status the client treats as a success: the 2xx class. Anything else goes through the status handling, with its body. */
const isSuccess = (status: number): boolean => status >= 200 && status < 300;

function readJson(text: string, where: Reading, asText: () => string): unknown {
  if (text.trim().length === 0) {
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch {
    // A body that claims JSON and is not, on a status that is not a success, is a proxy's or a gateway's page (a 502 that
    // kept the API's type). It must not replace the status: the body stays as text, so the status handling (a refusal of a
    // 5xx, the retry, `res.expect`) runs and the page is there to read. AM4110 is for a success whose body is not JSON.
    if (!isSuccess(where.status)) {
      return asText();
    }
    const label = where.type?.mediaType ?? "no content type";
    const why = parserReason(text);
    const reason = where.overridden
      ? `was read as JSON because the request says .parseAs("json"), and it is not valid JSON`
      : `is not valid JSON, though its content type says it is`;
    const hint = where.overridden
      ? ""
      : ` If the server sends JSON under another content type, call .parseAs("json"); to read this body as it is, call .parseAs("text").`;
    throw new HTTPBodyError(
      "AM4110",
      `the response (status ${where.status}, ${label}) ${reason}: ${why}. The body starts: ${excerptOf(text)}${hint}`,
      { status: where.status, contentType: where.type?.mediaType, excerpt: excerptOf(text) }
    );
  }
}

/** UTF-8 text with the byte order mark dropped. Invalid sequences become U+FFFD, as a browser reads them. */
function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8").decode(bytes);
}

/** Text by the response's charset, and as UTF-8 when it names none or one the runtime does not know. */
function decodeLeniently(bytes: Uint8Array, type: ContentType | undefined): string {
  if (type?.charset !== undefined) {
    try {
      return new TextDecoder(type.charset).decode(bytes);
    } catch {
      // An unknown charset on a body being kept as it came: read it as UTF-8 rather than fail the status handling.
    }
  }
  return decodeUtf8(bytes);
}

function tryDecodeUtf8(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

function decodeText(bytes: Uint8Array, type: ContentType | undefined, where: Reading): string {
  const charset = type?.charset;
  if (charset === undefined) {
    return decodeUtf8(bytes);
  }
  let decoder: InstanceType<typeof TextDecoder>;
  try {
    decoder = new TextDecoder(charset);
  } catch (cause) {
    throw new HTTPBodyError(
      "AM4111",
      `the response (status ${where.status}, ${type?.mediaType ?? "no content type"}) names the charset "${charset}", ` +
        `which this runtime cannot decode. Read the bytes with .parseAs("bytes") and decode them yourself.`,
      { status: where.status, contentType: type?.mediaType, cause }
    );
  }
  return decoder.decode(bytes);
}

/** A plain `Uint8Array` of exactly the bytes: a `Buffer` or a view would share memory with what the transport read. */
function copyOf(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(bytes);
}
