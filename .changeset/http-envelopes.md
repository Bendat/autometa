---
"@autometa/http": minor
"@autometa/autometa": minor
---

Envelopes: send and read the layers of a message delivered over HTTP. `@autometa/http/envelopes` (and `@autometa/autometa/http/envelopes`) exports `defineEnvelope`, `nest`, `pubsubPush`, `cloudEvents.structured`, `cloudEvents.binary`, `debezium` and `EnvelopeError`. An envelope is a name with `wrap(message)`, which gives the body and headers of one layer, and `unwrap(delivery)`, which reads them back. `nest(outer, inner)` composes two: `nest(pubsubPush({ subscription }), debezium())` is a Debezium change event inside a Pub/Sub push, and a binary CloudEvent around a Pub/Sub push is what Eventarc delivers.

`HTTP.message(envelope, message)` derives a client that sends the message as the envelope writes it, and keeps the readable message on the request as `request.message`.

`unwrap` also gives what a layer carries besides the payload in `context` (a CloudEvent's `type`, `source` and `subject`, a Pub/Sub message's `subscription`), and `wrap` reads it, so one message can set its event type.

An `unwrap` of a delivery that is not the envelope's shape, and a `wrap` of a message the envelope cannot carry, fail with the new `AM4509`, which names the envelope, what it expected and what it found. Adds the how-to "Test an event consumer", the envelopes API reference and a section in the HTTP client reference.
