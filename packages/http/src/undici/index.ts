/**
 * `@autometa/http/undici`: an `HTTPTransport` over undici's `request()` on keep-alive connections (D-210). It is the
 * fetch transport with undici underneath: redirects, masking, the ledger and the request guard behave the same, and
 * a failed connection rejects as `fetch` does (`TypeError: fetch failed`, the cause carrying the code), so a
 * transport error reads the same on either. Performance mode uses it by default: it takes about half the CPU a
 * request that `fetch` does (Q-201).
 *
 * `undici` is an optional peer dependency of `@autometa/http`: install it to use this subpath.
 */
import { Readable } from "node:stream";
import { ReadableStream } from "node:stream/web";
import { STATUS_CODES } from "node:http";
import { arrayBuffer } from "node:stream/consumers";

// undici ships CommonJS only: a default import, destructured, is what every ES module loader can read.
import undici, { type Dispatcher } from "undici";

import { createFetchTransport, type FetchLike, type FetchRequestOptions, type FetchResponseLike } from "../fetch-transport";
import { REDIRECT_STATUSES } from "../redirects";
import type { HTTPTransport } from "../transport";
import { codingsOf, decoded } from "./decode";

export interface UndiciTransportOptions {
  /** Connections kept open to each origin. Default: undici's (no limit). */
  readonly connections?: number;
  /** Your own dispatcher in place of the transport's `Agent`; closing the transport then leaves it open. */
  readonly dispatcher?: Dispatcher;
}

export interface UndiciTransport extends HTTPTransport<FetchRequestOptions> {
  /** Closes the transport's connections, once what is in flight has finished. */
  close(): Promise<void>;
}

/** The fetch-shaped call the fetch transport makes, sent with `request()`. */
/** The statuses fetch gives no body, whatever the server sent. */
const NULL_BODY_STATUSES: ReadonlySet<number> = new Set([101, 103, 204, 205, 304]);

/** A body is drained when it is at most this big, and destroyed when it is bigger. */
const DRAIN_LIMIT = 64 * 1024;
/** And when it has not ended by then. */
const DRAIN_TIMEOUT_MS = 1000;

/**
 * Lets go of a body the transport does not hand to the caller: a null-body status's, a HEAD's, a refused redirect's, one
 * whose coding fails the request. Every such body goes through here, so none holds its connection. A small one is read
 * to its end, which keeps the connection for the next request; one that is bigger, or has not ended in a second, is
 * destroyed, which closes it. The abort error a destroyed body emits is listened for, or it would be thrown out of the
 * process.
 */
function release(body: Dispatcher.ResponseData["body"]): void {
  body.on("error", () => undefined);
  body.dump({ limit: DRAIN_LIMIT, signal: AbortSignal.timeout(DRAIN_TIMEOUT_MS) }).catch(() => undefined);
}

export function undiciFetch(dispatcher: Dispatcher): FetchLike {
  return async (input, init = {}) => {
    const signal = init.signal;
    const method = (init.method ?? "GET").toUpperCase();
    let response: Dispatcher.ResponseData;
    try {
      const { body, type } = await bodyOf(init.body);
      const headers = headersOf(init.headers);
      if (type !== undefined && !Object.keys(headers).some((name) => name.toLowerCase() === "content-type")) {
        headers["content-type"] = type;
      }
      response = await dispatcher.request({
        ...splitUrl(input),
        method: method as Dispatcher.HttpMethod,
        headers,
        ...(body !== undefined ? { body } : {}),
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      // As fetch: an aborted request rejects with the signal's reason; any other failure is "fetch failed", with
      // undici's error, which carries the code, as its cause.
      if (signal?.aborted) throw signal.reason;
      throw fetchFailed(error);
    }
    // As fetch: only a redirect status is one (a 300 or a 304 with a Location is answered as it is).
    if (init.redirect === "error" && REDIRECT_STATUSES.has(response.statusCode) && response.headers.location) {
      release(response.body);
      throw fetchFailed(new Error("unexpected redirect"));
    }
    // As fetch: a response that can have no body has none, whatever the server sent.
    if (method === "HEAD" || method === "CONNECT" || NULL_BODY_STATUSES.has(response.statusCode)) {
      release(response.body);
      return emptyResponseOf(response);
    }
    let codings: readonly string[];
    try {
      codings = codingsOf(response.headers["content-encoding"]);
    } catch (error) {
      release(response.body);
      throw fetchFailed(error);
    }
    return responseOf(response, codings, signal);
  };
}

/** The transport, on an `Agent` that keeps a pool of connections to each origin. */
export function createUndiciTransport(options: UndiciTransportOptions = {}): UndiciTransport {
  const owned = options.dispatcher === undefined;
  const dispatcher = options.dispatcher ?? new undici.Agent(options.connections !== undefined ? { connections: options.connections } : {});
  const transport = createFetchTransport(undiciFetch(dispatcher));
  return {
    send: (request, sendOptions) => transport.send(request, sendOptions),
    close: async () => {
      if (owned) await dispatcher.close();
    },
  };
}

/**
 * The error fetch rejects with, `TypeError: fetch failed` for a request and `TypeError: terminated` for a body, with
 * the reason as its cause, so the client reads a failure here as it reads one from fetch.
 */
class FetchFailedError extends TypeError {
  constructor(
    readonly cause: unknown,
    message = "fetch failed"
  ) {
    super(message);
  }
}

const fetchFailed = (cause: unknown): TypeError => new FetchFailedError(cause);

const splitUrl = (input: string): { origin: string; path: string } => {
  const url = new URL(input);
  return { origin: url.origin, path: `${url.pathname}${url.search}` };
};

const headersOf = (headers: FetchRequestOptions["headers"]): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (value !== null && value !== undefined) out[name] = String(value);
  }
  return out;
};

interface EncodedBody {
  readonly body?: string | Uint8Array | Readable;
  /** The content type fetch would give this body, when it gives one. */
  readonly type?: string | undefined;
}

const isAsyncIterable = (value: unknown): value is AsyncIterable<Uint8Array | string> =>
  typeof value === "object" && value !== null && typeof (value as Partial<AsyncIterable<unknown>>)[Symbol.asyncIterator] === "function";

/** What `request()` takes, from what fetch would: text and bytes as they are, the rest as fetch encodes them. */
async function bodyOf(body: unknown): Promise<EncodedBody> {
  if (body === undefined || body === null) return {};
  if (typeof body === "string") return { body, type: "text/plain;charset=UTF-8" };
  if (body instanceof Uint8Array) return { body };
  if (body instanceof ArrayBuffer) return { body: new Uint8Array(body) };
  if (ArrayBuffer.isView(body)) return { body: new Uint8Array(body.buffer, body.byteOffset, body.byteLength) };
  if (body instanceof URLSearchParams) return { body: body.toString(), type: "application/x-www-form-urlencoded;charset=UTF-8" };
  if (typeof ReadableStream !== "undefined" && body instanceof ReadableStream) {
    return { body: Readable.fromWeb(body) };
  }
  // A stream or async iterable is sent as it comes, as fetch sends it: buffered first, a large upload would sit whole in
  // memory, and a source that stalls would hold the request where neither its timeout nor its signal reaches it.
  if (body instanceof Readable) return { body };
  if (isAsyncIterable(body)) return { body: Readable.from(body, { objectMode: false }) };
  // Blob, FormData and the rest: let the platform's Response encode it, as fetch would. A FormData's boundary is only
  // in the type the Response generates.
  const encoded = new Response(body as ConstructorParameters<typeof Response>[0]);
  return {
    body: new Uint8Array(await encoded.arrayBuffer()),
    type: encoded.headers.get("content-type") ?? undefined,
  };
}

/** The response's headers as the client reads them, a list joined with commas. */
const headersView = (headers: Dispatcher.ResponseData["headers"]): FetchResponseLike["headers"] => ({
  forEach(callback) {
    for (const [name, value] of Object.entries(headers)) {
      if (value === undefined) continue;
      callback(Array.isArray(value) ? value.join(", ") : value, name);
    }
  },
});

/** The status and headers of a response with no body, as fetch gives one: empty to read, and no stream. */
function emptyResponseOf(response: Dispatcher.ResponseData): FetchResponseLike {
  return {
    status: response.statusCode,
    statusText: STATUS_CODES[response.statusCode] ?? "",
    headers: headersView(response.headers),
    arrayBuffer: async () => new ArrayBuffer(0),
    text: async () => "",
    body: null,
  };
}

function responseOf(
  response: Dispatcher.ResponseData,
  codings: readonly string[],
  signal: AbortSignal | undefined
): FetchResponseLike {
  // The content-encoding and content-length headers stay as the server sent them, as fetch leaves them.
  const { headers } = response;
  let stream: Readable | undefined;
  const source = (): Readable => (stream ??= decoded(response.body, codings));
  let web: ReadableStream<Uint8Array> | undefined;
  const read = async (): Promise<ArrayBuffer> => {
    if (codings.length === 0) return response.body.arrayBuffer();
    try {
      return await arrayBuffer(source());
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      throw new FetchFailedError(error, "terminated");
    }
  };
  return {
    status: response.statusCode,
    statusText: STATUS_CODES[response.statusCode] ?? "",
    headers: headersView(headers),
    arrayBuffer: read,
    text: async () => (codings.length === 0 ? response.body.text() : new TextDecoder().decode(await read())),
    // A web stream, as fetch gives: what a streamed response hands on, and what a redirect's body is cancelled by.
    get body() {
      web ??= Readable.toWeb(source()) as unknown as ReadableStream<Uint8Array>;
      return web;
    },
  };
}
