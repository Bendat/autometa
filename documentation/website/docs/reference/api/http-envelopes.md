---
title: "HTTP envelopes"
sidebar_label: "HTTP envelopes"
description: "defineEnvelope, nest, pubsubPush, cloudEvents, debezium, HTTP.message and the error AM4509."
slug: /reference/api/http-envelopes
---

# HTTP envelopes

An envelope writes one layer of a message delivered over HTTP, and reads it back. This page lists the exports of `@autometa/autometa/http/envelopes` (the same module is `@autometa/http/envelopes`) and `HTTP.message`. For how to use them, see [Test an event consumer](../../how-to/http-and-apis/test-an-event-consumer.md).

## Import

```ts
import {
  cloudEvents,
  debezium,
  defineEnvelope,
  EnvelopeError,
  nest,
  pubsubPush,
  type Delivery,
  type Envelope,
  type Message,
} from "@autometa/autometa/http/envelopes";
```

## Types

```ts
interface Message<P = unknown> {
  readonly payload: P;
  readonly attributes?: Readonly<Record<string, string>>; // Pub/Sub attributes, CloudEvents extension attributes
  readonly id?: string; // generated when left out
  readonly time?: string; // ISO 8601; now when left out
  readonly context?: Readonly<Record<string, Readonly<Record<string, unknown>>>>; // what a layer carries besides these, by layer
}

interface Delivery {
  readonly body: unknown; // a string or bytes is sent as it is; anything else as JSON
  readonly headers?: Readonly<Record<string, string>>; // names in lower case
}

interface Envelope<P = unknown> {
  readonly name: string; // "pubsub-push": shown in errors
  readonly carriesAttributes?: boolean; // has a place for the message's attributes (default false)
  wrap(message: Message<P>): Delivery;
  unwrap(delivery: Delivery): Message<P>; // throws AM4509 when the delivery is not this envelope's shape
}
```

## Context

`context` is what a layer carries besides the payload and the attributes, keyed by the layer. `unwrap` fills it in with what the delivery says, so a test can assert on it. `wrap` reads the same keys, so one message can set the event type of its CloudEvent where the envelope's options give the default. A key no layer owns is ignored, and so is a value that is not text.

| Key | Layer | Members |
| --- | --- | --- |
| `cloudevents` | `cloudEvents.structured`, `cloudEvents.binary` | `specversion`, `id`, `type`, `source`, `subject`, `time`, `datacontenttype`, `dataschema` |
| `pubsub` | `pubsubPush` | `subscription`, `messageId`, `publishTime`, `orderingKey`, `ackId`, `deliveryAttempt` |

On `wrap`, `type`, `source`, `subject`, `datacontenttype` and `dataschema` of `cloudevents`, and `subscription` and `orderingKey` of `pubsub`, override the envelope's options for that message. The id and the time always come from the message's `id` and `time`, so the other members are read only. `debezium()` has no context: the change event holds all it says. With `nest`, the message's context goes to every layer and the contexts that come back are merged, so a Pub/Sub push in a CloudEvent reads back with both keys:

```ts
const read = eventarc.unwrap(delivery);
read.context?.cloudevents?.type; // "google.cloud.pubsub.topic.v1.messagePublished"
read.context?.pubsub?.subscription; // "projects/local-project/subscriptions/eventarc-product-changes"
```

```ts
// one message with its own event type
eventarc.wrap({ payload, context: { cloudevents: { type: "google.cloud.pubsub.topic.v1.messagePublished" } } });
```

## `defineEnvelope(envelope)`

Returns the envelope it is given, after checking it has a non-empty `name`, a `wrap` and an `unwrap`. A missing part throws a `TypeError` that names it. `wrap` runs when a message is given and again each time it is sent, so it should write the same delivery for the same message, and have no side effects.

## `nest(outer, inner)`

Puts a delivery (`outer`) around a payload (`inner`) and returns an envelope named by its layers, outer first: `"pubsub-push > debezium"`.

| | |
| --- | --- |
| `wrap(message)` | the inner envelope writes the message; its body is the payload of the message the outer envelope writes. The result is the outer envelope's body and headers. The inner envelope's headers are not part of the delivery. |
| `unwrap(delivery)` | the outer envelope reads the delivery, then the inner envelope reads the payload the outer gave. The result is the outer's message with the inner's payload, and the id, time and attributes the inner gives, if it gives any. |
| attributes | go to the inner envelope when it has `carriesAttributes: true`, else to the outer one |
| `id`, `time` | resolved once (generated when left out) and given to both layers |

The result is an envelope, so it nests again.

## `pubsubPush({ subscription, orderingKey? })`

The push delivery of a Pub/Sub message: `{ message, subscription }`.

| Message | Written as |
| --- | --- |
| `payload` | `message.data`, the base64 text of its bytes: an object is JSON, text is UTF-8, bytes are bytes |
| `attributes` | `message.attributes`, when there are any |
| `id` | `message.messageId` and `message.message_id` |
| `time` | `message.publishTime` and `message.publish_time` |
| `orderingKey` option, or `context.pubsub.orderingKey` | `message.orderingKey` |
| `subscription` option, or `context.pubsub.subscription` | `subscription` |

Headers: `content-type: application/json`. `unwrap` reads a push body, a bare message (`{ data, attributes }`) and one element of the emulator's pull answer (`{ ackId, message }`), from an object, JSON text or bytes, and reads either spelling of the id and the time. The payload is read as parsed JSON when the bytes are JSON, else as text, else as bytes. The `pubsub` context has the subscription, the message id and the publish time, and the ack id and the delivery attempt when the delivery has them. `carriesAttributes` is `true`.

## `cloudEvents.structured(options)` and `cloudEvents.binary(options)`

Options: `type` and `source` (required), `subject`, `datacontenttype`. Without `datacontenttype`, it follows the payload: `application/json` for an object, `text/plain` for text, `application/octet-stream` for bytes. The message's attributes are extension attributes; `carriesAttributes` is `true`.

| | structured | binary |
| --- | --- | --- |
| Content type | `application/cloudevents+json` | the event's `datacontenttype` |
| Context attributes | members of the body: `specversion`, `id`, `type`, `source`, `time`, `subject`, `datacontenttype` | `ce-` headers: `ce-specversion`, `ce-id`, `ce-type`, `ce-source`, `ce-time`, `ce-subject`; values percent-encoded |
| Payload | `data` (a JSON value for a JSON content type, text otherwise), or `data_base64` for bytes | the body |
| Extension attributes | members of the body | `ce-<name>` headers |

An extension attribute whose name is not lower-case letters and digits, or is a context attribute, is refused with `AM4509` on `wrap`. `unwrap` requires `specversion` `1.0`, `id`, `type` and `source`, reads header names in any case, and reads a body that is an object, JSON text or bytes. `unwrap` gives the event's `type`, `source`, `subject`, `id`, `time`, `specversion` and the rest of its context attributes in the `cloudevents` context, and its extension attributes as `attributes`. Modelled on CloudEvents 1.0.2: the JSON event format and the HTTP protocol binding.

## `debezium()`

A Debezium change event as a payload. It writes the body only, with no headers, so it is used inside a delivery with `nest`. The change is:

```ts
interface DebeziumChange {
  op: "c" | "u" | "d" | "r" | "t";
  before?: Record<string, unknown> | null; // null when left out
  after?: Record<string, unknown> | null; // null when left out
  source: Record<string, unknown>; // connector, db, table, file, pos, row ...
  ts_ms?: number; // the message's time when left out
  [other: string]: unknown;
}
```

`wrap` refuses a payload that is not an object, an `op` that is not one of those, and a change with no `source`, each with `AM4509`. `unwrap` reads the event, and also the `{ schema, payload }` form a JSON converter writes with schemas enabled. Modelled on the change event values of the Debezium connector for MySQL, Debezium documentation 3.7.

## `EnvelopeError`

The error of [`AM4509`](../technical/error-codes.md#am4509). `new EnvelopeError(envelope, expected, found)` builds the message of an unwrap that failed: `found` is the delivery or text saying what was found. With no `found`, `expected` is the reason a message cannot be written. It has `code` (`"AM4509"`) and `envelope`.

## `HTTP.message(envelope, message)`

Derives a client that sends `message` as the envelope delivers it: the body and headers come from `envelope.wrap(message)`, an object body is sent as JSON (a `null`, boolean or number body as JSON text, under `application/json` unless the delivery sets a content type), and text and bytes as they are. The readable message (`{ envelope, payload, attributes?, id, time }`, with the id and time that were sent) is set on the request as `request.message`. A later `.data(...)` or `.raw(...)` replaces the body and removes it. The client it is called on is not changed.

The message is read when the request is sent, as `.data(...)` reads its object. `envelope.wrap` runs when `.message(...)` is given, so a message it cannot write is refused there, and again for each attempt that is sent: a change to your payload or attributes made between the two is sent. What `request.message` holds is a copy taken from that same reading (a class instance is the plain object that was sent), so it, the body and what is shown agree, and changing your object after the send changes none of them.

```ts
const payload = { id: 7, name: "Espresso" };
const client = http.route("events").message(push, { payload });
payload.name = "Lisboa";
await client.post(); // sends "Lisboa", and records and shows "Lisboa"
payload.name = "Porto"; // what was sent stays "Lisboa"
```

A failed step and the `capture` attachment show this message before the wire body, masked: see [what a failure and the report show](../../how-to/http-and-apis/test-an-event-consumer.md#8-what-a-failure-and-the-report-show).
