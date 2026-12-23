import { HTTPRequest } from "../http-request";
import { HTTPResponse } from "../http-response";
import { fromBase64 } from "../envelopes/payload";
import { MASK, maskedQueryValues, maskingFor, type Masking } from "../masking";
import { maskRequest, maskResponse, sentForm } from "./exchange";
import { ENCODED_MEMBERS, bytesAsText, formFields, maskBodyFields, maskUrl } from "./redaction";
import { isBlob, withoutUnreadable } from "./unreadable";

/**
 * What an `HTTPError` holds. An error is logged, printed and serialised by code that knows nothing of secrets, so
 * everything on one is masked as it is built: the message, the request, the response and the cause, with or without the
 * `@autometa/env` redactor. There is no way back to the raw values from the error.
 */

/** What stands for a part of a cause that holds a secret in a form that cannot be rewritten. */
const WITHHELD = "‹withheld: it holds a masked value›";

/** The shortest value looked for elsewhere: a shorter one would blank ordinary words. */
const MIN_HIDDEN_LENGTH = 4;

/** How far a cause is read before it counts as unreadable, and so as holding a secret. */
const MAX_DEPTH = 50;
const MAX_NODES = 100_000;

/** The request with a body that cannot be read described in its place, so it holds no way to the content. */
function readableRequest<T>(request: HTTPRequest<T>, found?: Set<object>): HTTPRequest<T> {
  const data = withoutUnreadable(request.data, found);
  if (data === request.data) return request;
  const copy = HTTPRequest.derive(request);
  copy.data = data as T;
  return copy;
}

/** The same for a response and the request it answers. */
function readableResponse(response: HTTPResponse<unknown>, found?: Set<object>): HTTPResponse<unknown> {
  const data = withoutUnreadable(response.data, found);
  const request = response.request && readableRequest(response.request, found);
  if (data === response.data && request === response.request) return response;
  const copy = HTTPResponse.fromRaw(response);
  copy.data = data;
  copy.request = request;
  return copy;
}

/** The request as an error holds it; an empty one when masking it fails, so nothing unmasked shows. */
export function heldRequest<T>(request: HTTPRequest<T>): HTTPRequest<T> {
  try {
    return maskRequest(readableRequest(request));
  } catch {
    const empty = new HTTPRequest<T>();
    empty.method = request.method;
    return empty;
  }
}

/** The response as an error holds it; only its status when masking it fails. */
export function heldResponse(response: HTTPResponse<unknown>): HTTPResponse<unknown> {
  try {
    return maskResponse(readableResponse(response));
  } catch {
    const empty = new HTTPResponse<unknown>();
    empty.status = response.status;
    empty.statusText = response.statusText;
    return empty;
  }
}

/** An error's message: the URLs in it masked by the request's scopes, and by value. */
export function heldMessage(message: string, request: HTTPRequest<unknown>): string {
  try {
    return maskUrl(message, maskingFor(request));
  } catch {
    return "the message is withheld: it could not be masked";
  }
}

/** The values that masking took out of an exchange, which must not show anywhere else on its error. */
type Hidden = Set<string>;

const add = (hidden: Hidden, value: string): void => {
  if (value.length >= MIN_HIDDEN_LENGTH) {
    hidden.add(value);
    // As a URL in a message would write it, and as a JSON string would. Other encodings are not searched for.
    hidden.add(encodeURIComponent(value));
    hidden.add(JSON.stringify(value).slice(1, -1));
  }
};

const parsedJson = (text: string): unknown => {
  const start = text.trimStart()[0];
  if (start !== "{" && start !== "[") return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

/** A value as a form body writes it: a space is `+`. */
const formEncoded = (value: string): string => new URLSearchParams([["", value]]).toString().slice(1);

const decodedText = (encoded: string): string | undefined => {
  const bytes = fromBase64(encoded);
  return bytes === undefined ? undefined : bytesAsText(bytes);
};

/** Adds what `raw` shows and `held`, its masked copy, does not, in every form a body is masked in. */
function compare(raw: unknown, held: unknown, hidden: Hidden, seen = new Set<object>(), depth = 0): void {
  if (Object.is(raw, held) || depth > MAX_DEPTH) return;
  if (typeof raw === "string") {
    const before = parsedJson(raw);
    const after = typeof held === "string" ? parsedJson(held) : held;
    if (before !== undefined) compare(before, after, hidden, seen, depth + 1);
    if (before === undefined || after === undefined) add(hidden, raw);
    return;
  }
  // Bytes are masked as the text they are, and held as text when a mask changes it. Bytes that are not text are not read.
  if (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) {
    const text = bytesAsText(raw);
    if (text !== undefined) compare(text, bytesAsText(held) ?? held, hidden, seen, depth + 1);
    return;
  }
  if (typeof raw === "number" || typeof raw === "bigint") {
    add(hidden, String(raw));
    return;
  }
  // Each object once: a body may refer to itself.
  if (typeof raw !== "object" || raw === null || seen.has(raw)) return;
  seen.add(raw);
  const fields = formFields(raw);
  if (fields) {
    compareForm(fields, formFields(held), hidden);
    return;
  }
  const kept = typeof held === "object" && held !== null ? (held as Record<string, unknown>) : undefined;
  for (const [key, value] of Object.entries(raw)) {
    compare(value, kept?.[key], hidden, seen, depth + 1);
    // A `data` member may be base64 with the masked value inside it.
    if (ENCODED_MEMBERS.has(key) && typeof value === "string" && value !== kept?.[key]) {
      const shown = kept?.[key];
      const text = decodedText(value);
      if (text !== undefined) compare(text, typeof shown === "string" ? (decodedText(shown) ?? shown) : shown, hidden, seen, depth + 1);
    }
  }
}

/** A form's names and text values, also as the body writes them. */
function compareForm(raw: [string, unknown][], held: [string, unknown][] | undefined, hidden: Hidden): void {
  raw.forEach((field, at) => {
    field.forEach((part, side) => {
      if (typeof part !== "string" || part === held?.[at]?.[side]) return;
      add(hidden, part);
      add(hidden, formEncoded(part));
    });
  });
}

/** A body, and also the JSON it is sent as: a class instance or a `toJSON` is masked in that form. */
function compareBody(raw: unknown, held: unknown, hidden: Hidden): void {
  if (Object.is(raw, held)) return;
  compare(raw, held, hidden);
  const sent = sentForm(raw);
  if (sent !== undefined) compare(sent, held, hidden);
}

/** A header also gives up its parts: the token after `Bearer`, the value of each cookie. */
function compareHeaders(raw: Record<string, string> | undefined, held: Record<string, string> | undefined, hidden: Hidden): void {
  for (const [name, value] of Object.entries(raw ?? {})) {
    const shown = held?.[name];
    if (typeof value !== "string" || value === shown) continue;
    add(hidden, value);
    for (const part of value.split(/[\s;,=]+/)) {
      if (!shown?.includes(part)) add(hidden, part);
    }
  }
}

function compareRequest(raw: HTTPRequest<unknown>, held: HTTPRequest<unknown>, hidden: Hidden, masking: Masking): void {
  compareHeaders(raw.headers, held.headers, hidden);
  compare(raw.params, held.params, hidden);
  compare(raw.route, held.route, hidden);
  compareBody(raw.data, held.data, hidden);
  compare(raw.message, held.message, hidden);
  // A base URL can hold a signed query of its own, which is not in `params`.
  for (const value of maskedQueryValues(raw.baseUrl ?? "", masking)) add(hidden, value);
  const userinfo = /:\/\/([^/?#\s]*)@/.exec(raw.baseUrl ?? "")?.[1];
  if (userinfo !== undefined) {
    add(hidden, userinfo);
    add(hidden, userinfo.slice(userinfo.indexOf(":") + 1));
  }
}

/** Hides, in anything else an error carries, what the masks hid in its exchange. */
export interface Scrubber {
  /** Text with URLs masked by name, declared secrets by value, and every value the exchange's masks hid. */
  text(text: string): string;
  /** A cause as the error holds it: itself when nothing in it is secret, and otherwise a rewritten copy. */
  cause(cause: unknown): unknown;
}

export function scrubberFor(request: HTTPRequest<unknown>, response?: HTTPResponse<unknown>): Scrubber {
  const hidden: Hidden = new Set();
  // The bodies the held exchange only describes: a cause that keeps one is not shown as it is.
  const unread = new Set<object>();
  const masking = maskingFor(request);
  try {
    compareRequest(readableRequest(request, unread), heldRequest(request), hidden, masking);
    if (response) {
      const readable = readableResponse(response, unread);
      const held = heldResponse(response);
      compareHeaders(readable.headers, held.headers, hidden);
      compareBody(readable.data, held.data, hidden);
    }
  } catch {
    // What could not be read cannot be looked for, so none of the cause or its text is kept.
    return { text: () => MASK, cause: () => WITHHELD };
  }
  // Longest first, so a value that holds another is replaced whole.
  const values = [...hidden].sort((a, b) => b.length - a.length);
  const text = (given: string): string => values.reduce((out, value) => out.split(value).join(MASK), maskUrl(given, masking));
  const rules = { text, hidden, masking, unread };
  const rewritten = (cause: unknown): unknown => {
    try {
      return rewrite(cause, rules, new Set(), 0);
    } catch {
      // A cause that cannot be read through cannot be shown to be safe.
      return WITHHELD;
    }
  };
  return { text, cause: rewritten };
}

interface Rules {
  readonly text: (text: string) => string;
  readonly hidden: Hidden;
  readonly masking: Masking;
  readonly unread: ReadonlySet<object>;
}

/** A property named as a masked header, such as the `Authorization` of a client's own configuration. */
const namedSecret = (rules: Rules, key: string, value: unknown): boolean =>
  typeof value === "string" && value !== "" && !value.includes("‹") && rules.masking.header(key) === "masked";

/** Whether anything a printer could show of `value` is secret. A value too large or deep to read through counts. */
function holdsSecret(value: unknown, rules: Rules, seen: Set<object>, depth: number): boolean {
  if (typeof value === "string") return rules.text(value) !== value;
  if (typeof value === "number" || typeof value === "bigint") return rules.hidden.has(String(value));
  if (typeof value !== "object" || value === null || seen.has(value)) return false;
  seen.add(value);
  if (depth > MAX_DEPTH || seen.size > MAX_NODES) return true;
  // What cannot be read cannot be shown to be safe.
  if (isBlob(value) || rules.unread.has(value)) return true;
  const next = (inner: unknown): boolean => holdsSecret(inner, rules, seen, depth + 1);
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    const text = bytesAsText(value);
    return text !== undefined && rules.text(text) !== text;
  }
  // `message` and `stack` may be inherited or accessors, which the walk of own values below does not read.
  if (value instanceof Error && [value.name, value.message, value.stack].some(next)) return true;
  if (value instanceof Map && [...value].some(([key, inner]) => namedSecret(rules, String(key), inner) || next(inner))) return true;
  if (value instanceof Set && [...value].some(next)) return true;
  // A form keeps its fields where the walk of own values below does not reach, and a printer does.
  if (formFields(value)?.some((field) => field.some(next))) return true;
  return Reflect.ownKeys(value).some((key) => {
    const inner: unknown = Object.getOwnPropertyDescriptor(value, key)?.value;
    return namedSecret(rules, String(key), inner) || next(inner);
  });
}

function rewrite(value: unknown, rules: Rules, ancestors: Set<object>, depth: number): unknown {
  if (typeof value === "string") return rules.text(value);
  if (typeof value === "number" || typeof value === "bigint") return rules.hidden.has(String(value)) ? MASK : value;
  if (typeof value !== "object" || value === null) return value;
  if (ancestors.has(value)) return "[Circular]";
  if (depth > MAX_DEPTH) return WITHHELD;
  const text = bytesAsText(value);
  if (text !== undefined) {
    const masked = rules.text(text);
    return masked === text ? value : masked;
  }
  const prototype = Object.getPrototypeOf(value) as unknown;
  const walkable = Array.isArray(value) || prototype === Object.prototype || prototype === null;
  if (!walkable && !holdsSecret(value, rules, new Set(), 0)) return value;
  ancestors.add(value);
  try {
    const inner = (part: unknown): unknown => rewrite(part, rules, ancestors, depth + 1);
    if (value instanceof Error) return rewriteError(value, rules, inner);
    if (!walkable) return WITHHELD;
    if (Array.isArray(value)) {
      const masked = value.map(inner);
      return masked.some((part, at) => part !== value[at]) ? masked : value;
    }
    const named = maskBodyFields(value, rules.masking) as Record<string, unknown>;
    let copy: Record<string, unknown> | undefined = named === value ? undefined : { ...named };
    for (const [key, part] of Object.entries(named)) {
      const masked = namedSecret(rules, key, part) ? MASK : inner(part);
      if (masked !== part) {
        copy ??= { ...named };
        copy[key] = masked;
      }
    }
    return copy ?? value;
  } finally {
    ancestors.delete(value);
  }
}

/** The members of a system error that say why a request failed. */
const SYSTEM_MEMBERS = ["code", "errno", "syscall", "hostname"] as const;

/**
 * A plain `Error` with the name, message, stack, system codes and causes of one that holds a secret. Its other members,
 * where a client library keeps the request it sent, are left behind.
 */
function rewriteError(error: Error, rules: Rules, inner: (part: unknown) => unknown): Error {
  const copy = new Error(rules.text(String(error.message)));
  const define = (name: string, value: unknown, enumerable: boolean): void => {
    Object.defineProperty(copy, name, { value, enumerable, configurable: true, writable: true });
  };
  define("name", rules.text(String(error.name)), false);
  if (typeof error.stack === "string") define("stack", rules.text(error.stack), false);
  const members = error as unknown as Record<string, unknown>;
  for (const name of SYSTEM_MEMBERS) {
    const member = members[name];
    if (typeof member === "string" || typeof member === "number") define(name, inner(member), true);
  }
  if (members["cause"] !== undefined) define("cause", inner(members["cause"]), false);
  if (Array.isArray(members["errors"])) define("errors", inner(members["errors"]), false);
  return copy;
}
