---
"@autometa/messages": minor
---

Add `@autometa/messages/testing`, a test-only entry for the owners of reserved media types: `validateRecord(schema, value)` lists what is wrong with a record, `assertValidRecord` throws on it, and `recordsOf(envelopes, mediaType)` reads the records of one media type out of a Messages stream. It checks against a draft 2020-12 JSON Schema with `ajv` (a new optional peer dependency, installed only by packages that import this entry; the main entry never touches it). The scenario-outcome record is now checked against its schema from what the mapper really writes.

The reserved HTTP exchange record, schema and `httpExchangeAttachment` helper move out of this package: `@autometa/http` owns that record now. `HTTP_EXCHANGE_MEDIA_TYPE` stays, so a reader can still recognise the attachment. Nothing wrote or read the reserved shape, and this package has not been released.
