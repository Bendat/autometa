import type { Delivery, Envelope, Message } from "./types";
import { resolveMessage } from "./payload";

/**
 * Puts two envelopes together: `outer` is the delivery, `inner` is the payload it carries.
 *
 * - `wrap` writes the message with the inner envelope first. What the inner writes (its body) becomes the payload of
 *   the message the outer envelope writes, so the delivery is the outer envelope's body and headers. An inner
 *   envelope's own headers are not part of the delivery.
 * - `unwrap` peels in reverse: the outer envelope reads the delivery, then the inner envelope reads what the outer
 *   gave as the payload. The result is the outer's message with the inner's payload (and, from the inner, the id, the
 *   time and the attributes it carries).
 * - The message's `context` goes to both layers, each reading its own key, and the context of the two is merged on
 *   `unwrap`, so a Pub/Sub push in a CloudEvent has both `cloudevents` and `pubsub`.
 * - The message's `attributes` go to the inner envelope when it carries them (`carriesAttributes`), else to the outer.
 *   That is why the attributes of a Debezium change in a Pub/Sub push are Pub/Sub attributes, and why those of a Pub/Sub
 *   push in a CloudEvent are too.
 *
 * The result is an envelope, named by its layers outer first (`"pubsub-push > debezium"`), so it nests again:
 *
 * @example
 * ```ts
 * import { cloudEvents, debezium, nest, pubsubPush } from "@autometa/http/envelopes";
 *
 * // what Eventarc POSTs for a Pub/Sub trigger: a binary CloudEvent around a Pub/Sub push body
 * const eventarc = nest(
 *   cloudEvents.binary({ type: "google.cloud.pubsub.topic.v1.messagePublished", source: "//pubsub/orders" }),
 *   pubsubPush({ subscription: "projects/cafe/subscriptions/orders" }),
 * );
 * // ... around a Debezium change event
 * const delivery = nest(eventarc, debezium());
 * ```
 */
export function nest<P>(outer: Envelope, inner: Envelope<P>): Envelope<P> {
  const innerCarries = inner.carriesAttributes === true;
  return {
    name: `${outer.name} > ${inner.name}`,
    carriesAttributes: innerCarries || outer.carriesAttributes === true,
    wrap(message: Message<P>): Delivery {
      const resolved = resolveMessage(message);
      const { attributes, ...withoutAttributes } = resolved;
      const written = inner.wrap(innerCarries ? resolved : withoutAttributes);
      return outer.wrap({
        payload: written.body,
        id: resolved.id,
        time: resolved.time,
        ...(resolved.context !== undefined ? { context: resolved.context } : {}),
        ...(!innerCarries && attributes !== undefined ? { attributes } : {}),
      });
    },
    unwrap(delivery: Delivery): Message<P> {
      const carried = outer.unwrap(delivery);
      const { payload, ...innerParts } = inner.unwrap({ body: carried.payload });
      const present = Object.fromEntries(Object.entries(innerParts).filter(([, value]) => value !== undefined));
      const context = { ...carried.context, ...innerParts.context };
      return { ...carried, ...present, ...(Object.keys(context).length > 0 ? { context } : {}), payload };
    },
  };
}
