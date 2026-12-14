import type { HTTPRequest } from "../../http-request";
import type { HTTPTransport } from "../../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../../types";

export interface AxiosRequestConfigLike extends Record<string, unknown> {
  url?: string;
  method?: string;
  headers?: Record<string, string | number | boolean | null | undefined>;
  params?: Record<string, unknown>;
  data?: unknown;
  validateStatus?: (status: number) => boolean;
  signal?: AbortSignal;
  responseType?: "arraybuffer" | "blob" | "document" | "json" | "text" | "stream";
}

export interface AxiosResponseLike<T = unknown> {
  status: number;
  statusText: string;
  data: T;
  headers?: Record<string, string | string[]>;
}

export interface AxiosLike {
  request(config: AxiosRequestConfigLike): Promise<AxiosResponseLike>;
}

export function createAxiosTransport(
  axios: AxiosLike
): HTTPTransport<AxiosRequestConfigLike> {
  if (!axios || typeof axios.request !== "function") {
    throw new Error("Axios transport requires an axios-like client instance.");
  }

  return {
    async send<TRequest, TResponse>(
      request: HTTPRequest<TRequest>,
      options: HTTPAdditionalOptions<AxiosRequestConfigLike> = {}
    ) {
      const {
        headers: optionHeaders,
        streamResponse,
        ...restOptions
      } = options;

      const config: AxiosRequestConfigLike = {
        url: request.fullUrl ?? "",
        method: request.method ?? "GET",
        headers: { ...request.headers },
        data: request.rawBody ? rawBytes(request.data) : request.data,
        validateStatus: () => true,
        // The body as bytes: axios would otherwise guess at JSON itself, turning a text `123` into a number. The client
        // reads the bytes by the response's `Content-Type` (D-163).
        responseType: "arraybuffer",
        ...restOptions,
      };

      if (optionHeaders) {
        config.headers = mergeHeaders(config.headers ?? {}, optionHeaders);
      }

      // `.raw(...)`: axios gives a body with no content type `application/x-www-form-urlencoded` (a string, bytes alike),
      // and with a JSON one it encodes a string again. `false` is axios's way to say "leave the header off".
      if (request.rawBody && !hasHeader(config.headers ?? {}, "content-type")) {
        config.headers = { ...config.headers, "Content-Type": false };
      }

      if (streamResponse) {
        config.responseType = restOptions.responseType ?? "stream";
      }

      const response = await axios.request(config);

      return {
        status: response.status as StatusCode,
        statusText: response.statusText,
        headers: response.headers ?? {},
        data: response.data as TResponse,
      };
    },
  } satisfies HTTPTransport<AxiosRequestConfigLike>;
}

/**
 * A raw body as something axios sends untouched: `Buffer`s and `ArrayBuffer`s it passes through, a string it would encode
 * and a typed array it would reduce to its whole underlying buffer (which can be more than the view). So text becomes its
 * UTF-8 bytes and a view becomes a copy of exactly its bytes.
 */
function rawBytes(data: unknown): unknown {
  if (typeof data === "string") {
    return typeof Buffer !== "undefined" ? Buffer.from(data, "utf8") : new TextEncoder().encode(data).buffer;
  }
  if (ArrayBuffer.isView(data) && !(typeof Buffer !== "undefined" && Buffer.isBuffer(data))) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice().buffer;
  }
  return data;
}

function hasHeader(headers: Record<string, unknown>, name: string) {
  const lower = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === lower && headers[key] !== false);
}

function mergeHeaders(
  base: Record<string, string | number | boolean | null | undefined>,
  overrides: Record<string, string | number | boolean | null | undefined>
) {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined || value === null) {
      continue;
    }
    next[key] = String(value);
  }
  for (const [key, value] of Object.entries(overrides)) {
    // Header names are case-insensitive: a per-call value replaces (or, with null, removes) the inherited one however each is cased.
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
