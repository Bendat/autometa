---
title: "Calls outside your API"
sidebar_label: "Calls outside your API"
description: "Send a signed URL, a storage emulator or a health check through a client derived from your API's: its credentials stay with your API, and the call is still recorded, masked and left out of your coverage."
slug: /how-to/http-and-apis/calls-outside-your-api
---

# Calls outside your API

Not every request a suite makes is to the API under test. A suite fetches a photo from a signed URL, writes a file to a storage emulator, or checks that a service answers its health route. Those calls are real, and they should be recorded like the others, but they are not the API's operations, so they must not count toward its coverage, and another host must not be handed the API's credentials.

**Derive a client from the API's.** A client's credentials go to the origin of its base URL (scheme, host and port) and to no other, so a derived client is safe to point anywhere. It keeps the plugins, so the ledger and the capture record the call, and it keeps the masking, the retry policy and the timeout. Take off the spec, so the call is not counted:

```ts
const photo = await http.with({ baseUrl: signedUrl, spec: null }).get();
```

`http.withSpec(null).url(signedUrl)` does the same. Use `with` or `withSpec` first on a shared fixture: `url(...)` on its own changes the client it is called on, so the next step would call the signed URL's address.

## What stays with the API

A request to another origin goes without:

- the headers `authorization`, `proxy-authorization`, `cookie`, `x-api-key` and `api-key`, whatever their case;
- the query parameters that carry a credential (`access_token`, `sig`, `Signature`, `Policy`, `upload_id` and the signed-URL `X-Goog-` and `X-Amz-` ones) that the client added with `.param(...)`;
- any header or query parameter a [`mask`](../../reference/api/http-client.md#masking-by-name) names.

It makes no difference who added them: the client's `headers`, a header factory, a plugin or an `onSend` hook. Everything else is sent, so a correlation ID or a tenant header still arrives. A credential under a name of its own, such as `x-admin-token`, is only known to be one if the client masks it, which it should anyway:

```ts
http: httpClient(({ env }) => ({
  baseUrl: env.CAFE_URL,
  headers: { "x-admin-token": env.ADMIN_TOKEN },
  mask: { headers: ["x-admin-token"] }, // masked in the report, and not sent to another origin
})),
```

## A credential for the other origin

What you give together with the other address, or set after it, is that address's own and is sent:

```ts
const report = await http
  .with({ baseUrl: "https://back-office.cafe.example", headers: { authorization: `Bearer ${backOfficeToken}` } })
  .route("reports")
  .get();
```

## Send the API's credentials there too

Two hosts sometimes take the same key. Say so with `keepCredentials: true`, on a client, a derived client or one request:

```ts
// Every call of this client, and of the clients derived from it.
const backOffice = http.with({ baseUrl: "https://back-office.cafe.example", keepCredentials: true });

// A derived client.
await http.with({ baseUrl: uploadUrl, spec: null }).keepCredentials().put();

// One request.
await http.with({ baseUrl: uploadUrl, spec: null }).put({ keepCredentials: true });
```

It is for the addresses your suite names. A redirect to another origin never carries a credential, with or without it: the server chose that address, not the suite.

## Signed URLs

The signed URL is the address of the call. Its query string, signature included, is sent as written, and the API's credentials are not sent with it. The signature is masked in the record and in the step's capture, as every URL is:

```ts
const photo = await http.with({ baseUrl: signedUrl, spec: null }).get();
```

## Storage emulators

A local emulator is another origin, so it gets none of the API's credentials either:

```ts
const object = await http
  .with({ baseUrl: "http://localhost:4443", spec: null })
  .route("storage/v1/b/photos/o/latte.jpg")
  .get();
```

## Health checks

A health check is a call to the API's own origin, so the derived client sends the API's credentials, as it should:

```ts
// The API's own origin: this checks https://shop.example.test/health.
const health = await http.withSpec(null).route("health").get();
```

## A client of its own

A second host that a suite calls often can have a named fixture, which reads better than the address at each call:

```ts
// In the fixtures of a group under the node that declares `http`.
storage: ({ http }) => http.with({ baseUrl: "https://storage.cafe.example", spec: null }),
```

A second `httpClient({ ... })` also works, when the other host needs different plugins or a different transport. It starts from nothing: it has its own retry policy, and needs `capture: true` and any plugin of yours given again.

## What the report and the coverage say

In the report, the call is a step's HTTP exchange like any other. Its record has no `spec`, `specHash`, `operationId` or `template`, and its `match` is `undocumented`. The masking applies to it: a signed URL's parameters (`X-Goog-Signature`, `X-Amz-Signature`, `Signature` and the rest of the built-in names) are masked in the ledger record and in the capture of the step, as they are for every client.

In the coverage, the exchange is not matched to an operation and is not a finding. It is counted in `skipped.withoutSpec`, which the Markdown and the Coverage tab show as "exchanges made by a client with no spec", and the figures for the API are unchanged. [Measure API coverage](./openapi-coverage.md#how-it-is-counted) gives the rule.

## When a call is counted

A call counts toward an API's coverage only when the client that made it has that API's spec. So the API client keeps its spec, and a call outside the API is made by a client with `spec: null`.
