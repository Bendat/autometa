import type { HTTPRequest } from "./http-request";
import type { HTTPTransport } from "./transport";
import type { HTTPAdditionalOptions, StatusCode } from "./types";

export interface FetchRequestOptions extends Record<string, unknown> {
  headers?: Record<string, string | number | boolean | null | undefined>;
  body?: unknown;
  method?: string;
  signal?: AbortSignal;
  streamResponse?: boolean;
}

export interface FetchResponseLike {
  status: number;
  statusText: string;
  headers: HeadersLike;
  /** The body's bytes, as a real `Response` gives them. The transport reads this when it is there. */
  arrayBuffer?(): Promise<ArrayBuffer>;
  /** The body as UTF-8 text: what the transport falls back to for a response with no `arrayBuffer`. */
  text?(): Promise<string>;
  body?: unknown;
}

export interface HeadersLike {
  forEach(callback: (value: string, key: string) => void): void;
}

export type FetchLike = (
  input: string,
  init?: FetchRequestOptions
) => Promise<FetchResponseLike>;

export function createFetchTransport(
  fetchImpl: FetchLike = globalThis.fetch as FetchLike
): HTTPTransport<FetchRequestOptions> {
  if (!fetchImpl) {
    throw new Error(
      "No fetch implementation available. Provide one via createFetchTransport(fetchImpl)."
    );
  }

  return {
    async send<TRequest, TResponse>(
      request: HTTPRequest<TRequest>,
      options: HTTPAdditionalOptions<FetchRequestOptions> = {}
    ) {
      const {
        headers: optionHeaders,
        body: optionBody,
        signal: optionSignal,
        streamResponse,
        ...restOptions
      } = options;
      const headers = mergeHeaders(request.headers, optionHeaders);

      const body = optionBody ?? createBody(request, headers);

      const url = request.fullUrl ?? "";
      const fetchOptions: FetchRequestOptions = {
        ...restOptions,
        method: request.method ?? "GET",
        headers,
        body,
      };

      if (optionSignal !== undefined) {
        fetchOptions.signal = optionSignal;
      }

      const response = await fetchImpl(url, fetchOptions);

      const data = streamResponse ? response.body ?? null : await readBody(response);
      return {
        status: response.status as StatusCode,
        statusText: response.statusText,
        headers: headersToRecord(response.headers),
        data: data as TResponse,
      };
    },
  } satisfies HTTPTransport<FetchRequestOptions>;
}

function mergeHeaders(
  base: Record<string, string>,
  additional?: Record<string, string | number | boolean | null | undefined>
) {
  const next: Record<string, string> = { ...base };
  if (!additional) {
    return next;
  }
  for (const [key, value] of Object.entries(additional)) {
    // Names are case-insensitive: the per-call value replaces (or, with null, removes) the inherited one however each is cased.
    const lower = key.toLowerCase();
    for (const existing of Object.keys(next)) {
      if (existing.toLowerCase() === lower) {
        delete next[existing];
      }
    }
    if (value !== undefined && value !== null) {
      next[key] = String(value);
    }
  }
  return next;
}

function createBody(request: HTTPRequest<unknown>, headers: Record<string, string>) {
  const { data } = request;
  if (data === undefined || data === null) {
    return undefined;
  }

  // `.raw("...")`: fetch gives a string body a `text/plain;charset=UTF-8` content type of its own, so the string is sent
  // as its UTF-8 bytes, which it gives none. A content-type header the request has is sent as it is.
  if (request.rawBody && typeof data === "string") {
    return new TextEncoder().encode(data);
  }

  if (isBodyInit(data)) {
    return data;
  }

  if (typeof data === "string") {
    return data;
  }

  if (typeof data === "object") {
    if (!hasHeader(headers, "content-type")) {
      headers["content-type"] = "application/json";
    }
    return JSON.stringify(data);
  }

  return String(data);
}

/**
 * The body as the bytes the server sent, so the client can decide how to read them from the response's `Content-Type`
 * (D-163): reading them as text here would garble an image and decode a latin1 page as UTF-8. `null` for no body.
 */
async function readBody(response: FetchResponseLike): Promise<Uint8Array | string | null> {
  if (response.status === 204 || response.status === 205) {
    return null;
  }
  if (typeof response.arrayBuffer === "function") {
    const buffer = await response.arrayBuffer();
    return buffer.byteLength === 0 ? null : new Uint8Array(buffer);
  }
  const text = (await response.text?.()) ?? "";
  return text.length === 0 ? null : text;
}

function headersToRecord(headers: HeadersLike) {
  const record: Record<string, string | string[]> = {};
  headers.forEach((value, key) => {
    record[key] = value;
  });
  return record;
}

function hasHeader(headers: Record<string, string>, name: string) {
  const lower = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === lower);
}

function isBodyInit(value: unknown): value is string | ArrayBuffer | ArrayBufferView {
  if (typeof value === "string") {
    return true;
  }
  if (typeof ArrayBuffer !== "undefined" && value instanceof ArrayBuffer) {
    return true;
  }
  if (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(value)) {
    return true;
  }
  return false;
}
