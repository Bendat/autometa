import { redact } from "@autometa/env";
import { HTTPRequest } from "../http-request";
import { HTTPResponse } from "../http-response";
import {
  MASK,
  Masking,
  maskJsonFields,
  maskJsonText,
  maskQueryText,
  URL_HEADER_NAMES,
  maskUrlHeader,
  maskingFor,
} from "../masking";
import type { RedirectHop } from "../redirects";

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
const UNNAMED_MASK = MASK;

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
 * `set-cookie`, `x-api-key` and `api-key`, whatever the case of its name) is masked by its name, and so is any header a
 * `mask` names (the client's, the request's or the config's `reporting.mask`): a token no env declares does not reach a
 * failure's text, the `capture` attachment or a report: `Bearer ‹masked›`, `session=‹masked›`. A secret the env declares
 * shows as its own name wherever it is (`Bearer ‹BARISTA_TOKEN›`), also in a header a `reveal` shows. A header the masks
 * do not name is masked by value only. `Authorization: Basic <base64(user:password)>` is the base64 of the whole pair, so a
 * secret inside it is not the base64 the redactor knows: the credentials are decoded, masked, and shown as text
 * (`Basic bob:‹SERVICE_PASSWORD›`).
 *
 * `masking` is what applies to the request the header belongs to; without it, the built-in names and the config's.
 */
export function maskHeaderValue(name: string, value: string, masking: Masking = maskingFor(undefined)): string {
  if (masking.header(name) !== "masked") {
    // A header that carries a URL (a redirect's `Location`) has its query masked like any recorded URL.
    return URL_HEADER_NAMES.has(name.trim().toLowerCase()) ? maskRegistered(maskUrlHeader(name, value, masking)) : maskRegistered(value);
  }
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
    default:
      return maskCredential(value);
  }
}

/** A URL, or text that holds one, with its declared secrets masked and the value of every query parameter the masks name. */
export function maskUrl(text: string, masking: Masking = maskingFor(undefined)): string {
  return maskQueryText(redact(text), masking);
}

/**
 * A body with the fields the masks name replaced (JSON as a value, or as text or bytes that parse), and then every declared
 * secret in what is left. A copy: the body the test receives is never changed.
 */
export function maskBody(value: unknown, masking: Masking): unknown {
  return maskDeep(maskBodyFields(value, masking));
}

/**
 * A body with only the fields the masks name replaced: for a rendering that masks declared secrets in the text it writes
 * (a failure, a capture), which keeps what it shows of a value that is not JSON as it was.
 */
export function maskBodyFields(value: unknown, masking: Masking): unknown {
  if (!masking.hasFields || value === undefined || value === null) {
    return value;
  }
  if (typeof value === "string") {
    return maskJsonText(value, masking);
  }
  const text = bytesAsText(value);
  if (text !== undefined) {
    const masked = maskJsonText(text, masking);
    return masked === text ? value : masked;
  }
  return maskJsonFields(value, masking);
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
  return maskUrl(text);
}

/** What an `HTTPError` keeps as `originalError`: an error is masked where it is reported; anything else is masked here. */
export function maskCause(value: unknown): unknown {
  return value instanceof Error ? value : maskDeep(value);
}

const maskHeaders = (headers: Record<string, string>, masking: Masking): Record<string, string> => {
  let copy: Record<string, string> | undefined;
  for (const [name, value] of Object.entries(headers)) {
    const masked = typeof value === "string" ? maskHeaderValue(name, value, masking) : value;
    if (masked !== value) {
      copy ??= { ...headers };
      copy[name] = masked;
    }
  }
  return copy ?? headers;
};

/** The query parameters of a request with the value of each one a mask names replaced; the parameters themselves when none is. */
const maskParams = (params: HTTPRequest["params"], masking: Masking): HTTPRequest["params"] => {
  let copy: HTTPRequest["params"] | undefined;
  for (const name of Object.keys(params)) {
    if (masking.query(name) === "masked") {
      copy ??= { ...params };
      copy[name] = MASK;
    }
  }
  return copy ?? params;
};

/** The request with its secrets masked (headers, URL parts and body), or the request itself when it holds none. */
export function maskRequest<T>(request: HTTPRequest<T>): HTTPRequest<T> {
  const masking = maskingFor(request);
  const headers = maskHeaders(request.headers, masking);
  const named = maskParams(request.params, masking);
  const params = maskDeep(named) as HTTPRequest["params"];
  const route = maskDeep(request.route.map((segment) => maskQueryText(String(segment), masking))) as string[];
  const baseUrl = request.baseUrl === undefined ? undefined : maskUrl(request.baseUrl, masking);
  const template = request.template === undefined ? undefined : redact(request.template);
  const data = maskBody(request.data, masking) as T | undefined;
  const sameRoute = route.length === request.route.length && route.every((segment, at) => segment === request.route[at]);
  if (
    headers === request.headers &&
    params === request.params &&
    sameRoute &&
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
  if (named !== request.params || !sameRoute || baseUrl !== request.baseUrl) {
    // The masked parameters would be percent-encoded in the URL (`%E2%80%B9masked%E2%80%BA`): the URL this copy shows is the
    // real one with its secrets and masked values written as text.
    Object.defineProperty(copy, "fullUrl", { get: () => maskUrl(request.fullUrl, masking), configurable: true });
  }
  return copy;
}

const maskHops = (hops: readonly RedirectHop[], masking: Masking): readonly RedirectHop[] => {
  let changed = false;
  const masked = hops.map((hop) => {
    const url = maskUrl(hop.url, masking);
    const location = hop.location === undefined ? undefined : maskUrl(hop.location, masking);
    if (url === hop.url && location === hop.location) {
      return hop;
    }
    changed = true;
    return { status: hop.status, url, ...(location !== undefined ? { location } : {}) };
  });
  return changed ? masked : hops;
};

/** The response with its secrets masked (headers, body, redirects and the request it answers), or the response itself. */
export function maskResponse<T>(response: HTTPResponse<T>): HTTPResponse<T> {
  const masking = maskingFor(response.request);
  const headers = maskHeaders(response.headers, masking);
  const data = maskBody(response.data, masking) as T;
  const redirects = maskHops(response.redirects ?? [], masking);
  const request = response.request ? maskRequest(response.request) : response.request;
  if (headers === response.headers && data === response.data && request === response.request && redirects === response.redirects) {
    return response;
  }
  const copy = HTTPResponse.fromRaw(response);
  copy.headers = headers;
  copy.data = data;
  copy.request = request;
  copy.redirects = redirects;
  return copy;
}
