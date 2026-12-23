import { isRawBody, resolveMessage, snapshotPayload } from "./envelopes/payload";
import type { Delivery, Envelope, Message, MessageDelivery } from "./envelopes/types";
import type { HTTPRequest, HTTPRequestBuilder } from "./http-request";

/*
 * How a message becomes a request. It is written when `.message(...)` is given, and again for each send, so the body and
 * headers that go out and the record of them come from one reading of the caller's objects.
 */

type Builder = HTTPRequestBuilder<HTTPRequest<unknown>>;

const headerNamed = (headers: Readonly<Record<string, string>>, name: string): string | undefined => {
  const lower = name.toLowerCase();
  return Object.entries(headers).find(([key]) => key.toLowerCase() === lower)?.[1];
};

/** The body as a copy, under the rules of `.data` and `.raw`, and the record of the message it was written from. */
function writeDelivery(builder: Builder, delivery: Omit<MessageDelivery, "headers">, written: Delivery): void {
  const { body } = written;
  if (body === undefined) {
    builder.data(undefined);
  } else if (isRawBody(body)) {
    // text and bytes go out as written, under the content type the delivery gave them (or none)
    builder.raw(snapshotPayload(body) as typeof body);
  } else if (typeof body === "object" && body !== null) {
    // an object or an array: the client writes it as JSON, and sets the content type when the delivery has none
    builder.data(snapshotPayload(body));
  } else {
    // `null`, a boolean, a number: JSON values the client would send as text (`true`, `0`) or not at all (`null`),
    // so they are written out as JSON
    builder.raw(JSON.stringify(body));
  }
  const { envelope, message, origin } = delivery;
  builder.message(
    {
      envelope: envelope.name,
      payload: snapshotPayload(message.payload),
      ...(message.attributes !== undefined ? { attributes: { ...message.attributes } } : {}),
      id: message.id as string,
      time: message.time as string,
      ...(message.context !== undefined ? { context: snapshotPayload(message.context) as NonNullable<Message["context"]> } : {}),
    },
    { envelope, message, headers: { ...written.headers }, ...(origin !== undefined ? { origin } : {}) }
  );
}

/** Writes `message` into the request through `envelope`, which refuses here what it cannot write. */
export function writeMessage<P>(builder: Builder, envelope: Envelope<P>, message: Message<P>): void {
  const resolved = resolveMessage(message);
  const written = envelope.wrap(resolved);
  const headers = written.headers ?? {};
  for (const [name, value] of Object.entries(headers)) {
    builder.header(name, value);
  }
  const { body } = written;
  const jsonValue = body !== undefined && !isRawBody(body) && (typeof body !== "object" || body === null);
  if (jsonValue && headerNamed(headers, "content-type") === undefined) {
    builder.header("content-type", "application/json");
  }
  const { origin } = builder;
  writeDelivery(builder, { envelope: envelope as Envelope, message: resolved, ...(origin !== undefined ? { origin } : {}) }, written);
}

/**
 * Writes the request's message again as it is about to be sent: the caller's objects may have changed since
 * `.message(...)`. A header the envelope wrote follows the message, and one a step set or removed since is left alone.
 * Writing it again gives nothing to a new base URL: each header stays with the origin it was written or set for.
 */
export function writeAsSent(builder: Builder): void {
  const { delivery } = builder.request;
  if (delivery === undefined) return;
  const written = delivery.envelope.wrap(delivery.message);
  const headers = written.headers ?? {};
  for (const name of new Set([...Object.keys(delivery.headers), ...Object.keys(headers)])) {
    const current = headerNamed(builder.request.headers, name);
    if (current === delivery.headers[name]) {
      const origin = current === undefined ? delivery.origin : builder.headerOrigin(name);
      builder.rewriteHeader(name, headers[name] ?? null, origin);
    }
  }
  writeDelivery(builder, delivery, written);
}
