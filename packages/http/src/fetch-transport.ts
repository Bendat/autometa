import { HTTPBuilderError } from "./builder-errors";
import type { HTTPRequest } from "./http-request";
import { CREDENTIAL_HEADER_NAMES, maskingFor } from "./masking";
import { guardRequest } from "./request-guard";
import { MAX_REDIRECTS, REDIRECT_STATUSES, redirectMode, type RedirectHop, type RedirectMode } from "./redirects";
import type { HTTPTransport } from "./transport";
import type { HTTPAdditionalOptions, StatusCode } from "./types";

/** The options the fetch transport hands to `fetch`, plus any other `fetch` option. */
export interface FetchRequestOptions extends Record<string, unknown> {
  /**
   * Headers laid over the request's own; a `null` or `undefined` value removes one.
   *
   * Default: none.
   */
  headers?: Record<string, string | number | boolean | null | undefined>;
  /**
   * A body to send instead of the request's data.
   *
   * Default: built from the request's data.
   */
  body?: unknown;
  /**
   * Passed to `fetch`; the transport overwrites it with the request's method.
   *
   * Default: the request's method, or `GET`.
   */
  method?: string;
  /**
   * Aborts the request.
   *
   * Default: none.
   */
  signal?: AbortSignal;
  /**
   * Leaves the body as the raw stream.
   *
   * Default: `false`, the body is read as bytes.
   */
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

/** The part of `fetch` the transport needs, so another implementation can stand in. */
export type FetchLike = (
  input: string,
  init?: FetchRequestOptions
) => Promise<FetchResponseLike>;

/**
 * The default transport, over `fetch`. It follows redirects itself (at most 10), recording each hop, and drops
 * credential and masked headers on a hop to another origin. Throws when there is no `fetch` to use.
 *
 * @example
 * ```ts
 * import { HTTP, createFetchTransport } from "@autometa/http";
 *
 * const cafe = HTTP.create({ transport: createFetchTransport(), baseUrl: "https://cafe.test" });
 * ```
 */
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
        redirects: redirectsOption,
        ...restOptions
      } = options;
      const headers = mergeHeaders(request.headers, optionHeaders);

      const body = optionBody ?? createBody(request, headers);

      // `redirects` is Autometa's option: the transport follows hops itself so each one can be recorded. A raw fetch
      // `redirect: "manual"` means the same thing, and `redirect: "error"` is left to fetch.
      const rawRedirect = restOptions.redirect;
      const mode: RedirectMode =
        redirectsOption !== undefined ? redirectMode(redirectsOption) : rawRedirect === "manual" ? "manual" : "follow";
      const handOver = rawRedirect === "error" ? "error" : "manual";

      const fetchOptions: FetchRequestOptions = {
        ...restOptions,
        method: request.method ?? "GET",
        headers,
        body,
        redirect: handOver,
      };

      if (optionSignal !== undefined) {
        fetchOptions.signal = optionSignal;
      }

      const first = request.fullUrl ?? "";
      const hops: RedirectHop[] = [];
      let response = await fetchImpl(first, fetchOptions);
      let url = first;
      while (mode === "follow" && handOver === "manual" && REDIRECT_STATUSES.has(response.status)) {
        const location = headerOf(response.headers, "location");
        if (location === undefined) {
          break;
        }
        const hop: RedirectHop = { status: response.status, url, location };
        // Before anything below can give up, so that no hop's body is left open.
        await discard(response);
        if (hops.length >= MAX_REDIRECTS) {
          throw tooManyRedirects([...hops, hop]);
        }
        const target = redirectTarget(location, url, [...hops, hop]);
        hops.push(hop);
        next(fetchOptions, response.status, url, target, request);
        url = target;
        // A hop goes wherever the server said: a load refuses an origin it does not list before anything is sent there.
        guardRequest(() => target, String(fetchOptions.method), first);
        response = await fetchImpl(url, fetchOptions);
      }

      const data = streamResponse ? response.body ?? null : await readBody(response);
      return {
        status: response.status as StatusCode,
        statusText: response.statusText,
        headers: headersToRecord(response.headers),
        data: data as TResponse,
        ...(hops.length > 0 ? { redirects: hops } : {}),
      };
    },
  } satisfies HTTPTransport<FetchRequestOptions>;
}

/** The headers fetch drops from the request when a hop no longer has its body. */
const BODY_HEADERS = ["content-encoding", "content-language", "content-location", "content-type", "content-length"];

/**
 * The options for the request after a redirect, as fetch makes them: a 303 (and a 301 or 302 for a POST) becomes a GET
 * without a body, a 307 and 308 keep the method and the body; headers that carry a credential are dropped when the hop leaves
 * the origin, and so is any header the request masks by name (a credential the client was told about).
 */
function next(options: FetchRequestOptions, status: number, from: string, to: string, request: HTTPRequest<unknown>): void {
  const method = (options.method ?? "GET").toUpperCase();
  const headers = { ...(options.headers as Record<string, string>) };
  const becomesGet = status === 303 ? method !== "GET" && method !== "HEAD" : (status === 301 || status === 302) && method === "POST";
  if (becomesGet) {
    options.method = "GET";
    options.body = undefined;
    for (const name of Object.keys(headers)) {
      if (BODY_HEADERS.includes(name.toLowerCase())) {
        delete headers[name];
      }
    }
  } else if (options.body !== undefined && !isReplayable(options.body)) {
    throw new HTTPBuilderError(
      "AM4113",
      `The request body cannot be sent again for the ${status} redirect to ${elide(to)}, because it is a one-shot stream that was already read. ` +
        `Send the body as a string, bytes, Blob or FormData, or set redirects to "manual" and follow the redirect yourself.`
    );
  }
  if (origin(from) !== origin(to)) {
    const credentials = new Set([...CREDENTIAL_HEADER_NAMES, ...maskingFor(request).maskedHeaders(Object.keys(headers)).map((name) => name.toLowerCase())]);
    for (const name of Object.keys(headers)) {
      if (credentials.has(name.toLowerCase())) {
        delete headers[name];
      }
    }
  }
  options.headers = headers;
}

const origin = (url: string): string => {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
};

/**
 * Whether a body can be sent again for a 307 or 308, as `fetch` does: text, bytes, `URLSearchParams`, `Blob` and `FormData`
 * are held in full. A one-shot stream (a `ReadableStream`, an async iterable) is gone once it was read.
 */
const isReplayable = (body: unknown): boolean =>
  typeof body === "string" ||
  body instanceof ArrayBuffer ||
  ArrayBuffer.isView(body) ||
  (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) ||
  (typeof Blob !== "undefined" && body instanceof Blob) ||
  (typeof FormData !== "undefined" && body instanceof FormData);

/** A response header by name, however the server cased it. */
function headerOf(headers: HeadersLike, name: string): string | undefined {
  let found: string | undefined;
  headers.forEach((value, key) => {
    if (found === undefined && key.toLowerCase() === name) {
      found = value;
    }
  });
  return found;
}

/** The URL a `Location` names, resolved against the URL that was asked; only http and https are followed. */
function redirectTarget(location: string, from: string, chain: readonly RedirectHop[]): string {
  let target: URL;
  try {
    target = new URL(location, from);
  } catch {
    throw new HTTPBuilderError(
      "AM4113",
      `A redirect names a Location that is not a URL: "${elide(location)}". The chain: ${describeChain(chain)}.`
    );
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    throw new HTTPBuilderError(
      "AM4113",
      `A redirect names a ${target.protocol} URL, and only http and https are followed: ${elide(location)}. The chain: ${describeChain(chain)}.`
    );
  }
  return target.href;
}

/** A URL without its query string or fragment, which may hold a credential: the chain in a message names paths only. */
const elide = (url: string): string => {
  const at = url.search(/[?#]/);
  return at === -1 ? url : `${url.slice(0, at)}${url[at] === "?" ? "?…" : "#…"}`;
};

const describeChain = (hops: readonly RedirectHop[]): string =>
  hops.map((hop) => `${hop.status} ${elide(hop.url)}`).join(" → ");

function tooManyRedirects(chain: readonly RedirectHop[]): HTTPBuilderError {
  return new HTTPBuilderError(
    "AM4113",
    `The request was redirected more than ${MAX_REDIRECTS} times without reaching a response, which is a loop or a chain that is too long. ` +
      `The chain: ${describeChain(chain)} → ${elide(chain[chain.length - 1]?.location ?? "")}. ` +
      `Set redirects to "manual" to see the first redirect instead of following it.`
  );
}

/**
 * Lets go of the body of a hop, so its connection is free. The body is cancelled and never read: a redirect that streams its
 * body, or never ends it, must not hold up the request it redirects. A response with no stream (a stand-in for `fetch`) is
 * read, which is what it can do. Whatever goes wrong changes nothing: nothing of a redirect's body is used.
 */
async function discard(response: FetchResponseLike): Promise<void> {
  try {
    const body = response.body as { cancel?: () => Promise<unknown> } | null | undefined;
    if (body !== null && body !== undefined && typeof body.cancel === "function") {
      await body.cancel();
    } else if (typeof response.arrayBuffer === "function") {
      await response.arrayBuffer();
    } else {
      await response.text?.();
    }
  } catch {
    // Nothing of a redirect's body is used.
  }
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

function isBodyInit(value: unknown): value is string | ArrayBuffer | ArrayBufferView | URLSearchParams | Blob | FormData {
  if (typeof value === "string") {
    return true;
  }
  // These are sent as they are (JSON would turn each into `{}`): fetch sets the content type of a Blob, a FormData
  // (with its boundary) and a URLSearchParams itself.
  if (
    (typeof URLSearchParams !== "undefined" && value instanceof URLSearchParams) ||
    (typeof Blob !== "undefined" && value instanceof Blob) ||
    (typeof FormData !== "undefined" && value instanceof FormData)
  ) {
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
