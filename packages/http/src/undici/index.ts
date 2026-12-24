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

// undici ships CommonJS only: a default import, destructured, is what every ES module loader can read.
import undici, { type Dispatcher } from "undici";

import { createFetchTransport, type FetchLike, type FetchRequestOptions, type FetchResponseLike } from "../fetch-transport";
import type { HTTPTransport } from "../transport";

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
export function undiciFetch(dispatcher: Dispatcher): FetchLike {
  return async (input, init = {}) => {
    const signal = init.signal;
    const method = (init.method ?? "GET").toUpperCase();
    let response: Dispatcher.ResponseData;
    try {
      const body = await bodyOf(init.body);
      response = await dispatcher.request({
        ...splitUrl(input),
        method: method as Dispatcher.HttpMethod,
        headers: headersOf(init.headers),
        ...(body !== undefined ? { body } : {}),
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      // As fetch: an aborted request rejects with the signal's reason; any other failure is "fetch failed", with
      // undici's error, which carries the code, as its cause.
      if (signal?.aborted) throw signal.reason;
      throw fetchFailed(error);
    }
    if (init.redirect === "error" && response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
      response.body.destroy();
      throw fetchFailed(new Error("unexpected redirect"));
    }
    return responseOf(response);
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
 * The error fetch rejects with when a request fails, `TypeError: fetch failed` with the reason as its cause, so the
 * client reads a failure here as it reads one from fetch.
 */
class FetchFailedError extends TypeError {
  constructor(readonly cause: unknown) {
    super("fetch failed");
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

/** What `request()` takes, from what fetch would: text and bytes as they are, the rest as fetch encodes them. */
async function bodyOf(body: unknown): Promise<string | Uint8Array | Readable | undefined> {
  if (body === undefined || body === null) return undefined;
  if (typeof body === "string" || body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof URLSearchParams) return body.toString();
  if (typeof ReadableStream !== "undefined" && body instanceof ReadableStream) {
    return Readable.fromWeb(body);
  }
  // Blob, FormData and the rest: let the platform's Response encode it, as fetch would.
  const encoded = new Response(body as ConstructorParameters<typeof Response>[0]);
  return new Uint8Array(await encoded.arrayBuffer());
}

function responseOf(response: Dispatcher.ResponseData): FetchResponseLike {
  const { headers } = response;
  let web: ReadableStream<Uint8Array> | undefined;
  return {
    status: response.statusCode,
    statusText: STATUS_CODES[response.statusCode] ?? "",
    headers: {
      forEach(callback) {
        for (const [name, value] of Object.entries(headers)) {
          if (value === undefined) continue;
          callback(Array.isArray(value) ? value.join(", ") : value, name);
        }
      },
    },
    arrayBuffer: () => response.body.arrayBuffer(),
    text: () => response.body.text(),
    // A web stream, as fetch gives: what a streamed response hands on, and what a redirect's body is cancelled by.
    get body() {
      web ??= Readable.toWeb(response.body) as unknown as ReadableStream<Uint8Array>;
      return web;
    },
  };
}
