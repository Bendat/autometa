---
title: "Calls outside your API"
sidebar_label: "Calls outside your API"
description: "Send a signed URL, a storage emulator or a health check through an HTTP client that has no credentials, so the call is recorded and masked and never counted against your API."
slug: /how-to/http-and-apis/calls-outside-your-api
---

# Calls outside your API

Not every request a suite makes is to the API under test. A suite fetches a photo from a signed URL, writes a file to a storage emulator, or checks that a service answers its health route. Those calls are real, and they should be recorded like the others, but they are not the API's operations, so they must not count toward its coverage.

**The rule: a call to another origin uses its own client, built with no credentials.** Keep that client as a fixture, next to `http`, so the ledger, the report and the masking apply to its calls. Deriving from the API's client with `.withSpec(null)` is for a call to the API's own origin, such as its health route. A derived client keeps every header of the API client, including its credentials, and `.url(...)` changes only the address, so a derived client sends the API's credentials to any origin you point it at.

## Don't derive from the API client for another origin

```ts
// Don't: the API's bearer token is sent to the storage host. Masking hides it in the report, but it is still sent.
const photo = await http.withSpec(null).url(signedUrl).get();
```

## Use a client for each other origin

Give each other origin a fixture of its own, with no `headers` and no `spec`:

```ts
// In the suite's fixtures, beside `http`: a client for the storage host, with no credentials.
storage: httpClient({ baseUrl: "https://storage.cafe.example", capture: true }),
```

`with({ baseUrl })` derives a client for one address, and leaves the fixture as it was:

```ts
const photo = await storage.with({ baseUrl: signedUrl }).get();
```

Use `with` rather than `url(...)` on a shared fixture: `url(...)` changes the client it is called on, so the next step would call the signed URL's address.

## Signed URLs

The signed URL is the address of the call, and the fixture has no credentials to send, so none goes to the storage host. The signature is in the URL, so it is masked in the record and in the step's capture, as every URL is:

```ts
const photo = await storage.with({ baseUrl: signedUrl }).get();
```

## Storage emulators

A local emulator is another origin, so it gets its own fixture:

```ts
// In the suite's fixtures: a local storage emulator, with no credentials.
emulator: httpClient({ baseUrl: "http://localhost:4443", capture: true }),
```

```ts
const object = await emulator.route("storage/v1/b/photos/o/latte.jpg").get();
```

## Health checks

A health check is a call to the API's own origin, so the derived client is right here, and it sends the API's credentials to the API, as it should:

```ts
// The API's own origin: `http` is the client, so this checks https://shop.example.test/health.
const health = await http.withSpec(null).route("health").get();
```

## Retries

A fixture does not inherit the retry settings of `http`, so give each one its own. A call that fails once is then retried the same way:

```ts
storage: httpClient({
  baseUrl: "https://storage.cafe.example",
  capture: true,
  retry: { attempts: 3, delay: 200 },
}),
```

The record of a call that succeeded on its second try has `attempts: 2`, as the record of any other call does.

## What the report and the coverage say

In the report, the call is a step's HTTP exchange like any other. Its record has no `spec`, `specHash`, `operationId` or `template`, and its `match` is `undocumented`. The masking applies to it: a signed URL's parameters (`X-Goog-Signature`, `X-Amz-Signature`, `Signature` and the rest of the built-in names) are masked in the ledger record and in the capture of the step, as they are for every client.

In the coverage, the exchange is not matched to an operation and is not a finding. It is counted in `skipped.withoutSpec`, which the Markdown and the Coverage tab show as "exchanges made by a client with no spec", and the figures for the API are unchanged. [Measure API coverage](./openapi-coverage.md#how-it-is-counted) gives the rule.

## When a call is counted

A call counts toward an API's coverage only when the client that made it has that API's spec. So the API client keeps its spec, and every other origin gets a client with no spec and no credentials. A derived client with `.withSpec(null)` is for the API's own origin, where the spec is the only thing to take off.
