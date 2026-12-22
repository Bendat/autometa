import { randomUUID } from "node:crypto";
import { EnvelopeError } from "./errors";
import type { Delivery, Message } from "./types";

/** A message with the id and the time filled in: the one every envelope writes, and the one a request records. */
export function resolveMessage<P>(message: Message<P>): Message<P> & { readonly id: string; readonly time: string } {
  return {
    ...message,
    id: message.id ?? randomUUID(),
    time: message.time ?? new Date().toISOString(),
  };
}

export const isBytes = (value: unknown): value is Uint8Array | ArrayBuffer | ArrayBufferView =>
  value instanceof Uint8Array || value instanceof ArrayBuffer || ArrayBuffer.isView(value);

/** What `.raw(...)` sends as it is: text or bytes. */
export const isRawBody = (value: unknown): value is string | ArrayBuffer | ArrayBufferView => typeof value === "string" || isBytes(value);

export const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) && !isBytes(value);

/** The bytes of a typed array, a `Buffer` or an `ArrayBuffer`, as a plain `Uint8Array`. */
export function toBytes(value: Uint8Array | ArrayBuffer | ArrayBufferView): Uint8Array {
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
}

/** A payload as bytes: an object is JSON, text is UTF-8, bytes are bytes. */
export function payloadBytes(payload: unknown): Uint8Array {
  if (isBytes(payload)) return toBytes(payload);
  if (typeof payload === "string") return new TextEncoder().encode(payload);
  if (payload === undefined) return new Uint8Array();
  return new TextEncoder().encode(JSON.stringify(payload));
}

/**
 * The payload as it is written now, as a copy: what is shown later is what was sent, however the caller's object changes,
 * and an instance of a class is the plain object it was sent as.
 */
export function snapshotPayload(payload: unknown): unknown {
  if (isBytes(payload)) return toBytes(payload);
  if (typeof payload !== "object" || payload === null) return payload;
  try {
    const text = JSON.stringify(payload);
    return text === undefined ? payload : (JSON.parse(text) as unknown);
  } catch {
    // A codec of the user's own may take what JSON cannot write (a bigint, a cycle).
    return payload;
  }
}

const utf8 = (bytes: Uint8Array): string | undefined => {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
};

/** The media type without its parameters, lower case: `application/json; charset=utf-8` is `application/json`. */
export const mediaType = (contentType: string | undefined): string | undefined =>
  contentType === undefined ? undefined : (contentType.split(";")[0] ?? "").trim().toLowerCase();

/** JSON, by the JSON event format's rule: the subtype is `json` or ends in `+json`. */
export const isJsonType = (contentType: string | undefined): boolean => {
  const type = mediaType(contentType);
  if (type === undefined || type === "") return false;
  const subtype = type.split("/")[1] ?? "";
  return subtype === "json" || subtype.endsWith("+json");
};

const isTextType = (type: string): boolean =>
  type.startsWith("text/") || type.endsWith("/xml") || type.endsWith("+xml") || type.endsWith("/yaml") || type === "application/x-www-form-urlencoded";

/**
 * Reads bytes as a payload: parsed JSON when they are JSON, else text, else bytes (the order of D-163). A content type
 * that says what the bytes are decides: JSON is tried first and text after it, a text type is text, any other type is
 * bytes. Without one, JSON, then text, then bytes.
 */
export function readPayload(bytes: Uint8Array, contentType?: string): unknown {
  const type = mediaType(contentType);
  const text = utf8(bytes);
  if (type === undefined || type === "" || isJsonType(type)) {
    if (text !== undefined) {
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    }
    return bytes;
  }
  if (isTextType(type) && text !== undefined) return text;
  return bytes;
}

/** A body that arrived as parsed JSON, as text or as bytes, as a value; `undefined` when text or bytes are not JSON. */
export function readJsonBody(body: unknown): unknown {
  const text = isBytes(body) ? new TextDecoder().decode(toBytes(body)) : body;
  if (typeof text !== "string") return text;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** A header's value, whatever the case of its name. */
export function headerOf(headers: Delivery["headers"], name: string): string | undefined {
  if (headers === undefined) return undefined;
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

export const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");

/** Whole base64: groups of four characters, the last group padded with one `=` or two, and `=` nowhere else. */
const BASE64 = /^(?:[A-Za-z0-9+/_-]{4})*(?:[A-Za-z0-9+/_-]{2}==|[A-Za-z0-9+/_-]{3}=)?$/;

/** The bytes of base64 text, or `undefined` when the text is not base64. */
export function fromBase64(text: string): Uint8Array | undefined {
  if (!BASE64.test(text)) return undefined;
  return new Uint8Array(Buffer.from(text, "base64"));
}

/** Attributes as a message carries them: only when there are some, and every value text. */
export function attributesOf(value: unknown): Record<string, string> | undefined {
  if (!isPlainObject(value)) return undefined;
  const entries = Object.entries(value).map(
    ([key, item]) => [key, typeof item === "string" ? item : typeof item === "object" ? JSON.stringify(item) : String(item)] as const
  );
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

/** A message from the parts that are there: `undefined` members are left out. */
export function messageOf(
  payload: unknown,
  parts: {
    attributes?: Record<string, string> | undefined;
    id?: string | undefined;
    time?: string | undefined;
    context?: Message["context"] | undefined;
  }
): Message {
  return {
    payload,
    ...(parts.attributes !== undefined ? { attributes: parts.attributes } : {}),
    ...(parts.id !== undefined ? { id: parts.id } : {}),
    ...(parts.time !== undefined ? { time: parts.time } : {}),
    ...(parts.context !== undefined ? { context: parts.context } : {}),
  };
}

export function refuse(envelope: string, expected: string, found: Delivery | string): never {
  throw new EnvelopeError(envelope, expected, found);
}

/** What a message's context says for one layer: the text members of `message.context[key]`. */
export function contextOf(message: Message, key: string): Readonly<Record<string, string>> {
  const own = message.context?.[key];
  if (own === undefined) return {};
  return Object.fromEntries(Object.entries(own).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

/** A context with one layer's members, the members that are there only; `undefined` when there are none. */
export function contextWith(key: string, members: Record<string, string | number | undefined>): Message["context"] | undefined {
  const present = Object.fromEntries(Object.entries(members).filter(([, value]) => value !== undefined));
  return Object.keys(present).length === 0 ? undefined : { [key]: present };
}
