import { attributesOf, contextOf, contextWith, fromBase64, isPlainObject, messageOf, payloadBytes, readJsonBody, readPayload, refuse, resolveMessage, toBase64 } from "./payload";
import type { Delivery, Envelope, Message } from "./types";

/** The settings of {@link pubsubPush}. */
export interface PubsubPushOptions {
  /** The subscription's resource name: `projects/my-project/subscriptions/my-subscription`. */
  readonly subscription: string;
  /**
   * Written as the message's `orderingKey`.
   *
   * A message's own `context.pubsub.orderingKey` wins.
   *
   * Default: no ordering key.
   */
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
 *
 * @example
 * ```ts
 * import { pubsubPush } from "@autometa/http/envelopes";
 *
 * const push = pubsubPush({ subscription: "projects/cafe/subscriptions/orders" });
 * const delivery = push.wrap({ payload: { drink: "latte" } });
 * ```
 */
export function pubsubPush(options: PubsubPushOptions): Envelope {
  return {
    name: NAME,
    carriesAttributes: true,
    wrap(message: Message): Delivery {
      const resolved = resolveMessage(message);
      const own = contextOf(resolved, "pubsub");
      const orderingKey = own.orderingKey ?? options.orderingKey;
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
            ...(orderingKey !== undefined ? { orderingKey } : {}),
          },
          subscription: own.subscription ?? options.subscription,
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
  const message = isPlainObject(body.message) ? body.message : typeof body.data === "string" || typeof body.messageId === "string" || typeof body.message_id === "string" || isPlainObject(body.attributes) ? body : undefined;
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
  const textOf = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
  return messageOf(readPayload(bytes), {
    attributes: attributesOf(message.attributes),
    id: textOf(id),
    time: textOf(time),
    context: contextWith("pubsub", {
      subscription: textOf(body.subscription),
      messageId: textOf(id),
      publishTime: textOf(time),
      orderingKey: textOf(message.orderingKey),
      ackId: textOf(body.ackId),
      deliveryAttempt: typeof body.deliveryAttempt === "number" ? body.deliveryAttempt : undefined,
    }),
  });
}
