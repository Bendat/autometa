import { decodeHeaderValue } from "../envelopes/cloud-events";
import { fromBase64 } from "../envelopes/payload";
import {
  MASK,
  Masking,
  maskJsonFields,
  maskJsonText,
  maskQueryText,
  URL_HEADER_NAMES,
  maskUrlHeader,
  maskingFor,
  withoutUserinfo,
} from "../masking";
import { redact, redactBytes } from "./value-redaction";

/**
 * Masking for what is written or kept: text, headers, and the request and response an error holds. Every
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

/** The fields of a `URLSearchParams` or `FormData` body, in order; `undefined` for anything else. */
export function formFields(value: unknown): [string, unknown][] | undefined {
  const form =
    (typeof URLSearchParams !== "undefined" && value instanceof URLSearchParams) ||
    (typeof FormData !== "undefined" && value instanceof FormData);
  if (!form) {
    return undefined;
  }
  const fields: [string, unknown][] = [];
  (value as { forEach(each: (value: unknown, name: string) => void): void }).forEach((field, name) => fields.push([name, field]));
  return fields;
}

/** A form with the declared secrets in its names and text values masked, or the form itself when it holds none. */
function maskForm(form: object, fields: readonly [string, unknown][]): object {
  const masked = fields.map(([name, value]): [string, unknown] => [redact(name), typeof value === "string" ? redact(value) : value]);
  if (masked.every(([name, value], at) => name === fields[at]?.[0] && value === fields[at]?.[1])) {
    return form;
  }
  const copy = form instanceof URLSearchParams ? new URLSearchParams() : new FormData();
  for (const [name, value] of masked) {
    copy.append(name, value as string);
  }
  return copy;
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
    // A CloudEvent's header is percent-encoded (by its binding), so a secret in it is looked for in what it decodes to.
    const attribute = name.trim().toLowerCase().startsWith("ce-") && value.includes("%") ? decodeHeaderValue(value) : value;
    if (attribute !== value && redact(attribute) !== attribute) {
      return redact(attribute);
    }
    // A header that carries a URL (a redirect's `Location`) has its query masked like any recorded URL.
    return URL_HEADER_NAMES.has(name.trim().toLowerCase()) ? withoutUserinfo(maskRegistered(maskUrlHeader(name, value, masking))) : maskRegistered(value);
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

/**
 * A URL, or text that holds one, with its declared secrets masked, the value of every query parameter the masks name, and
 * no `user:pass@`.
 */
export function maskUrl(text: string, masking: Masking = maskingFor(undefined)): string {
  return withoutUserinfo(maskQueryText(redact(text), masking));
}

/**
 * A body with the fields the masks name replaced (JSON as a value, or as text or bytes that parse), and then every declared
 * secret in what is left. A copy: the body the test receives is never changed.
 */
export function maskBody(value: unknown, masking: Masking): unknown {
  return maskDeep(maskBodyFields(value, masking));
}

/**
 * A body with the fields the masks name replaced, and what an envelope holds as base64 masked inside it: for a rendering
 * that masks declared secrets in the text it writes (a failure, a capture), which keeps what it shows of a value that is
 * not JSON as it was.
 */
export function maskBodyFields(value: unknown, masking: Masking): unknown {
  return maskEncodedData(maskNamedFields(value, masking), masking);
}

function maskNamedFields(value: unknown, masking: Masking): unknown {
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

/** The members the shipped envelopes hold base64 under: a Pub/Sub message's `data`, a CloudEvent's `data_base64`. */
export const ENCODED_MEMBERS: ReadonlySet<string> = new Set(["data", "data_base64"]);

/**
 * A body with what its `data` and `data_base64` members hold as base64 masked inside them and written as base64 again:
 * the redactor knows a secret's own base64, and not the base64 of a text that holds it, and a mask names fields of the
 * decoded JSON. The body itself when there is nothing to mask. A JSON body given as text or bytes is read the same way.
 */
function maskEncodedData(value: unknown, masking: Masking): unknown {
  const text = typeof value === "string" ? value : bytesAsText(value);
  if (text === undefined) {
    return walkEncoded(value, masking, new WeakSet(), 0);
  }
  const start = text.trimStart()[0];
  if (start !== "{" && start !== "[") {
    return value;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    const masked = walkEncoded(parsed, masking, new WeakSet(), 0);
    return masked === parsed ? value : JSON.stringify(masked);
  } catch {
    return value;
  }
}

/** The base64 of what `encoded` decodes to, masked; `encoded` itself when it is not base64 or holds nothing to mask. */
export function maskEncoded(encoded: string, masking: Masking): string {
  // A secret's own base64 is known to the redactor: its name says more than the base64 of its name.
  const named = redact(encoded);
  if (WHOLE_MASK.test(named)) {
    return named;
  }
  const bytes = fromBase64(encoded);
  if (bytes === undefined) {
    return encoded;
  }
  const text = bytesAsText(bytes);
  if (text === undefined) {
    const masked = redactBytes(bytes);
    return masked === bytes ? encoded : Buffer.from(masked).toString("base64");
  }
  // Nested envelopes: the data of a delivery may be a delivery with data of its own.
  const masked = redact(maskEncodedData(maskJsonText(text, masking), masking) as string);
  return masked === text ? encoded : Buffer.from(masked, "utf8").toString("base64");
}

function walkEncoded(value: unknown, masking: Masking, ancestors: WeakSet<object>, depth: number): unknown {
  if (typeof value !== "object" || value === null || ancestors.has(value) || depth > MAX_DEPTH) {
    return value;
  }
  const prototype = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) {
    return value;
  }
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const masked = value.map((inner) => walkEncoded(inner, masking, ancestors, depth + 1));
      return masked.some((inner, at) => inner !== value[at]) ? masked : value;
    }
    let copy: Record<string, unknown> | undefined;
    for (const [key, inner] of Object.entries(value)) {
      const masked =
        typeof inner === "string" && ENCODED_MEMBERS.has(key) ? maskEncoded(inner, masking) : walkEncoded(inner, masking, ancestors, depth + 1);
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
  const fields = formFields(value);
  if (fields) {
    return maskForm(value, fields);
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
