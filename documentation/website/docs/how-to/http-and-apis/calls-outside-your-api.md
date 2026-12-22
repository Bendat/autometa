---
title: "Calls outside your API"
sidebar_label: "Calls outside your API"
description: "Send a signed URL, a storage emulator or a health check through the same HTTP client, with withSpec(null), so the call is recorded and masked and never counted against your API."
slug: /how-to/http-and-apis/calls-outside-your-api
---

# Calls outside your API

Not every request a suite makes is to the API under test. A suite fetches a photo from a signed URL, writes a file to a storage emulator, or checks that a service answers its health route. Those calls are real, and they should be recorded like the others, but they are not the API's operations, so they must not count toward its coverage.

Send them through the same HTTP client, with `.withSpec(null)`. The exchange is recorded in the ledger and the report, its signed-URL parameters are masked, and the client's retry settings apply. It is counted as "without a spec" in the coverage, never against the API's operations.

## Do not use `fetch`

A raw `fetch` works, and it is invisible to Autometa:

```ts
// Not this: the call has no ledger record, is not in the report, and a signature in the URL is not masked.
const response = await fetch(signedUrl);
```

The same client, with no spec, is the fix:

```ts
// This: recorded, masked, retried by the client's settings, and outside the spec's coverage.
const photo = await http.withSpec(null).url(signedUrl).get();
```

`withSpec(null)` returns a new client and leaves `http` as it was, so the spec, the base URL and the headers of the API client are the same for the next step. `url(...)` gives the derived client a full address for this one call.

## Health checks

A health check is a call to the service's own address, so use a route, not a full URL:

```ts
// The client's base URL is the service, so this checks https://shop.example.test/health.
const health = await http.withSpec(null).route("health").get();
```

## Storage emulators

A local storage emulator is addressed by its own URL, whatever the API's base URL is:

```ts
const object = await http
  .withSpec(null)
  .url("http://localhost:4443/storage/v1/b/photos/o/latte.jpg")
  .get();
```

## Retries

The derived client keeps the retry settings of the client it came from, so a call that fails once is retried the same way:

```ts
const health = await http.retry({ attempts: 3, delay: 200 }).withSpec(null).route("health").get();
```

The record of the call has `attempts: 2` when the second try succeeded, as the record of any other call.

## What the report and the coverage say

In the report, the call is a step's HTTP exchange like any other. Its record has no `spec`, `specHash`, `operationId` or `template`, and its `match` is `undocumented`. The masking applies to it: a signed URL's parameters (`X-Goog-Signature`, `X-Amz-Signature`, `Signature` and the rest of the built-in names) are masked in the ledger record and in the capture of the step, as they are for every client.

In the coverage, the exchange is not matched to an operation and is not a finding. It is counted in `skipped.withoutSpec`, which the Markdown and the Coverage tab show as "exchanges made by a client with no spec", and the figures for the API are unchanged. [Measure API coverage](./openapi-coverage.md#how-it-is-counted) gives the rule.

## When a call is counted

A call counts toward an API's coverage only when the client that made it has that API's spec. So keep the spec on the client for the API, and take it off, with `.withSpec(null)`, for every call that is not one of the API's operations. A service with an address of its own, such as a storage emulator, needs no second client: a `.url(...)` on the derived client is enough for one call.
