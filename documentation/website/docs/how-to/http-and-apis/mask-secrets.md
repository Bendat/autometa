---
title: "Mask secrets in HTTP output"
sidebar_label: "Mask secrets"
description: "Keep tokens, passwords and signed URLs out of failures, attachments and reports: by value, by name, and with different rules for different endpoints."
slug: /how-to/http-and-apis/mask-secrets
---

# Mask secrets in HTTP output

A failed call prints its request and response, and a report keeps them. This page keeps the secrets out of that output: the values you declare, the headers, query parameters and body fields you name, and the signed URLs a redirect leads to. What your test receives is never changed.

## Before you start

You have a suite with an HTTP client from [`httpClient`](../../reference/api/http-client.md#the-httpclient-fixture), and you run it with `autometa run`. Autometa masks in two ways, and a page of output is usually masked by both:

| | By value | By name |
| --- | --- | --- |
| It hides | every place a value appears, whatever it is called | a header, a query parameter or a JSON field, whatever its value |
| You say it with | `.secret()` in `defineEnv`, `reporting.redact`, `registerSecrets` | `mask` on the client, or `reporting.mask` in the config |
| Shows as | the name of the secret: `‹CAFE_TOKEN›` | `‹masked›` |
| Use it for | a token or key that is in an env | a value no env holds: a session id the server hands out, a field that is private in this API |
| Can be shown again | never | yes, by a narrower scope (`reveal`) |

A value that is declared is **always** masked by value, even inside a field you chose to show.

A client built without `httpClient` (`HTTP.create` in a script) masks by name too, in every error it throws: see
[what an error holds](../../reference/api/http-client.md#what-an-error-holds).

## 1. Declare the secrets you configure

A key that is a secret goes in the env, so every place it appears is masked as its name:

```ts title="src/env.ts"
import { defineEnv, e } from "@autometa/autometa/env";

export const env = defineEnv({
  CAFE_URL: e.url().default("http://localhost:4000"),
  PLAYGROUND_URL: e.url().default("http://localhost:4100"),
  CAFE_API_KEY: e.string().secret(),
});
```

A failure now shows `x-api-key: ‹CAFE_API_KEY›`. A variable that is not named like a secret (`CAFE_RELAY_ADDRESS`) is listed under [`reporting.redact`](../../reference/technical/configuration.md#reportingredact). A load masks the same values: in its records, and in every line `autometa perf` writes to the terminal, a scenario's name or a step's text from an example table included, on a dry run too. The error a load stops on is masked as well, whether the command threw it or a worker sent it.

## 2. Mask a value that no env holds

A password in a sign-in body, or a session id in a header, is not in the env: the server made it. Name it on the client:

```ts title="src/suite.ts"
import { defineSuite, httpClient } from "@autometa/autometa";

import { env } from "./env";

export const root = defineSuite({
  env,
  fixtures() {
    return {
      http: httpClient(({ env }) => ({
        baseUrl: env.CAFE_URL,
        mask: {
          headers: ["x-session-id"],
          query: ["api_token"],
          fields: ["**.password", "data.card.number"],
        },
      })),
    };
  },
});
```

Names are matched in request and response headers (without regard to case), in the query string of every URL that is recorded, and in JSON bodies by path: `*` is one key, `**` any number of them, and an array adds no level. See [masking by name](../../reference/api/http-client.md#masking-by-name) for the paths.

## 3. Mask for every client

A name that is private in the whole suite belongs in the config, so a client does not have to repeat it:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    reporting: {
      mask: { fields: ["**.password"], headers: ["x-session-id"] },
    },
  },
});
```

The config is the widest scope. A client can only add to it, or [show a name again](#4-different-rules-for-different-endpoints).

## 4. Different rules for different endpoints

A `password` may be a secret in one app and a public, documented value in another. Say it where the difference is. The config masks `**.password` for every client; the playground app documents its demo password, so its client reveals it:

```ts title="src/suite.ts"
import { defineSuite, httpClient } from "@autometa/autometa";

import { env } from "./env";

export const root = defineSuite({
  env,
  fixtures() {
    return {
      // The cafe's passwords are real: the config's mask applies, and shows ‹masked›.
      http: httpClient(({ env }) => ({ baseUrl: env.CAFE_URL })),
      // The playground documents "espresso" as its demo password: this client shows it.
      playground: httpClient(({ env }) => ({
        baseUrl: env.PLAYGROUND_URL,
        mask: { reveal: { fields: ["**.password"] } },
      })),
    };
  },
});
```

One app can differ by endpoint too. A client's `mask` is one scope, or a list of them, and a scope with `where` is for the operations it names: an `operationId` (the client needs a spec to match one) or `"METHOD /path/{param}"`:

```ts title="src/suite.ts"
httpClient(({ env }) => ({
  baseUrl: env.CAFE_URL,
  mask: [
    { fields: ["**.password"] },                                        // everywhere in this app
    { where: "POST /v1/demo/sessions", reveal: { fields: ["password"] } }, // except the documented demo sign-in
    { where: "createToken", fields: ["clientSecret"] },                 // and one more secret, for one operation
  ],
}));
```

The most specific scope decides: the config's names, then the client's, then a rule with `where`, then one request's own `mask`. A request can say what only it needs:

```ts
await http.route("orders", "o_1", "receipt").get({ mask: { reveal: { query: ["X-Goog-Signature"] } } });
```

## 5. Signed URLs

A redirect to a bucket (`https://storage.example.test/receipts/o_1.pdf?X-Goog-Signature=...`) carries its credential in the query string. These parameters are masked in every recorded URL with no setup: `X-Goog-Signature`, `X-Goog-Credential`, `X-Amz-Signature`, `X-Amz-Credential`, `X-Amz-Security-Token`, `sig`, CloudFront's `Signature` and `Policy`, a resumable upload's `upload_id` and an OAuth `access_token` in the query. The full list is in [the built-in names](../../reference/api/http-client.md#built-in-names). Only one request can show them, as above. The same goes for a URL in a `Location`, `Content-Location`, `Link` or `Refresh` header, which matters with `redirects: "manual"`, and for the session URL a resumable upload returns in `Location`. The hops themselves are recorded: see [redirects](../../reference/api/http-client.md#redirects).

## 6. Failed checks

A failed check writes what it expected, what it received and the difference between them. The same names are masked there, on both sides, and everything else is compared as usual. With `fields: ["**.token"]` on the client, this check of a sign-in

```gherkin
Then the response matches:
  """json
  { "user": "maya", "visits": 4, "token": "t-from-last-time" }
  """
```

fails like this:

```text
Expected: {"token": "‹masked›", "user": "maya", "visits": 4}
Received: {"token": "‹masked›", "user": "maya", "visits": 3}

- Expected
+ Received

  Object {
    "token": "‹masked›",
    "user": "maya",
-   "visits": 4,
+   "visits": 3,
  }

a masked field differs: $.token
```

When the masked value is all that differs, there are no two sides to show, and the failure says only where to look:

```text
matches(expected)
Expected the received value to match

a masked field differs: $.token
```

This holds for checks of the body, of a message and its attributes, and of a header (`a masked header differs: x-session-id`), and for base64 under a `data` or `data_base64` member, which is masked inside.

What a check expected at a masked name is hidden too, whether or not anything was received there, and however it is written: a value, a `RegExp` or `#regex` marker, `is.stringContaining(...)`, the value given to `toHaveHeader`. Only a matcher that names nothing but a kind of value, such as `is.any(Number)`, stays, where the received value is not of that kind. So this check of a response that has no token

```ts
check: (res) => ensure(res.data).toEqual({ user: "maya", token: "t-from-last-time" });
```

fails with `"token": "‹masked›"` on the expected side.

A [mapped check](./mapped-http-steps.md) with its own `check` function chooses what it compares. When it compares a masked value, or a part of the body that holds one, its failure names the field and does not quote it, and a masked value written into any other error it throws is replaced by `‹masked›`. That last step finds the value by its text, so it leaves very short values (under three characters) alone. So is every failure held inside another, at any depth, and the outer one keeps what it says of itself: the attempts and last value of `ensure.eventually`, the list and labels of `ensure.all`, the error a `toThrow` or `rejects` was given, and an error's `cause`. `toSatisfyAll` and `toSatisfyAny` copy each element's failure into their own words, so where those name something a mask hides they keep only the count. A value the function built, or a response it asked for itself, is masked by the same names. A list it took out of the response (`pluck`, `map`) that holds a masked value shows neither side. The cells of a table are written into the failure's words alone, so a failed `toMatchTable` with a column, or a key inside a cell, that a mask may hide says which name that is and shows no rows. A column is read as the matcher reads it, so `Access Token` is masked wherever `accessToken` is. A mask whose path ends in `*` or `**` may hide any name, so under one no failed table shows its rows.

Last, the finished words are searched for what you expected under a name a mask could reach from anywhere in a body, and each such value is replaced, however the matcher came to write it. That errs towards hiding: under `data.card.number`, a value you expected under `number` or `card.number` reads `‹masked›` even where you compared something else, and under a mask that ends in `*` or `**` so does a value you expected under any key. A key no mask could reach keeps its value, and values under three characters are left alone.

If a failure cannot be written again, for example because a matcher of your own throws when it meets `‹masked›`, you still get the failure and not an error from the masking: it keeps its original words, with the hidden values replaced by their text as above.

## Check it worked

Turn `capture` on for the client (`httpClient({ capture: true, ... })`) and run a scenario that signs in and downloads a receipt. The attachment under the step shows the masks, and what was shown on purpose:

```text
POST https://cafe.example.test/v1/sessions?api_token=‹masked›
> x-session-id: ‹masked›

{"user":"maya","password":"‹masked›"}

201 Created (31 ms)
< x-session-id: ‹masked›

{"token":"‹masked›","data":{"card":{"number":"‹masked›","brand":"visa"}}}
```

```text
GET https://cafe.example.test/orders/o_1/receipt

302 → https://cafe.example.test/files/o_1
302 → https://storage.example.test/receipts/o_1.pdf?X-Goog-Signature=‹masked›&X-Goog-Credential=‹masked›
200 OK (48 ms, 2 redirects)
```

A value a scope revealed ends the text with `shown by rule: body field password`, and the report lists it under *Shown by rule*. Nothing in the run's `run.ndjson` or the report holds the values.

## What it does not mask

- A value you build or transform yourself and then print with `console.log`.
- Form-encoded bodies: their fields are text, not JSON paths. Declare the value, or mask the parameter in a URL.
- A body that is not JSON where JSON was expected: the excerpt an [`AM4110`](../../reference/technical/error-codes.md#am4110) quotes has no fields to name, so it is masked by value (and in the query of any URL in it) only.
- Base64 or another encoding of your own in a body. What an envelope carries is read (a message sent with `.message(...)` or read by a message check, and base64 under a `data` or `data_base64` member of any body: see [what is masked in a message](./test-an-event-consumer.md#what-is-masked-in-a-message)); base64 elsewhere is not decoded.
- A secret you never declared that is not behind a name you gave.
- A value behind a name, copied to a place no name covers: a token a response repeats under `echo`, or one you saved and expect under another field.
- What you expected of a single field read out of a response that does not have it: `ensure(res.data.token).toBe("t-1")` reads `undefined`, which says nothing of where it came from. Check the object that holds it instead: `ensure(res.data).toHaveProperty("token", "t-1")`.
- Assertions your own steps make on a response, and `ensure.soft` in a `check` function outside `ensure.all`: their words are masked by value only. Declare the value, or assert through the response steps.

## Related

- [HTTP client: masking by name](../../reference/api/http-client.md#masking-by-name)
- [`reporting.mask`](../../reference/technical/configuration.md#reportingmask) and [`reporting.redact`](../../reference/technical/configuration.md#reportingredact)
- [Redaction in the Messages stream](../../reference/technical/messages.md#redaction)
- Errors: [`AM4114`](../../reference/technical/error-codes.md#am4114), [`AM4115`](../../reference/technical/error-codes.md#am4115)
