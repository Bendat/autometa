import { redact } from "@autometa/env";
import { HTTPRequest } from "../http-request";
import { HTTPResponse } from "../http-response";

/**
 * Masking for what the fixture writes or keeps: text, headers, and the request and response an error holds. Every
 * function returns what it was given when nothing in it holds a secret, so an exchange without one is not copied.
 */

const decoder = new TextDecoder("utf-8", { fatal: true });

/** A body's bytes as text, so a secret inside can be found; `undefined` for bytes that are not text. */
export function bytesAsText(value: unknown): string | undefined {
  const bytes =
    value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : ArrayBuffer.isView(value)
        ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
        : undefined;
  if (!bytes) {
    return undefined;
  }
  try {
    return decoder.decode(bytes);
  } catch {
    return undefined;
  }
}

/**
 * A header value with its secrets masked. `Authorization: Basic <base64(user:password)>` is the base64 of the whole
 * pair, so a secret inside it is not the base64 the redactor knows: the credentials are decoded, masked, and shown
 * as text (`Basic bob:‹SERVICE_PASSWORD›`).
 */
export function maskHeaderValue(value: string): string {
  const masked = redact(value);
  const basic = /^(\s*basic\s+)([A-Za-z0-9+/_-]+={0,2})\s*$/i.exec(value);
  if (basic && masked === value) {
    const decoded = Buffer.from(basic[2] ?? "", "base64").toString("utf8");
    const inside = redact(decoded);
    if (inside !== decoded) {
      return `${basic[1] ?? ""}${inside}`;
    }
  }
  return masked;
}

/** Deep enough for any real payload; the cycle guard is what ends a self-referencing one. */
const MAX_DEPTH = 500;

/**
 * A copy of a value with every string in it masked (bytes as text when they hold a secret), or the value itself when
 * nothing in it holds a secret. There is no limit on how deep a secret can sit: a reference back to an object that is
 * still being walked (a cycle) is replaced by `"[Circular]"`, and only an absurd depth (a safety net) ends the walk.
 */
export function maskDeep(value: unknown, ancestors: WeakSet<object> = new WeakSet(), depth = 0): unknown {
  if (typeof value === "string") {
    return redact(value);
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const text = bytesAsText(value);
  if (text !== undefined) {
    const masked = redact(text);
    return masked === text ? value : masked;
  }
  if (ancestors.has(value)) {
    return "[Circular]";
  }
  if (depth > MAX_DEPTH) {
    return "[Too deep to show]";
  }
  const prototype = Object.getPrototypeOf(value);
  const walkable = Array.isArray(value) || prototype === Object.prototype || prototype === null;
  if (!walkable) {
    return value;
  }
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const masked = value.map((inner) => maskDeep(inner, ancestors, depth + 1));
      return masked.some((inner, at) => inner !== value[at]) ? masked : value;
    }
    let copy: Record<string, unknown> | undefined;
    for (const [key, inner] of Object.entries(value)) {
      const masked = maskDeep(inner, ancestors, depth + 1);
      if (masked !== inner) {
        copy ??= { ...(value as Record<string, unknown>) };
        copy[key] = masked;
      }
    }
    return copy ?? value;
  } finally {
    ancestors.delete(value);
  }
}

/** The text of an error message with its secrets masked, as an `HTTPError` shows a cause's message. */
export function maskText(text: string): string {
  return redact(text);
}

/** What an `HTTPError` keeps as `originalError`: an error is masked where it is reported; anything else is masked here. */
export function maskCause(value: unknown): unknown {
  return value instanceof Error ? value : maskDeep(value);
}

const maskHeaders = (headers: Record<string, string>): Record<string, string> => {
  let copy: Record<string, string> | undefined;
  for (const [name, value] of Object.entries(headers)) {
    const masked = typeof value === "string" ? maskHeaderValue(value) : value;
    if (masked !== value) {
      copy ??= { ...headers };
      copy[name] = masked;
    }
  }
  return copy ?? headers;
};

/** The request with its secrets masked (headers, URL parts and body), or the request itself when it holds none. */
export function maskRequest<T>(request: HTTPRequest<T>): HTTPRequest<T> {
  const headers = maskHeaders(request.headers);
  const params = maskDeep(request.params) as HTTPRequest["params"];
  const route = maskDeep(request.route) as string[];
  const baseUrl = request.baseUrl === undefined ? undefined : redact(request.baseUrl);
  const template = request.template === undefined ? undefined : redact(request.template);
  const data = maskDeep(request.data) as T | undefined;
  if (
    headers === request.headers &&
    params === request.params &&
    route === request.route &&
    baseUrl === request.baseUrl &&
    template === request.template &&
    data === request.data
  ) {
    return request;
  }
  const copy = HTTPRequest.derive(request);
  copy.headers = headers;
  copy.params = params;
  copy.route = route;
  copy.baseUrl = baseUrl;
  if (template !== undefined) copy.template = template;
  copy.data = data;
  return copy;
}

/** The response with its secrets masked (headers, body and the request it answers), or the response itself. */
export function maskResponse<T>(response: HTTPResponse<T>): HTTPResponse<T> {
  const headers = maskHeaders(response.headers);
  const data = maskDeep(response.data) as T;
  const request = response.request ? maskRequest(response.request) : response.request;
  if (headers === response.headers && data === response.data && request === response.request) {
    return response;
  }
  const copy = HTTPResponse.fromRaw(response);
  copy.headers = headers;
  copy.data = data;
  copy.request = request;
  return copy;
}
