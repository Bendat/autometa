import { EnvelopeError, describeBody } from "./errors";
import {
  attributesOf,
  contextOf,
  contextWith,
  fromBase64,
  headerOf,
  isBytes,
  isJsonType,
  isPlainObject,
  messageOf,
  readJsonBody,
  readPayload,
  refuse,
  resolveMessage,
  toBase64,
  toBytes,
} from "./payload";
import type { Delivery, Envelope, Message } from "./types";

/** The defaults of a CloudEvents envelope; a message's `context.cloudevents` wins over them. */
export interface CloudEventsOptions {
  /** The event's `type`: `com.example.product.updated`. */
  readonly type: string;
  /** The event's `source`, a URI reference: `/shop/products`. */
  readonly source: string;
  /**
   * The event's `subject`, when it has one.
   *
   * Default: no subject.
   */
  readonly subject?: string;
  /**
   * The media type of the payload. Left out, it follows the payload: `application/json` for an object, `text/plain` for
   * text, `application/octet-stream` for bytes.
   *
   * Default: chosen from the payload.
   */
  readonly datacontenttype?: string;
}

const STRUCTURED = "cloudevents-structured";
const BINARY = "cloudevents-binary";
const SPECVERSION = "1.0";

/** The context attributes a message's attributes cannot use as extension names, and `data` members. */
const CONTEXT = new Set(["specversion", "id", "type", "source", "subject", "time", "datacontenttype", "dataschema"]);
const STRUCTURED_MEMBERS = new Set([...CONTEXT, "data", "data_base64"]);
const EXTENSION_NAME = /^[a-z0-9]+$/;

const defaultContentType = (payload: unknown): string =>
  isBytes(payload) ? "application/octet-stream" : typeof payload === "string" ? "text/plain" : "application/json";

function extensionsOf(envelope: string, attributes: Message["attributes"]): Array<[string, string]> {
  return Object.entries(attributes ?? {}).map(([name, value]) => {
    if (CONTEXT.has(name) || name === "data" || name === "data_base64") {
      throw new EnvelopeError(envelope, `"${name}" is a CloudEvents context attribute, so it cannot be an extension attribute`);
    }
    if (!EXTENSION_NAME.test(name)) {
      throw new EnvelopeError(
        envelope,
        `the attribute "${name}" is not a CloudEvents extension name (lower-case letters and digits only)`
      );
    }
    return [name, value];
  });
}

/**
 * A CloudEvent in structured content mode: the whole event is the body, `application/cloudevents+json`, with
 * `specversion`, `id`, `type`, `source`, `time`, `subject`, `datacontenttype` and `data`. The message's attributes are
 * extension attributes, written as members of the event. Bytes are written as `data_base64`.
 *
 * Modelled on "JSON Event Format for CloudEvents" and "HTTP Protocol Binding for CloudEvents", version 1.0.2.
 */
function structured(options: CloudEventsOptions): Envelope {
  return {
    name: STRUCTURED,
    carriesAttributes: true,
    wrap(message: Message): Delivery {
      const resolved = resolveMessage(message);
      const extensions = extensionsOf(STRUCTURED, resolved.attributes);
      const own = contextOf(resolved, "cloudevents");
      const contentType = own.datacontenttype ?? options.datacontenttype ?? defaultContentType(resolved.payload);
      const subject = own.subject ?? options.subject;
      const payload = resolved.payload;
      const data: Record<string, unknown> = isBytes(payload)
        ? { data_base64: toBase64(toBytes(payload)) }
        : payload === undefined
          ? {}
          : { data: isJsonType(contentType) || typeof payload === "string" ? payload : JSON.stringify(payload) };
      return {
        body: {
          specversion: SPECVERSION,
          id: resolved.id,
          type: own.type ?? options.type,
          source: own.source ?? options.source,
          ...(subject !== undefined ? { subject } : {}),
          time: resolved.time,
          ...(own.dataschema !== undefined ? { dataschema: own.dataschema } : {}),
          ...Object.fromEntries(extensions),
          datacontenttype: contentType,
          ...data,
        },
        headers: { "content-type": "application/cloudevents+json" },
      };
    },
    unwrap(delivery: Delivery): Message {
      const body = readJsonBody(delivery.body);
      const contentType = headerOf(delivery.headers, "content-type");
      const missing = ["specversion", "id", "type", "source"].filter((name) => !(isPlainObject(body) && typeof body[name] === "string"));
      if (!isPlainObject(body) || missing.length > 0) {
        const found = `${describeBody(body === undefined ? delivery.body : body)}${contentType !== undefined ? ` (content-type ${contentType})` : ""}`;
        return refuse(STRUCTURED, "a JSON body with the members specversion, id, type and source", found);
      }
      if (body.specversion !== SPECVERSION) {
        return refuse(STRUCTURED, `specversion "${SPECVERSION}"`, `specversion "${String(body.specversion)}"`);
      }
      const dataContentType = typeof body.datacontenttype === "string" ? body.datacontenttype : undefined;
      let payload: unknown;
      if ("data" in body && "data_base64" in body) {
        return refuse(STRUCTURED, "either 'data' or 'data_base64', which the JSON event format makes exclusive", "both 'data' and 'data_base64'");
      }
      if ("data_base64" in body) {
        if (typeof body.data_base64 !== "string") {
          return refuse(STRUCTURED, "'data_base64' as base64 text", `'data_base64' as ${describeBody(body.data_base64)}`);
        }
        const bytes = fromBase64(body.data_base64);
        if (bytes === undefined) return refuse(STRUCTURED, "'data_base64' as base64 text", "'data_base64' that is not base64");
        payload = readPayload(bytes, dataContentType);
      } else {
        payload = body.data;
      }
      const extensions = Object.fromEntries(Object.entries(body).filter(([name]) => !STRUCTURED_MEMBERS.has(name)));
      const text = (name: string): string | undefined => (typeof body[name] === "string" ? (body[name] as string) : undefined);
      return messageOf(payload, {
        attributes: attributesOf(extensions),
        id: body.id as string,
        time: text("time"),
        context: contextWith("cloudevents", {
          specversion: SPECVERSION,
          id: body.id as string,
          type: body.type as string,
          source: body.source as string,
          subject: text("subject"),
          time: text("time"),
          datacontenttype: dataContentType,
          dataschema: text("dataschema"),
        }),
      });
    },
  };
}

/** Percent-encodes a header value as "HTTP Protocol Binding for CloudEvents" 1.0.2, 3.1.3.2 says. */
export function encodeHeaderValue(value: string): string {
  let encoded = "";
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code >= 0x21 && code <= 0x7e && character !== '"' && character !== "%") {
      encoded += character;
    } else {
      for (const byte of new TextEncoder().encode(character)) {
        encoded += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
      }
    }
  }
  return encoded;
}

export function decodeHeaderValue(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** The body of a binary CloudEvent: the payload, as bytes, text or a value the client writes as JSON. */
function binaryBody(payload: unknown, contentType: string): unknown {
  if (payload === undefined || isBytes(payload)) return payload === undefined ? undefined : toBytes(payload as Uint8Array);
  if (typeof payload === "string") return isJsonType(contentType) ? JSON.stringify(payload) : payload;
  return isJsonType(contentType) ? payload : JSON.stringify(payload);
}

/**
 * A CloudEvent in binary content mode: the context attributes are `ce-` headers (`ce-specversion`, `ce-id`, `ce-type`,
 * `ce-source`, `ce-time`, `ce-subject`, and the message's attributes as extension attributes), `datacontenttype` is
 * the `content-type` header, and the payload is the body. Header values are percent-encoded as the binding says.
 *
 * Modelled on "HTTP Protocol Binding for CloudEvents", version 1.0.2, section 3.1.
 */
function binary(options: CloudEventsOptions): Envelope {
  return {
    name: BINARY,
    carriesAttributes: true,
    wrap(message: Message): Delivery {
      const resolved = resolveMessage(message);
      const extensions = extensionsOf(BINARY, resolved.attributes);
      const own = contextOf(resolved, "cloudevents");
      const contentType = own.datacontenttype ?? options.datacontenttype ?? defaultContentType(resolved.payload);
      const subject = own.subject ?? options.subject;
      const headers: Record<string, string> = {
        "ce-specversion": SPECVERSION,
        "ce-id": encodeHeaderValue(resolved.id),
        "ce-type": encodeHeaderValue(own.type ?? options.type),
        "ce-source": encodeHeaderValue(own.source ?? options.source),
        "ce-time": encodeHeaderValue(resolved.time),
        ...(subject !== undefined ? { "ce-subject": encodeHeaderValue(subject) } : {}),
        ...(own.dataschema !== undefined ? { "ce-dataschema": encodeHeaderValue(own.dataschema) } : {}),
        ...Object.fromEntries(extensions.map(([name, value]) => [`ce-${name}`, encodeHeaderValue(value)])),
        ...(resolved.payload !== undefined ? { "content-type": contentType } : {}),
      };
      return { body: binaryBody(resolved.payload, contentType), headers };
    },
    unwrap(delivery: Delivery): Message {
      const headers = delivery.headers ?? {};
      const values = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
      const required = ["ce-specversion", "ce-id", "ce-type", "ce-source"];
      const missing = required.filter((name) => values[name] === undefined);
      if (missing.length > 0) {
        const names = Object.keys(headers);
        const present = names.filter((name) => name.toLowerCase().startsWith("ce-")).length > 0;
        const found = names.length === 0 ? "no headers" : `the headers ${names.join(", ")}${present ? `; missing ${missing.join(", ")}` : ""}`;
        return refuse(BINARY, "the headers ce-specversion, ce-id, ce-type and ce-source", found);
      }
      if (values["ce-specversion"] !== SPECVERSION) {
        return refuse(BINARY, `ce-specversion "${SPECVERSION}"`, `ce-specversion "${values["ce-specversion"]}"`);
      }
      const contentType = values["content-type"];
      const body = delivery.body;
      const payload =
        typeof body === "string"
          ? readPayload(new TextEncoder().encode(body), contentType)
          : isBytes(body)
            ? readPayload(toBytes(body), contentType)
            : body;
      const extensions = Object.fromEntries(
        Object.entries(values)
          .filter(([name]) => name.startsWith("ce-") && !CONTEXT.has(name.slice(3)))
          .map(([name, value]) => [name.slice(3), decodeHeaderValue(value)])
      );
      const read = (name: string): string | undefined => {
        const value = values[`ce-${name}`];
        return value === undefined ? undefined : decodeHeaderValue(value);
      };
      return messageOf(payload, {
        attributes: attributesOf(extensions),
        id: read("id"),
        time: read("time"),
        context: contextWith("cloudevents", {
          specversion: SPECVERSION,
          id: read("id"),
          type: read("type"),
          source: read("source"),
          subject: read("subject"),
          time: read("time"),
          datacontenttype: contentType,
          dataschema: read("dataschema"),
        }),
      });
    },
  };
}

/** CloudEvents over HTTP, in either content mode. */
export const cloudEvents = {
  /** The whole event is the body, `application/cloudevents+json`; attributes are extension members. */
  structured,
  /** The context attributes are `ce-` headers and the payload is the body. */
  binary,
};

