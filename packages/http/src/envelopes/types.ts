/**
 * What an envelope is (D-168). An envelope describes how one layer of a delivery is written: given a message (a
 * payload, attributes, an id, a time), the body and headers of the layer; and the reverse. Layers nest: a Pub/Sub push
 * delivery carries a Debezium change event as the payload of its message, and an Eventarc delivery carries a Pub/Sub
 * push body as the payload of a CloudEvent. {@link nest} puts two envelopes together.
 *
 * Everything here is data in and data out. No envelope sends anything: the request still goes through the HTTP client.
 */

/** A message: the payload and what travels beside it. */
export interface Message<P = unknown> {
  /** What the message carries. */
  readonly payload: P;
  /** Pub/Sub message attributes, CloudEvents extension attributes. */
  readonly attributes?: Readonly<Record<string, string>>;
  /** Generated when left out. */
  readonly id?: string;
  /** An ISO 8601 time; now when left out. */
  readonly time?: string;
  /**
   * What a layer carries besides the payload and the attributes, keyed by the layer: `cloudevents` holds a CloudEvent's
   * `type`, `source`, `subject`, `datacontenttype`, `dataschema`, `id`, `time` and `specversion`, and `pubsub` holds a
   * Pub/Sub message's `subscription`, `messageId`, `publishTime`, `orderingKey`, `ackId` and `deliveryAttempt`.
   * `unwrap` fills it in with what the delivery says. `wrap` reads the same keys, so one message can set the type of its
   * CloudEvent, where the envelope's options give the default. A key that no layer owns is ignored, and nested layers
   * keep each their own.
   */
  readonly context?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

/**
 * The body and headers of one layer. A string or bytes body is sent exactly as it is; any other body (an object, an
 * array, a number, a boolean, null) is sent as JSON. Header names are written in lower case.
 */
export interface Delivery {
  /** The body: a string or bytes is sent as it is, anything else as JSON. */
  readonly body: unknown;
  /** The layer's headers, names in lower case. */
  readonly headers?: Readonly<Record<string, string>>;
}

/** How one layer of a delivery is written from a message, and read back. */
export interface Envelope<P = unknown> {
  /** `"pubsub-push"`: shown in failure output and the report, and in the error when a delivery does not fit. */
  readonly name: string;
  /**
   * Whether the envelope has a place for the message's `attributes`. {@link nest} gives them to the inner envelope when
   * it does, else to the outer one. Left out means it does not.
   */
  readonly carriesAttributes?: boolean;
  /** Writes the body and headers of this layer for a message. */
  wrap(message: Message<P>): Delivery;
  /** Throws AM4509 when the delivery is not this envelope's shape. */
  unwrap(delivery: Delivery): Message<P>;
}

/** The message a request carries, as it was sent: the readable form of the body, for the exchange record. */
export interface RequestMessage<P = unknown> {
  /** The name of the envelope, or of the nested envelopes, outer first: `"pubsub-push > debezium"`. */
  readonly envelope: string;
  /** The payload that was sent. */
  readonly payload: P;
  /** The attributes that were sent. */
  readonly attributes?: Readonly<Record<string, string>>;
  /** The message id that was sent. */
  readonly id: string;
  /** The message time that was sent, ISO 8601. */
  readonly time: string;
  /** What each layer carried besides payload and attributes, keyed by layer. */
  readonly context?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

/**
 * How `HTTP.message(...)` wrote a request: the envelope, the message and the headers the envelope gave. Sending writes the
 * message again from it, and what shows the request reads the wire body back and writes a masked message with it.
 * Internal.
 */
export interface MessageDelivery {
  readonly envelope: Envelope;
  /** The message as the step gave it, with its id and time: the caller's objects, read again at each send. */
  readonly message: Message;
  readonly headers: Readonly<Record<string, string>>;
  /** The origin of the base URL the message was written for: what writing it again adds belongs there. */
  readonly origin?: string;
}

/**
 * Declares an envelope: the two functions, and a name. Returns the envelope as given; it checks the definition has what
 * an envelope needs, so a mistake is found where the envelope is defined and not at its first use.
 *
 * @example
 * ```ts
 * import { defineEnvelope } from "@autometa/http/envelopes";
 *
 * export const lineDelimited = defineEnvelope({
 *   name: "line-delimited",
 *   wrap: (message) => ({ body: `${JSON.stringify(message.payload)}\n`, headers: { "content-type": "application/x-ndjson" } }),
 *   unwrap: (delivery) => ({ payload: JSON.parse(String(delivery.body)) as unknown }),
 * });
 * ```
 */
export function defineEnvelope<P = unknown>(envelope: Envelope<P>): Envelope<P> {
  if (typeof envelope?.name !== "string" || envelope.name.trim() === "") {
    throw new TypeError("defineEnvelope: an envelope needs a name, such as \"pubsub-push\".");
  }
  if (typeof envelope.wrap !== "function") {
    throw new TypeError(`defineEnvelope: the envelope "${envelope.name}" needs a wrap(message) function.`);
  }
  if (typeof envelope.unwrap !== "function") {
    throw new TypeError(`defineEnvelope: the envelope "${envelope.name}" needs an unwrap(delivery) function.`);
  }
  return envelope;
}
