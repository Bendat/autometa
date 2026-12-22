---
"@autometa/http": minor
"@autometa/autometa": minor
---

A message sent or read through an envelope is shown decoded, and masked inside the envelope.

- A failed HTTP step and the `capture` attachment show `message (pubsub-push): …` and its attributes before the wire
  body. A check that reads a message in a response shows that one too.
- Declared secrets and masked fields are masked inside an envelope's data and attributes: in failures, the `capture`
  attachment and the request and response an `HTTPError` holds. A wire body that cannot be written without the value is
  withheld. What is sent and received is unchanged.
- Base64 under a `data` or `data_base64` member of any recorded body is masked inside and encoded again when it holds
  something to mask.
- `.message(...)` reads the payload and attributes when the request is sent, as `.data(...)` reads its object, for
  every envelope: a change made to them before the send is now part of a Pub/Sub push too. `request.message` is a
  copy of exactly what was sent, not the object you passed.
