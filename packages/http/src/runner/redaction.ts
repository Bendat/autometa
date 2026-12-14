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

/** What shows for a credential header's value that is no secret the env declares. */
const UNNAMED_MASK = "‹masked›";

/** The text of a header value with the secrets the env declares masked, and nothing else. */
function maskRegistered(value: string): string {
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

const WHOLE_MASK = /^‹[^›]*›$/;

/** A credential as shown: the name of the declared secret it is, or `‹masked›` (also when a secret is only a part of it). */
function maskCredential(value: string): string {
  const masked = redact(value).trim();
  return masked === "" || WHOLE_MASK.test(masked) ? masked : UNNAMED_MASK;
}

/** `Bearer ‹BARISTA_TOKEN›`, `Bearer ‹masked›`: the scheme stays, so a failure says what kind of credential it was. */
function maskAuthorization(value: string): string {
  const shown = maskRegistered(value);
  const parts = /^\s*(\S+)\s+(\S[\s\S]*)$/.exec(shown);
  if (!parts) {
    return maskCredential(value);
  }
  const [, scheme = "", credentials = ""] = parts;
  // `Basic bob:‹SERVICE_PASSWORD›`: the credentials were decoded and a secret in them masked, so the secret's name shows.
  const decodedWithSecret = /^basic$/i.test(scheme) && shown !== value && /‹[^›]+›/.test(credentials);
  return `${scheme} ${decodedWithSecret ? credentials : maskCredential(credentials)}`;
}

/** `name=‹masked›`: a cookie's name shows and its value does not. Anything after the first `;` of a `Set-Cookie` (`Path=/`) stays. */
function maskCookie(cookie: string, attributes: boolean): string {
  const [pair = "", ...rest] = cookie.split(";");
  const at = pair.indexOf("=");
  const masked = at === -1 ? pair : `${pair.slice(0, at + 1)}${maskCredential(pair.slice(at + 1))}`;
  return [masked, ...(attributes ? rest.map((attribute) => attribute.trim()) : [])].join("; ");
}

/** A `Cookie` header is pairs joined by `;`. */
const maskCookieHeader = (value: string): string => value.split(";").map((pair) => maskCookie(pair.trim(), false)).join("; ");

/** `Set-Cookie` values joined by a comma that is followed by `name=` (an `Expires` date has a comma and no `=`). */
const maskSetCookieHeader = (value: string): string =>
  value
    .split(/,(?=\s*[^;,\s=]+=)/)
    .map((cookie) => maskCookie(cookie.trim(), true))
    .join(", ");

/**
 * A header's value as it is shown. A header that carries a credential (`authorization`, `proxy-authorization`, `cookie`,
 * `set-cookie`, `x-api-key` and `api-key`, whatever the case of its name) is masked by its name, so a token no env declares
 * does not reach a failure's text, the `capture` attachment or a report: `Bearer ‹masked›`, `session=‹masked›`. A secret the
 * env declares shows as its own name wherever it is (`Bearer ‹BARISTA_TOKEN›`); to mask another header, register its value
 * with `registerSecrets`. `Authorization: Basic <base64(user:password)>` is the base64 of the whole pair, so a secret inside
 * it is not the base64 the redactor knows: the credentials are decoded, masked, and shown as text
 * (`Basic bob:‹SERVICE_PASSWORD›`).
 */
export function maskHeaderValue(name: string, value: string): string {
  switch (name.trim().toLowerCase()) {
    case "authorization":
    case "proxy-authorization":
      return maskAuthorization(value);
    // A declared secret is masked in the whole value first, so one in a cookie's name or in an attribute (`Path=/<secret>`),
    // or one that holds a `;`, is named as it was before the values were masked by name.
    case "cookie":
      return maskCookieHeader(redact(value));
    case "set-cookie":
      return maskSetCookieHeader(redact(value));
    case "x-api-key":
    case "api-key":
      return maskCredential(value);
    default:
      return maskRegistered(value);
  }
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
    const masked = typeof value === "string" ? maskHeaderValue(name, value) : value;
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
