import { attributesOf, fromBase64, isPlainObject, messageOf, payloadBytes, readJsonBody, readPayload, refuse, resolveMessage, toBase64 } from "./payload";
import type { Delivery, Envelope, Message } from "./types";

export interface PubsubPushOptions {
  /** The subscription's resource name: `projects/my-project/subscriptions/my-subscription`. */
  readonly subscription: string;
  /** Written as the message's `orderingKey`. */
  readonly orderingKey?: string;
}

const NAME = "pubsub-push";

/**
 * A Pub/Sub message delivered by push: the body a push subscription POSTs, `{ message, subscription }`. The payload
 * is the message's `data`, base64 text of its bytes; the message's attributes are Pub/Sub attributes; the id and the
 * time are `messageId` and `publishTime`, written in both spellings as Pub/Sub sends them (`messageId` and
 * `message_id`, `publishTime` and `publish_time`).
 *
 * `unwrap` reads a push body, and also a bare message (`{ data, attributes }`) and one element of the emulator's pull
 * answer (`{ ackId, message }`). The payload is read as parsed JSON when the bytes are JSON, else as text, else as
 * bytes: a Pub/Sub message has no content type to say which.
 *
 * Modelled on the push body in the Google Cloud Pub/Sub documentation ("Push subscriptions").
 */
export function pubsubPush(options: PubsubPushOptions): Envelope {
  return {
    name: NAME,
    carriesAttributes: true,
    wrap(message: Message): Delivery {
      const resolved = resolveMessage(message);
      const hasAttributes = resolved.attributes !== undefined && Object.keys(resolved.attributes).length > 0;
      return {
        body: {
          message: {
            data: toBase64(payloadBytes(resolved.payload)),
            ...(hasAttributes ? { attributes: { ...resolved.attributes } } : {}),
            messageId: resolved.id,
            message_id: resolved.id,
            publishTime: resolved.time,
            publish_time: resolved.time,
            ...(options.orderingKey !== undefined ? { orderingKey: options.orderingKey } : {}),
          },
          subscription: options.subscription,
        },
        headers: { "content-type": "application/json" },
      };
    },
    unwrap(delivery: Delivery): Message {
      return unwrapPubsubPush(delivery);
    },
  };
}

export function unwrapPubsubPush(delivery: Delivery): Message {
  const expectedShape = "a push body ({ message, subscription }), a bare message ({ data, attributes }) or a pull answer ({ ackId, message })";
  const body = readJsonBody(delivery.body);
  if (!isPlainObject(body)) {
    return refuse(NAME, expectedShape, delivery);
  }
  const message = isPlainObject(body.message) ? body.message : typeof body.data === "string" || typeof body.messageId === "string" || typeof body.message_id === "string" ? body : undefined;
  if (message === undefined) return refuse(NAME, expectedShape, { body });
  const data = message.data;
  if (data !== undefined && typeof data !== "string") {
    return refuse(NAME, "'data' as base64 text", `'data' as ${typeof data === "object" ? "an object" : `the ${typeof data} ${String(data)}`}`);
  }
  const text = data ?? "";
  const bytes = fromBase64(text);
  if (bytes === undefined) {
    return refuse(NAME, "'data' as base64 text", `'data' that is not base64: ${JSON.stringify(text.length > 40 ? `${text.slice(0, 40)}...` : text)}`);
  }
  const id = message.messageId ?? message.message_id;
  const time = message.publishTime ?? message.publish_time;
  return messageOf(readPayload(bytes), {
    attributes: attributesOf(message.attributes),
    id: typeof id === "string" ? id : undefined,
    time: typeof time === "string" ? time : undefined,
  });
}
