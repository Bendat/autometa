import { isDeepStrictEqual } from "node:util";

import { redact, redactBytes } from "@autometa/env";
import { decodeHeaderValue } from "../envelopes/cloud-events";
import { isBytes, toBytes } from "../envelopes/payload";
import type { Delivery, Message, RequestMessage } from "../envelopes/types";
import type { HTTPRequest } from "../http-request";
import { MASK, type Masking } from "../masking";
import { bytesAsText, maskBodyFields, maskDeep, maskHeaderValue } from "./redaction";

/*
 * A message as it is shown: the decoded payload and attributes of what an envelope carries, masked as a body is, and the
 * wire body beside them with nothing in it that the message masks. Only what is shown is touched: what was sent and what
 * a test receives are as they were.
 */

/** What stands for a wire body that holds a masked value in a form that cannot be written without it. */
export const WITHHELD = "‹withheld: it holds a masked value›";

/** The parts of a message that are masked. */
type Readable = Pick<Message, "payload" | "attributes" | "context">;

/** A payload or attributes with what the masks name and every declared secret replaced; the value itself when none is. */
function maskValue(value: unknown, masking: Masking): unknown {
  if (isBytes(value)) {
    const bytes = toBytes(value);
    if (bytesAsText(bytes) === undefined) {
      const masked = redactBytes(bytes);
      return masked === bytes ? value : masked;
    }
  }
  const masked = maskDeep(maskBodyFields(value, masking));
  // A secret that is not a text of its own, such as a number or a key, shows in the value written as JSON.
  const written = typeof masked === "string" || isBytes(masked) ? undefined : asJson(masked);
  if (written === undefined) {
    return masked;
  }
  const hidden = redact(written);
  return hidden === written ? masked : hidden;
}

/** The value as JSON, or `undefined` for one that JSON cannot write (a bigint, a cycle): it is shown as text. */
function asJson(value: unknown): string | undefined {
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

/** The message with its payload, attributes and context masked; the message itself when nothing in it is. */
function maskMessage<M extends Readable>(message: M, masking: Masking): M {
  const payload = maskValue(message.payload, masking);
  const attributes = message.attributes === undefined ? undefined : (maskValue(message.attributes, masking) as Readable["attributes"]);
  const context = message.context === undefined ? undefined : (maskDeep(message.context) as Readable["context"]);
  if (payload === message.payload && attributes === message.attributes && context === message.context) {
    return message;
  }
  return {
    ...message,
    payload,
    ...(attributes !== undefined ? { attributes } : {}),
    ...(context !== undefined ? { context } : {}),
  };
}

const hiddenWhole = <M extends Readable>(message: M): M => ({
  ...message,
  payload: MASK,
  ...(message.attributes !== undefined ? { attributes: Object.fromEntries(Object.keys(message.attributes).map((name) => [name, MASK])) } : {}),
});

/**
 * The masked message, with what a mask of the wire delivery hides hidden too. A mask may name the body or a header as it is
 * written on the wire (`data.card` in a structured CloudEvent, `message.data`, the header `ce-session`), and the decoded
 * message must not show what the wire body would not: the envelope reads the delivery as it was (`sent`) and masked
 * (`wire`), and where the two differ the masked reading is what shows. A delivery that can no longer be read hides the
 * whole message.
 */
function behindTheWire<M extends Readable>(message: M, sent: () => Readable, wire: () => Readable, masking: Masking): M {
  const masked = maskMessage(message, masking);
  let seen: Readable;
  let left: Readable;
  try {
    left = maskMessage(wire(), masking);
    seen = maskMessage(sent(), masking);
  } catch {
    return hiddenWhole(masked);
  }
  return {
    ...masked,
    ...(isDeepStrictEqual(seen.payload, left.payload) ? {} : { payload: left.payload }),
    ...(left.attributes === undefined || isDeepStrictEqual(seen.attributes, left.attributes) ? {} : { attributes: left.attributes }),
  };
}

/** The headers of `names` as `headers` holds them, whatever the case of their names. */
const headersNamed = (headers: Readonly<Record<string, string>>, names: readonly string[]): Record<string, string> => {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  return Object.fromEntries(Object.entries(headers).filter(([name]) => wanted.has(name.toLowerCase())));
};

const maskedHeaders = (headers: Readonly<Record<string, string>>, masking: Masking): Record<string, string> =>
  Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, maskHeaderValue(name, String(value), masking)]));

/** A delivery's body as the client holds it: a number, a boolean or `null` is written out as JSON. */
const asSent = (body: unknown): unknown =>
  body === undefined || typeof body === "string" || isBytes(body) || (typeof body === "object" && body !== null) ? body : JSON.stringify(body);

export interface ShownRequest {
  /** The wire body, with what the masks name replaced; declared secrets in its text are for the rendering to mask. */
  readonly data: unknown;
  /** The headers, still to be masked by name and value: one the envelope wrote from a masked value holds the mask. */
  readonly headers: Record<string, string>;
  /** The decoded message, masked, when the body was written by an envelope. */
  readonly message?: RequestMessage;
}

/**
 * The headers and wire body of the message written again from its masked form. A header a step set after the message is
 * kept. When the envelope cannot write it (it checks a value that is now a mask), neither is shown.
 */
function writtenAgain(request: HTTPRequest<unknown>, message: RequestMessage, masking: Masking): ShownRequest {
  const { delivery } = request;
  const written = delivery?.headers ?? {};
  let again: Delivery | undefined;
  try {
    again = delivery?.envelope.wrap(message);
  } catch {
    again = undefined;
  }
  const headers = { ...request.headers };
  for (const [name, value] of Object.entries(headers)) {
    const own = Object.keys(written).find((header) => header.toLowerCase() === name.toLowerCase());
    if (own !== undefined && written[own] === value) {
      const replaced = again?.headers?.[own];
      headers[name] = again === undefined ? MASK : replaced === undefined ? value : replaced.includes("%E2%80%B9") ? decodeHeaderValue(replaced) : replaced;
    }
  }
  return { data: again === undefined ? WITHHELD : maskBodyFields(asSent(again.body), masking), headers, message };
}

/** What a rendering of `request` shows of its body, headers and message. */
export function shownRequest(request: HTTPRequest<unknown>, masking: Masking): ShownRequest {
  const data = maskBodyFields(request.data, masking);
  const { message, delivery } = request;
  // A request built by hand may have no headers at all.
  const headers = request.headers ?? {};
  if (message === undefined) {
    return { data, headers };
  }
  let shown = maskMessage(message, masking);
  if (delivery !== undefined) {
    const own = headersNamed(headers, Object.keys(delivery.headers));
    const hidden = maskedHeaders(own, masking);
    if (data !== request.data || !isDeepStrictEqual(own, hidden)) {
      const { envelope } = delivery;
      shown = behindTheWire(
        message,
        () => envelope.unwrap({ body: request.data, headers: own }),
        () => envelope.unwrap({ body: data, headers: hidden }),
        masking
      );
    }
  }
  return isDeepStrictEqual(shown, message) ? { data, headers, message } : writtenAgain(request, shown, masking);
}

/**
 * A message read from a response, as a rendering shows it, and the response body to show beside it. `read` reads the
 * message out of a body, and throws when it is not there. The body cannot be written again in its own shape, so it is
 * withheld when the envelope still reads something to mask out of the masked one.
 */
export function shownResponseMessage(
  message: Message,
  data: unknown,
  read: (body: unknown) => Message,
  masking: Masking
): { readonly message: Message; readonly data: unknown } {
  const wire = maskBodyFields(data, masking);
  const shown = wire === data ? maskMessage(message, masking) : behindTheWire(message, () => message, () => read(wire), masking);
  let holds = false;
  try {
    const left = read(wire);
    holds = maskMessage(left, masking) !== left;
  } catch {
    // A masked body the envelope cannot read holds a mask where the message was.
  }
  return { message: shown, data: holds ? WITHHELD : wire };
}

/** A payload as one line of text. */
function payloadText(payload: unknown): string {
  if (payload === undefined) return "(none)";
  if (typeof payload === "string") return payload;
  if (isBytes(payload)) return bytesAsText(payload) ?? `(${toBytes(payload).byteLength} bytes that are not text)`;
  return asJson(payload) ?? String(payload);
}

/**
 * The lines that show a message: `message (pubsub-push): …` and, when it has some, `attributes: …`. `cut` masks and
 * shortens each as the rendering does a body.
 */
export function messageLines(
  label: string,
  message: Pick<Message, "payload" | "attributes">,
  cut: (text: string) => string
): string[] {
  const attributes = message.attributes;
  return [
    `${label}: ${cut(payloadText(message.payload))}`,
    ...(attributes !== undefined && Object.keys(attributes).length > 0 ? [`attributes: ${cut(payloadText(attributes))}`] : []),
  ];
}
