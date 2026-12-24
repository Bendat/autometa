---
title: "Test an event consumer"
sidebar_label: "Test an event consumer"
description: "Send a Debezium change event inside a Pub/Sub push, a CloudEvent or your own delivery to a service over HTTP, and read one back, with envelopes."
slug: /how-to/http-and-apis/test-an-event-consumer
---

# Test an event consumer

A service that consumes events over HTTP receives a POST whose body is not the data you care about. A Debezium change event sits inside a Pub/Sub message, the message sits inside a push delivery, and a platform such as Eventarc may wrap that push in a CloudEvent. This page shows how to send each layer from a test, and read one back, with **envelopes**.

An envelope is two pure functions and a name: `wrap(message)` gives the body and headers of one layer, and `unwrap(delivery)` reads them back. Nothing is sent by an envelope: the request goes through your HTTP client, so the exchange is recorded and checked like any other. This page names each layer by what it is:

| Layer | What it is | Envelope |
| --- | --- | --- |
| Debezium change event | `{ before, after, source, op, ts_ms }`, the value of a change a Debezium connector captured | `debezium()` |
| Pub/Sub message | the base64 `data`, the attributes, the message id and the publish time | inside `pubsubPush(...)` |
| push delivery | the body a push subscription POSTs: `{ message, subscription }` | `pubsubPush({ subscription })` |
| CloudEvent | the event, in structured or binary content mode | `cloudEvents.structured(...)`, `cloudEvents.binary(...)` |

## Before you start

You need a client for the service under test (see [the HTTP client](../../reference/api/http-client.md)). Declare it as a fixture, with its address in the env:

```ts title="src/suite.ts"
import { defineEnv, defineSuite, e, httpClient } from "@autometa/autometa";

export const root = defineSuite({
  env: defineEnv({ SHOP_URL: e.url().default("http://localhost:8080") }),
  fixtures() {
    return { http: httpClient(({ env }) => ({ baseUrl: env.SHOP_URL })) };
  },
});
```

The sends below run inside a step, where `http` comes from the world. The imports are:

```ts
import { HTTP } from "@autometa/autometa";
import { cloudEvents, debezium, defineEnvelope, nest, pubsubPush } from "@autometa/autometa/http/envelopes";
```

## 1. Send a Debezium change inside a Pub/Sub push

The example is a service that keeps a copy of a table up to date. Debezium captures each change of the `products` table, Pub/Sub carries it, and a push subscription POSTs it to the service. To test the service, send what the subscription would send.

`nest(outer, inner)` puts the delivery around the payload. `pubsubPush` is the delivery, `debezium()` is the payload:

```ts
const productChanges = nest(
  pubsubPush({ subscription: "projects/local-project/subscriptions/product-changes" }),
  debezium()
);

const response = await http
  .route("catalogue", "products")
  .message(productChanges, {
    payload: {
      op: "u",
      before: { id: 7, name: "Espresso" },
      after: { id: 7, name: "Lisboa" },
      source: { connector: "mysql", db: "shop", table: "products", file: "mysql-bin.000003", pos: 4711, row: 0 },
    },
    attributes: { origin: "binlog" },
  })
  .post();
```

The body the service receives is the push delivery:

```json
{
  "message": {
    "data": "eyJiZWZvcmUiOns...",
    "attributes": { "origin": "binlog" },
    "messageId": "7f3c...",
    "message_id": "7f3c...",
    "publishTime": "2026-12-14T10:00:00.000Z",
    "publish_time": "2026-12-14T10:00:00.000Z"
  },
  "subscription": "projects/local-project/subscriptions/product-changes"
}
```

`data` is the base64 text of the Debezium change event. The `content-type` header is `application/json`.

What `.message(envelope, message)` does:

- It asks the envelope for the body and headers, and sets them on a client derived from this one. The client you called it on is not changed.
- It keeps the readable message (the payload and attributes you gave, with the id and time that were sent) on the request, beside the body on the wire.
- It reads your payload and attributes when the request is sent, as `.data(...)` does. What is kept and shown is a copy of what went out, so changing your object after the send changes neither.
- A header you set after it wins, as for any request. A later `.data(...)` or `.raw(...)` replaces the body, and drops the message.
- An object body is sent as JSON. Text and bytes are sent exactly as the envelope wrote them.

### What a message is

A message has a `payload` and, optionally, `attributes`, an `id` and a `time`. The id is generated when you leave it out, and the time is now. Attributes go where the layers can carry them: with `nest`, they go to the inner envelope when it has a place for them (Pub/Sub has: they are the message's attributes), else to the outer one. So the `origin` attribute above is a Pub/Sub attribute, and a Debezium change event has none.

### What `debezium()` fills in

The Debezium change event has `before` and `after` as `null` when a change leaves them out: a create has no `before`, a delete has no `after`. `debezium()` writes them the same way, and takes `ts_ms` from the message's time when the change has none, so you only write what the test is about:

```ts
.message(productChanges, {
  payload: { op: "c", after: { id: 8, name: "Flat white" }, source: { table: "products" } },
})
```

An `op` Debezium does not write (`c` create, `u` update, `d` delete, `r` snapshot read, `t` truncate), or a change with no `source`, is refused with [`AM4509`](../../reference/technical/error-codes.md#am4509) before anything is sent.

## 2. Read a message back

`unwrap` is the reverse of `wrap`. Use it where a service hands you an enveloped message: the Pub/Sub emulator's pull answer, a mock server's request journal, a test endpoint that lists what the service published.

```ts
const pulled = await http
  .route("v1", "projects", "local-project", "subscriptions", "product-events:pull")
  .post<{ receivedMessages: Array<{ ackId: string; message: unknown }> }>();

const message = productChanges.unwrap({ body: pulled.data.receivedMessages[0] });

message.payload; // the Debezium change event
message.attributes; // { origin: "binlog" }
message.id; // the Pub/Sub message id
message.time; // the publish time
```

`unwrap` takes the delivery as `{ body, headers }`, and peels the layers in reverse: the push delivery first, then the Debezium change event inside it. The body may be a parsed object, JSON text or bytes. `pubsubPush` also reads a bare message (`{ data, attributes }`, or `{ attributes }` alone) and one element of the emulator's pull answer (`{ ackId, message }`), as above.

A Pub/Sub message has no content type, so `unwrap` reads the payload as parsed JSON when the bytes are JSON, else as text, else as bytes. A text payload that happens to be valid JSON, such as `"42"`, comes back as the number. If that matters, put the text inside an object.

## 3. What Eventarc sends

Eventarc delivers a Pub/Sub trigger as a binary CloudEvent whose body is the Pub/Sub push body. That is not an envelope of its own: it is the two layers nested, which you write out where you need it:

```ts
const eventarc = nest(
  cloudEvents.binary({
    type: "google.cloud.pubsub.topic.v1.messagePublished",
    source: "//pubsub.googleapis.com/projects/local-project/topics/product-changes",
    datacontenttype: "application/json; charset=utf-8",
  }),
  pubsubPush({ subscription: "projects/local-project/subscriptions/eventarc-product-changes" })
);

await http.route("events").message(eventarc, { payload: { hello: "world" } }).post();
```

The headers are the CloudEvent's (`ce-specversion`, `ce-id`, `ce-type`, `ce-source`, `ce-time`, and `content-type`), and the body is the push delivery. The message id becomes `ce-id` and the time `ce-time`. Nest a third layer to send a Debezium change event through Eventarc:

```ts
const eventarcProductChanges = nest(eventarc, debezium());
```

### Check the delivery's own fields: the context

A message also has a `context`, which holds what a layer carries besides the payload and the attributes. `unwrap` fills it in, so a test can assert on the event type or the subscription:

```ts
const message = eventarcProductChanges.unwrap({ body, headers });

message.context?.cloudevents?.type; // "google.cloud.pubsub.topic.v1.messagePublished"
message.context?.pubsub?.subscription; // "projects/local-project/subscriptions/eventarc-product-changes"
```

`wrap` reads the same keys, so one message can set its own event type, where the envelope's options give the default: `{ payload, context: { cloudevents: { type: "google.cloud.product.v1.deleted" } } }`. The keys are `cloudevents` and `pubsub`, and each layer reads only its own, so nested layers keep both. See [the context table](../../reference/api/http-envelopes.md#context).

## 4. Send a CloudEvent

`cloudEvents.structured` and `cloudEvents.binary` follow CloudEvents 1.0 and its HTTP binding. Both take a `type` and a `source`, and optionally a `subject` and a `datacontenttype`:

```ts
const productUpdated = cloudEvents.structured({ type: "com.example.product.updated", source: "/shop/products" });

await http
  .route("events")
  .message(productUpdated, { payload: { id: 7 }, attributes: { tenant: "acme" } })
  .post();
```

- **Structured** sends the whole event as the body with the `application/cloudevents+json` content type: `specversion`, `id`, `type`, `source`, `time`, `datacontenttype` and `data`. Bytes are sent as `data_base64`.
- **Binary** sends the attributes as `ce-` headers and the payload as the body. Header values are percent-encoded as the binding says, so a space, a quote, a percent sign and any character outside printable ASCII are written as `%XX`.
- The message's attributes are CloudEvents **extension attributes**. A name must be lower-case letters and digits, and cannot be one of the context attributes (`id`, `type`, `source`, `subject`, `time`, `datacontenttype`, `dataschema`). A name that breaks either rule is refused with `AM4509`.
- Without a `datacontenttype`, it follows the payload: `application/json` for an object, `text/plain` for text, `application/octet-stream` for bytes.

## 5. Write an envelope of your own

`defineEnvelope` declares one. It is a name, a `wrap` and an `unwrap`; it has no dependency, and the shipped envelopes are made the same way:

```ts
import { EnvelopeError, defineEnvelope } from "@autometa/autometa/http/envelopes";

export const auditEnvelope = defineEnvelope({
  name: "audit-record",
  wrap: (message) => ({
    body: { recordId: message.id, recordedAt: message.time, record: message.payload },
    headers: { "x-envelope": "audit-record" },
  }),
  unwrap: (delivery) => {
    const body = delivery.body as { recordId?: string; recordedAt?: string; record?: unknown } | undefined;
    if (typeof body !== "object" || body === null || !("record" in body)) {
      throw new EnvelopeError("audit-record", "a body with a 'record'", delivery);
    }
    return { payload: body.record, id: body.recordId, time: body.recordedAt };
  },
});
```

It is used like the others, alone or inside `nest`. Set `carriesAttributes: true` on an envelope that has a place for the message's attributes, so `nest` hands them to it.

## 6. When a delivery is the wrong shape

`unwrap` of a delivery that is not the envelope's shape fails with `AM4509`, and the message says what was expected and what was found:

```text
AM4509: the delivery is not a pubsub-push message: expected a push body ({ message, subscription }), a bare message ({ data, attributes }) or a pull answer ({ ackId, message }), found an object with the keys specversion, id, type, source, data.
```

With nested envelopes, the message names the layer that did not fit, so a push delivery that holds something other than a Debezium change event names `debezium`.

## 7. From steps

The HTTP steps send and check "the message" without code. Give the pack the envelope, and the feature says what is in the message: see [messages in envelopes for technical steps](./technical-http-steps.md#messages-in-envelopes) and [for mapped steps](./mapped-http-steps.md#messages-in-envelopes).

```ts
import { pubsubPush } from "@autometa/autometa/http/envelopes";
import { httpSteps } from "@autometa/autometa/http/steps";

export const root = defineSuite({
  // ...the `http` fixture
  use: [
    httpSteps.with({
      payloadDir: "payloads",
      envelope: pubsubPush({ subscription: "projects/shop-project/subscriptions/catalogue" }),
    }),
  ],
});
```

```gherkin
Given the message is the file "product-change.json" with:
  | op         | u      |
  | after.name | Lisboa |
When I POST /products
Then the status is 200
```

## 8. What a failure and the report show

Nobody should have to decode base64 to learn what was sent. When a message was sent through an envelope, a failed step and the [`capture`](../../reference/api/http-client.md#the-httpclient-fixture) attachment in the report show the decoded message and its attributes first, and the body on the wire after them:

```text
  → POST http://localhost:8080/products
    content-type: application/json
    message (pubsub-push): {"sku":"ESP-1","token":"‹SHOP_TOKEN›"}
    attributes: {"origin":"binlog"}
    wire body: {"message":{"data":"eyJza3UiOiJFU1AtMSIsInRva2VuIjoi4oC5U0hPUF9UT0tFTuKAuiJ9","attributes":{"origin":"binlog"},"messageId":"fbf07268-f734-4596-8533-2769cea0f1b9", ... },"subscription":"projects/shop-project/subscriptions/catalogue"}
  ← 200 OK   4 ms
```

A check that reads a message in a response ([the steps](./technical-http-steps.md#messages-in-envelopes) above) shows it the same way, under the response:

```text
  ← 200 OK   1 ms
    message (pubsub-push) at "receivedMessages[0]": {"sku":"ESP-1","price":3}
    wire body: {"receivedMessages":[{"ackId":"a-1","message":{"data":"eyJza3UiOiJFU1AtMSIsInByaWNlIjozfQ==","messageId":"m-1"}}]}
```

### What is masked in a message

[Masking](./mask-secrets.md) reads inside the envelope, so a secret in the message's data or attributes is in neither the message nor the wire body:

- A `.secret()` value or one you registered shows as its name (`‹SHOP_TOKEN›` above, whose `data` is the base64 of the masked message, not of what was sent).
- A `fields` mask names paths of the decoded message, so `mask: { fields: ["password"] }` masks `password` in the payload. It applies to the attributes by their names too.
- A mask of the wire body or of a header as it is written (`message.data`, `message.attributes`, `data.card` in a structured CloudEvent, the header `ce-session`) hides the same value in the decoded message, in a request and in a response.
- When such a mask applies, a part of the message that your own envelope writes but does not read back cannot be checked against it, so that part shows as `‹masked›`. An `unwrap` that returns everything `wrap` was given avoids this.
- When the wire body holds a masked value and cannot be written without it (an envelope that refuses the masked message, or a response whose envelope keeps its data somewhere of its own), it shows as `‹withheld: it holds a masked value›`, and the message above it shows what can be shown.

Only what is shown is changed: the request is sent as the envelope wrote it, and the response your test reads is as it arrived. The exchange record in the Messages stream holds no values at all, so it has no message either. The request on an `HTTPError` from `httpClient()` has `message` and the body masked in the same way.

## What this page does not cover

An envelope turns data into a delivery and back. Receiving a message later, on a subscription, is not an HTTP call and is not what `unwrap` is for. For the exact exports and signatures, see [the envelopes reference](../../reference/api/http-envelopes.md).
