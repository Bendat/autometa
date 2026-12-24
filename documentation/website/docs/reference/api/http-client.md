---
title: "HTTP Client"
sidebar_label: "HTTP client"
description: "The HTTP client: requests, responses, plugins, errors and the exchange ledger."
slug: /reference/api/http-client
---

# HTTP Client

The `@autometa/http` package provides a fluent, type-safe HTTP client designed for testing. It includes built-in support for retries, logging, and schema validation. Most fluent calls *derive a narrower client* (a new `HTTP` instance with additional scope), while `shared*` calls mutate the current instance.

## Derivable (Recursive) Client Model

Think of `HTTP` as a “recursive builder”: each call produces a more specific client that carries forward everything configured so far (base URL, route segments, headers, params, retry policy, hooks, schema rules, etc).

- **Derived calls** (e.g. `route`, `path`, `header`, `param`, `retry`, `returns`, `raw`) return a new client and do not affect the original.
- **Shared calls** (e.g. `sharedRoute`, `sharedHeader`, `sharedParams`, `sharedRetry`) mutate the current instance and affect all future derived clients.

This makes it natural to create a shared “API root” once, then derive “endpoint clients” per use case:

```ts
const api = HTTP.create()
  .url("https://api.example.com")
  .sharedHeaders({ Authorization: "Bearer token" })
  .sharedRetry({ attempts: 3, delay: 250 });

const users = api.route("users");        // derived
const adminUsers = users.header("X-Role", "admin"); // derived

await adminUsers.get();
```

### Deriving with `with({ ... })`

`HTTP.create({ ... })` and `client.with({ ... })` take the same settings, and `with` returns a **new client** that changes only what it is given. It is how an override or a second service is written: `http.with({ baseUrl: env.ADMIN_URL })`.

| Setting | Effect |
| --- | --- |
| `baseUrl` | the new base URL; routes written before it are joined to it |
| `headers` | added to the inherited ones; names are case-insensitive, so `Api-Key` replaces an inherited `api-key`; a value of `undefined` is skipped, so an optional env value needs no `if` |
| `timeout`, `retry` | replace the inherited setting; `null` removes it |
| `parseAs` | how every response body is read whatever its `Content-Type` says, the same as `sharedParseAs(kind)`: [reading the body](#reading-the-body-by-content-type). A request's own `.parseAs(...)` wins; `null` removes it |
| `spec` | the OpenAPI spec the ledger matches calls against: a spec object, or the name the config gives it in `openapi.specs` (see [By name](#by-name-from-the-config)); `null` removes it (read back with `client.getSpec()`) |
| `signal` | an `AbortSignal` added to the inherited ones: aborting any of them (and a per-call `abortSignal`, and the timeout) aborts the call. A call made after a signal aborted fails at once |
| `keepCredentials` | `true` sends the client's credentials to other origins than its base URL's too: [credentials and other origins](#credentials-and-other-origins) |
| `transport` | the transport of the new client |
| `redirects` | `"follow"` (the default) or `"manual"`, which returns the 3xx itself as the response: [redirects](#redirects) |
| `mask` | header names, query parameters and JSON fields to mask where an exchange is recorded: [masking by name](#masking-by-name) |

`withoutHeader(name)` returns a client without a header it inherited, in any casing of its name. `template(pathTemplate)` tags the client's request template (such as `"/orders/{id}"`) for the exchange ledger. Plugins are shared with the client it derives from, so a ledger or a plugin added to the root sees the calls of every derived client. An abort of a `signal` while a call waits out a retry's backoff ends the wait at once: the call rejects and is not retried.

```ts
const cafe = HTTP.create({ baseUrl: "https://cafe.example", headers: { "api-key": key } });
const loyalty = cafe.with({ baseUrl: "https://loyalty.example", headers: { "x-loyalty-key": other } });
// `api-key` is the cafe's credential, so the loyalty service is not sent it.
```

### Credentials and other origins

A client's credentials belong to its base URL. A request to another origin (a different scheme, host or port) is sent without them, so deriving a client for a second service or a signed URL cannot hand the first one's token over:

```ts
const cafe = HTTP.create({ baseUrl: "https://cafe.example", headers: { authorization: `Bearer ${token}` } });

await cafe.route("menu").get(); // authorization sent
await cafe.with({ baseUrl: "https://storage.example" }).get(); // not sent
await cafe.with({ baseUrl: "https://storage.example", keepCredentials: true }).get(); // sent
```

| On a request to another origin | |
| --- | --- |
| Not sent | the headers `authorization`, `proxy-authorization`, `cookie`, `x-api-key` and `api-key`; the query parameters `access_token`, `sig`, `Signature`, `Policy`, `upload_id` and the signed-URL `X-Goog-` and `X-Amz-` ones; any header or parameter [a `mask` names](#masking-by-name) |
| Whoever added it | the client's `headers` and parameters, a header factory, the headers of its transport options, a plugin's `onRequest`, an `onSend` hook |
| Sent | everything else: other headers and parameters, the query string of the address itself, and a credential given together with that address or set after it, including in one request's own options |

"The client's base URL" is the one it had when the credential was set. A credential set before the client had one, and whatever a plugin or a hook adds, belongs to the first base URL the client is given.

The same holds for each way a credential gets onto a request:

- The headers of `withOptions({ headers })` and `sharedOptions({ headers })` belong to the base URL in force when they were set.
- The headers an [envelope](#sending-a-message-through-an-envelope-with-message) wrote belong to the address `.message(...)` was called for, although the message is written again as it is sent. Call `.message(...)` after `with({ baseUrl })` to send them to the other origin.
- A value added for another origin to a list or object parameter that carries a credential is sent there on its own, without the inherited part.

`keepCredentials: true` opts back in: on `HTTP.create`, `with` or `httpClient`, on a derived client with `.keepCredentials()`, or on one request with `get({ keepCredentials: true })`. `false` turns an inherited one off. It covers the addresses a suite names; a [redirect](#redirects) to another origin never carries a credential.

A plugin that signs or authenticates under a name of its own (`x-signature`) is not recognised: name it in the client's `mask`. A custom [transport](#transports) is given the request already without the credentials, but credentials it adds itself are its own to guard.

## Basic Usage

The `HTTP` class is the entry point. Configure a shared instance and then compose requests with `.route(...)`, `.param(...)`, `.header(...)`, etc.

```ts
import { HTTP } from "@autometa/autometa";

const http = HTTP.create()
  .url("https://api.example.com")
  .sharedOptions({
    headers: { Authorization: "Bearer token" },
  });

const response = await http
  .route("users", 1)
  .header("X-Custom", "value")
  .get();

console.log(response.status); // 200
console.log(response.data); // { id: 1, name: "Alice" }
```

## Request Building

The fluent API allows you to build requests step-by-step.

### Methods

Supported methods: `get`, `post`, `put`, `patch`, `delete`, `head`, `options`, `query`. (`trace` and `connect` exist too, and `fetchWith("QUERY")` picks the method by name when it comes from data.)

```ts
await http.route("users").data({ name: "Bob" }).post();
```

### Searching with a body: `.query()`

`.query()` sends the HTTP `QUERY` method (IETF httpbis, "The HTTP QUERY Method"): a request that is safe and idempotent like `GET` but carries a body, so a search or a filter too large or too structured for a query string has somewhere to go. Give the body with `.data(...)`, exactly as for `post`:

```ts
const found = await http
  .route("orders", "search")
  .data({ status: "open", placedAfter: "2026-12-01", items: { includes: ["espresso"] } })
  .returns({ 200: OrderList, "4xx": ErrorBody })
  .query();

if (found.status === 200) {
  console.log(found.data.orders.length);
}
```

Everything else is the same as for the other verbs:

| Part of the client | With `.query()` |
| --- | --- |
| `.returns({ ... })`, `.returns<T>()` | Types and validates the response, discriminated by status. |
| `.header(...)`, `.param(...)`, `.timeout(...)`, `.sharedOptions(...)` | Apply as usual. Query parameters can sit beside the body. |
| `.retry(...)`, `.poll(...)` | Apply as usual. `QUERY` is idempotent, so a retried search is safe to send again. `poll({ method: "QUERY", ... })` polls with it. |
| `.transform(...)`, `res.expect(...)` | Work as for the other verbs; a failed check names `QUERY` in its message. |
| Plugins, hooks, the exchange ledger | See the method `QUERY`: the ledger records `"method": "QUERY"`. |
| An attached OpenAPI spec | The call matches an OpenAPI 3.2 `query` operation by method and path, see [Reference: OpenAPI](./openapi.md). |

The method has to be supported by the server and every proxy in between. The default fetch transport sends the method and the body unchanged. A server that does not know it usually answers `405` (with an `Allow` header) or `501`; the response comes back like any other, so check the status.

### Headers & Query Params

```ts
await http
  .route("search")
  .param("q", "autometa")
  .param("page", 1)
  .header("Accept", "application/json")
  .get();
```

### Query Serialization (Arrays + Objects)

Query params are serialized by Autometa (via `URLSearchParams`) before the request hits the transport, so the behaviour is consistent across Fetch and the axios recipe.

Use `sharedQueryFormat(...)` to set defaults for a client subtree, or `queryFormat(...)` for a derived one-off:

```ts
const api = HTTP.create()
  .url("https://api.example.com")
  .sharedQueryFormat({ arrayFormat: "brackets", objectFormat: "dot" });

await api
  .route("items")
  .param("tags", ["a", "b"])
  .param("filter", { owner: "me" })
  .get();
// => ?tags[]=a&tags[]=b&filter.owner=me
```

If you need a specific standard (e.g. a backend expecting `qs`-style output), provide a custom `serializer`:

```ts
api.sharedQueryFormat({
  serializer: (params) => new URLSearchParams({ ...params } as never).toString(),
});
```

### Routes

Build URLs by appending route segments. Each segment is URL-joined safely with the base URL set via `.url(...)`.

```ts
await http.route("users", 123, "posts", 456).get();
// Full URL: https://api.example.com/users/123/posts/456
```

### Path parameters with `.path({ ... })`

A route can name its variable parts as `{placeholders}`, the way an OpenAPI path does, and `.path({ ... })` fills them. The route then reads as the endpoint it is, and the same text is the template the [exchange ledger](#the-exchange-ledger) records, so a report groups every call to `/v1/jobs/{jobId}` together instead of listing a hundred different job ids.

```ts
const job = await http
  .route("v1", "orgs", "{orgId}", "jobs", "{jobId}")
  .path({ orgId: "acme", jobId: "j_1" })
  .get();
// GET https://api.example.com/v1/orgs/acme/jobs/j_1
```

- **Values are encoded.** A value is a string or a number, and is percent-encoded as one path segment, so `jobId: "a/b c"` is sent as `a%2Fb%20c` and cannot add a segment or reach another route.
- **The compiler checks the names.** The placeholders are read from the route's text. A verb on a request that still has an unfilled `{placeholder}` does not compile, and the error says `call .path({ ... }) first`. A misspelt or extra key is an error on that key.
- **Mistakes that survive the compiler are AM-coded.** A route built at run time (`http.route(...segments)`) cannot be checked by the compiler, so a placeholder with no value, or an empty string, fails with [`AM4101`](../technical/error-codes.md#am4101), and a key the route has no placeholder for with [`AM4102`](../technical/error-codes.md#am4102), which suggests the nearest placeholder (`Did you mean "jobId"?`). A request whose route still has a `{placeholder}` when it is sent fails with `AM4101` too, instead of going to a URL with braces in it.
- **It is a derive.** Fill a prefix once and reuse it: `const job = http.route("v1", "jobs", "{jobId}"); job.path({ jobId: "j_1" }).get(); job.path({ jobId: "j_2" }).delete();`. The prefix itself cannot send a request.
- **A template set by hand wins.** If you tagged the request with `.template("/orders/{id}")`, `.path` leaves it alone, and so does a `.route(...)` added after it: the template is kept as written, and is not extended with the new segments.

```ts
// A typed client keeps its placeholders in its type, so a half-filled prefix cannot be sent by mistake.
const jobs = http.route("v1", "jobs", "{jobId}");
await jobs.get();
//     ^ error: call .path({ ... }) first: the route has {placeholders} with no value yet
await jobs.path({ jobId: "j_1" }).get(); // fine
await jobs.path({ jobID: "j_1" }).get(); // error: 'jobID' does not exist in type '{ jobId: string | number }'
```

### Sending exact bytes with `.raw(...)`

`.data({ ... })` sends an object as JSON, which is right for almost every request and wrong for the one that tests how the server answers a body that is **not** JSON. `.raw(body)` sends exactly what it is given: a string, an `ArrayBuffer`, a typed array or a `Buffer`. Nothing is encoded, and no content type is added.

```ts
// A truncated body: the server should refuse it with a 400, not a 500
const res = await http.route("v1", "jobs").raw('{"batchSize":').returns<Problem>().post();
res.expect(400);

// The same bytes, declared as what they claim to be
await http
  .route("v1", "jobs")
  .header("content-type", "application/json")
  .raw('{"batchSize": 1,}') // a trailing comma is not JSON
  .post();

// Binary content, byte for byte
await http.route("v1", "uploads").header("content-type", "application/octet-stream").raw(new Uint8Array([0xff, 0xfe, 0x00])).put();
```

An explicit `.header("content-type", ...)` always wins; without one the request has no content type at all, which is itself something a server may reject. A string is sent as its UTF-8 bytes, not as a string, because the native `fetch` would otherwise add `Content-Type: text/plain;charset=UTF-8` to a string body; axios would add `application/x-www-form-urlencoded` to a body with no content type (a string or bytes alike), so the axios transport sends a raw body as bytes and turns that default off, and a view such as `bytes.subarray(1, 4)` is sent as exactly its bytes. A local-server integration spec checks what a server receives from the real `fetch` and the real axios. `.raw` and `.data` replace one another, so the last one on the chain is what is sent. Anything that is not text or bytes (an object, a number, `undefined`) fails with [`AM4106`](../technical/error-codes.md#am4106), which points to `.data(...)`: `.raw` does not guess how to encode it.

### Sending a message through an envelope with `.message(...)`

A message that a broker delivers over HTTP (a Pub/Sub push, a CloudEvent, a Debezium change event inside a push) has a body and headers of its own. `.message(envelope, message)` asks an [envelope](./http-envelopes.md) for them and sets them on the derived client, so a test writes the payload and not the delivery:

```ts
import { HTTP } from "@autometa/autometa";
import { debezium, nest, pubsubPush } from "@autometa/autometa/http/envelopes";

const push = nest(pubsubPush({ subscription: "projects/p/subscriptions/product-changes" }), debezium());
await http
  .route("catalogue", "products")
  .message(push, { payload: { op: "c", after: { id: 8 }, source: { table: "products" } } })
  .post();
```

The readable message is kept on the request as `request.message`, beside the body, and a failure or a `capture` attachment [shows it before the wire body](../../how-to/http-and-apis/test-an-event-consumer.md#8-what-a-failure-and-the-report-show). A header set after `.message(...)` wins, and a later `.data(...)` or `.raw(...)` replaces the body and removes the message. [Test an event consumer](../../how-to/http-and-apis/test-an-event-consumer.md) walks through each envelope.

## Response Handling

Each method returns an `HTTPResponse` object.

```ts
const response = await http.route("users").get();

response.status;       // number
response.statusText;   // string
response.headers;      // Record<string, string> (lowercased keys)
response.data;         // The body, read by the response's Content-Type (below)
```

### Reading the body: by `Content-Type`

The client reads a response body the way the web does: by the `Content-Type` the server sent, and never by guessing. A body that looks like JSON is not JSON unless the server says so, so a text `123` is the string `"123"`, not the number `123`.

| The response is | `response.data` is |
| --- | --- |
| a JSON type: `application/json`, and any `+json` type such as `application/problem+json` | the parsed JSON. On a success status (2xx), a body that does not parse fails with [`AM4110`](../technical/error-codes.md#am4110), which shows the status, the content type and the start of the body. On any other status the body stays text, so the status handling runs on it: a proxy's HTML `502` that kept `application/json` is a `502` (refused by `throwOnServerError`, and retried by the default 5xx rule) with the page in `response.data`, not a parse error |
| `text/*` (`text/plain`, `text/html`, `text/csv`) and XML (`application/xml`, any `+xml` type) | a `string`, decoded by the `charset` parameter (`latin1`, `iso-8859-1`, `utf-16le` and so on), UTF-8 when there is none. A charset the runtime does not know fails with [`AM4111`](../technical/error-codes.md#am4111) |
| anything else: `image/png`, `application/pdf`, `application/octet-stream`, `application/zip` | a `Uint8Array` of the bytes |
| a `204`, `205` or `304`, a response to `HEAD`, or an empty body | `undefined` |
| no `Content-Type` at all | a `string` when the bytes are valid UTF-8, and a `Uint8Array` when they are not. Never JSON: a server that leaves the header off does not get its `"123"` turned into a number |

```ts
import { HTTP } from "@autometa/autometa";

const http = HTTP.create().url("https://api.example.com");

const order = await http.route("orders", "o_1").get();
order.data;     // { id: "o_1", ... }: Content-Type: application/json

const problem = await http.route("orders", "missing").get();
problem.data;   // { title: "Not Found", status: 404 }: Content-Type: application/problem+json

const status = await http.route("health").get();
status.data;    // "123": Content-Type: text/plain, so a string, never the number 123

const report = await http.route("reports", "may.csv").get();
report.data;    // "id,total\n1,42\n": Content-Type: text/csv

const logo = await http.route("assets", "logo.png").get();
logo.data;      // Uint8Array [137, 80, 78, 71, ...]: Content-Type: image/png

const gone = await http.route("orders", "o_1").delete();
gone.data;      // undefined: a 204 has no body
```

A text response is always readable, so there is nothing to switch on. The `allowPlainText(...)` and `sharedAllowPlainText(...)` of the release candidates are gone, because they were a switch for what the `Content-Type` already says (see [Migrating to v1](../../migrating/from-autometa-v0.md#http-response-bodies)).

**A server that sends the wrong type.** Say how to read the body with `.parseAs(kind)` on the request: `"json"` parses it, `"text"` reads it as a string, `"bytes"` as a `Uint8Array`. It overrides the `Content-Type` for that request; it never guesses.

```ts
// The server sends JSON as text/plain.
const legacy = await http.route("legacy", "status").parseAs("json").get();
legacy.data;   // { ok: true }

// A JSON document, kept as the text it is.
const raw = await http.route("orders", "o_1").parseAs("text").get();
raw.data;      // '{"id":"o_1",...}'

// The bytes of any body, to decode or store yourself.
const file = await http.route("exports", "e_1").parseAs("bytes").get();
file.data;     // Uint8Array
```

`.parseAs("json")` fails with [`AM4110`](../technical/error-codes.md#am4110) when the body of a success is not JSON, and says that the request asked for it (on another status the body stays text, as above). To say it once for a client and everything derived from it, pass `parseAs` when the client is made, or call `.sharedParseAs("json")`. `.parseAs(null)` goes back to reading by the content type.

```ts
// The legacy server sends every body as text/plain: say so once, where the client is made.
const legacy = HTTP.create({ baseUrl: "https://legacy.example", parseAs: "json" });
(await legacy.route("status").get()).data;             // { ok: true }
(await legacy.route("report").parseAs("text").get()).data; // this one request reads the text
```

`parseAs` is the same setting as `sharedParseAs(kind)`, so `HTTP.create`, `with({ parseAs })` and the `httpClient` fixture all take it, and a derived client inherits it.

**Typed responses keep their types.** `.returns({ 200: Schema })` and `.returns<T>()` read the body as above, then validate or cast the parsed body. A schema is written for a parsed body, so a non-JSON response (an HTML login page, an error page from a gateway) fails the schema, and the error says what arrived instead of a parse error: `Response schema validation failed. The response body is text (text/html), not JSON. If the server sends JSON under the wrong content type, call .parseAs("json").` A schema for text (`z.string()`) passes for a text response, and a binary body is `Uint8Array`:

```ts
import { z } from "zod";

const csv = await http.route("reports", "may.csv").returns({ 200: z.string() }).get();
csv.data;   // string

const png = await http.route("assets", "logo.png").returns({ 200: z.instanceof(Uint8Array) }).get();
png.data;   // Uint8Array
```

**Transports.** A transport hands the client the body, and the headers it came with. The fetch transport reads the body as bytes, and the [axios recipe](#transports) asks axios for bytes (`responseType: "arraybuffer"`), so the client sees what the server sent and decodes it by the type. A transport of your own may hand over text, bytes, or a body it has parsed itself: a string is taken as the decoded text, and an object as the parsed body.

**Logs and failures.** A binary body is shown as its size and type (`3 bytes of image/png`) in the `capture` rendering and in the failure of a mapped step, never as garbled text. The [ledger](#the-exchange-ledger) lists the fields of a JSON body only.

### Transforming responses

If you want to project a response into a domain model (or just return a subset),
use `transform(...)`. The transformer runs **after** parsing and schema validation.

```ts
import { HTTP } from "@autometa/autometa";

type User = { id: number; name: string };

const userName = await HTTP.create()
  .url("https://api.example.com")
  .route("users", 1)
  .transform<User, string>((response) => response.data.name)
  .get();
// userName: string (inferred)
```

You can also combine it with `.returns({ ... })`, which validates the body before the transformer sees it:

```ts
import { z } from "zod";

const UserSchema = z.object({ id: z.number(), name: z.string() });

const userId = await HTTP.create()
  .url("https://api.example.com")
  .route("users", 1)
  .returns({ 200: UserSchema })
  .transform<{ id: number; name: string }, number>((response) => response.data.id)
  .get();
```

### Typing and validating a response: `.returns`

A response is `HTTPResponse<unknown>` until you say what it is. `.returns(...)` says it, in one of two ways, and each is named for what it does.

**`.returns({ status: schema })` describes the responses and validates them.** Each key is a status (`200`) or a status class (`"4xx"`), each value a schema. The schema runs on every response with that status, and the type of the response is the union of what each schema parses to, **discriminated by `status`**.

```ts
import { z } from "zod";

const Job = z.object({ jobId: z.string(), state: z.enum(["queued", "running", "done"]) });
const Problem = z.object({ title: z.string(), detail: z.string().optional() });

const res = await http
  .route("v1", "jobs", "{jobId}")
  .path({ jobId: "j_1" })
  .returns({ 200: Job, "4xx": Problem })
  .get();

if (res.status === 200) {
  res.data.state; // "queued" | "running" | "done"
} else if (res.status === 404) {
  res.data?.title; // Problem | undefined: a 4xx may have no body
} else {
  res.data; // unknown: a status you did not describe
}
```

- **A status key may be quoted.** `{ "200": Job }` and `{ 200: Job }` are the same key: the type and the validation read both as the status 200, so `{ "200": Job, "2xx": Other }` types a 200 as `Job`, as it validates it.
- **A specific status beats its class.** `{ 200: Job, "2xx": Other }` validates a 200 with `Job` and any other 2xx with `Other`.
- **A status you did not describe is `unknown`, and is not validated.** The type says so: the catch-all member of the union has `data: unknown`.
- **A class schema accepts an empty body** (`204`, `404` with no content), and its `data` is `T | undefined`. A schema keyed by one status (`{ 404: Problem }`) still validates, so an empty body fails there: you said it has one.
- **A body that fails its schema throws `HTTPSchemaValidationError`**, with the request and the response attached.
- **Any parser works**: Zod-style (`parse`), `validate`, a plain function, or a [Standard Schema](https://standardschema.dev) v1 object. The output type is read from it.
- **A key that is neither a status nor a class** (`{ ok: Job }`, `{ 99: Job }`) fails with [`AM4105`](../technical/error-codes.md#am4105).
- **The last `.returns` replaces the earlier ones.** Calling it again on a derived request does not add to the first: it describes the request from scratch, including any status described with the older `.schema(...)`. The type and the validation are therefore always one set, never two that drifted apart.

```ts
const jobs = http.route("v1", "jobs", "{jobId}");
const read = jobs.returns({ 200: Job, "4xx": Problem });
const readLoosely = read.returns({ 200: Job }); // 4xx are now unvalidated, and typed unknown
```

**`.returns<T>()` is a visible cast.** It says what the body will be and validates nothing. Use it where you trust the server or a schema is more than you need; the cast is on the line, so a reader and a reviewer see it.

```ts
type MenuItem = { name: string; price: number };

const res = await http.route("v1", "menu", "espresso").returns<MenuItem>().get();
res.data.price; // number: as far as the type goes, whatever the server sent
```

**The type on the verb is deprecated.** `get<MenuItem>()` (and the same on every verb, `fetchWith` and `poll`) still compiles, but is marked `@deprecated`: it looks like a check and is a cast. Write `.returns<MenuItem>().get()` instead; nothing else changes.

```ts
// before
const res = await http.route("v1", "menu", "espresso").get<MenuItem>();
// after
const res = await http.route("v1", "menu", "espresso").returns<MenuItem>().get();
```

`.schema(...)`, `sharedSchema(...)` and `requireSchema(...)` are deprecated in favour of `.returns({ ... })` too, and will be removed before 1.0. They keep working: a schema from `.schema(UserSchema, 200)` validates, but does not type the response.

```ts
// before: validates, and the type is a separate claim
const user = await http.route("users", 1).schema(UserSchema, 200).get<User>();
// after: one description does both
const user = await http.route("users", 1).returns({ 200: UserSchema }).get();
```

For mapped business steps without per-step handlers, see [Map business phrases to HTTP calls](../../how-to/http-and-apis/mapped-http-steps.md), and [Technical HTTP steps](../../how-to/http-and-apis/technical-http-steps.md) for steps that put the route in the feature.

### Expecting a status with `res.expect(...)`

A response with an unexpected status still **resolves**: a step that never looks at it passes. `res.expect(...)` is how a step looks. It is a hard precondition: it returns the response when the status is what you said, and otherwise throws an `HTTPStatusError` that names the method, the URL and the status. It is a failure, so it has no code.

```ts
const created = (await http.route("v1", "jobs").data({ batchSize: 10 }).returns({ 202: Job, "4xx": Problem }).post()).expect(202);
created.data.jobId; // typed as the 202's Job: expect narrowed the union
```

It takes a status, a status class, a reason name, a comparison, or a list of these (any of which will do):

| Expectation | Passes for | Narrows the type |
| --- | --- | --- |
| `res.expect(202)` | exactly 202 | yes |
| `res.expect("2xx")` | any 200 to 299 | yes |
| `res.expect([200, 404])` | a 200 or a 404 | yes |
| `res.expect("Created")` | 201: the reason phrase, in any casing or spelling (`"not found"`, `"NotFound"`) | no |
| `res.expect("<500")` | anything below 500; also `<=`, `>`, `>=` | no |
| `res.expect(["2xx", 404])` | a mix of the above | no |

```ts
await http.route("v1", "jobs", "j_1").delete().then((res) => res.expect([204, 404])); // already gone is fine
const health = (await http.route("health").get()).expect("<500"); // any answer but a server error
```

A failure reads:

```text
GET https://api.example.com/v1/jobs/j_1 responded 404 (Not Found); expected 200.
```

The error is an `HTTPError`: `error.response` holds the response, `error.expected` what was expected, `error.status` what arrived. The URL in the message is masked the way the request on the error is, so a token in a URL is not printed. An expectation that is not one (`"Creatd"`, `"6xx"`, `[]`) fails with [`AM4104`](../technical/error-codes.md#am4104) and suggests the nearest name: `Did you mean "Created"?`.

**`toHaveStatus(...)` is the same grammar, as an assertion.** In a suite tree, `httpClient()` brings the HTTP matchers to `ensure` (below), and `toHaveStatus` takes exactly what `res.expect(...)` takes: a status, a class, a reason name, a comparison, or a list of these, any of which will do. Use `res.expect(...)` for a precondition that stops the step and returns the response with the exchange in the failure; use `ensure(res).toHaveStatus(...)` for an assertion, which can be negated, collected on a soft node and combined with the other matchers.

```ts
ensure(res).toHaveStatus("2xx");
ensure(res).toHaveStatus([200, 404]); // a 200 or a 404
ensure(res).not.toHaveStatus(">=500");
const created = ensure(res).toHaveStatus(202).value; // narrowed, as res.expect(202) is
```

A list of two numbers means "either": `[200, 299]` is a 200 or a 299. For a range, write `"2xx"` or `">=200"`. The range `{ min, max }` and a predicate `(status) => ...` are not expectations any more: use a class or a comparison, or assert on `res.status`. A bad expectation fails with [`AM4104`](../technical/error-codes.md#am4104) naming `toHaveStatus(...)`.

### When no response arrives: `HTTPTransportError`

When a request gets no response, the call throws an `HTTPTransportError` whose message names the method, the URL and the reason, so a log line or a failed step says where the request went and why it failed:

```text
GET http://127.0.0.1:4010/v1/jobs failed: connect ECONNREFUSED
POST https://jobs.example.com/v1/jobs failed: getaddrinfo ENOTFOUND jobs.example.com
GET https://api.example.com/v1/jobs failed: the request was aborted
GET https://api.example.com/v1/jobs failed: Request timed out after 5000 ms
```

Before this, every one of those read `HTTPTransportError: Failed to execute HTTP request`, with nothing to tell the cases apart. The reason comes from the system error under the failure: its code, with its syscall and host when it has them (`connect ECONNREFUSED`, `getaddrinfo ENOTFOUND <host>`). Fetch puts that error in the `cause` of its own `TypeError`, and the axios transport keeps it on its error, so both transports give the same message. An abort reads `the request was aborted`, and a timeout keeps its own message. When there is no system error, the message is the cause's own message, and when there is none of those, `the request did not complete`.

The URL is masked the way the request on the error is (a `.secret()` value in the query string or the path is shown as its `‹NAME›` mask), and the `user:pass@` part of a URL is never shown. The error holds the same pieces as properties: `error.method` and `error.url` (the URL as the message shows it), `error.request`, and `error.cause`, the error the transport threw ([masked](#what-an-error-holds) when it repeats a secret).

```ts
try {
  await http.get();
} catch (error) {
  if (error instanceof HTTPTransportError) {
    error.message; // GET http://127.0.0.1:4010/v1/jobs failed: connect ECONNREFUSED
    error.method;  // "GET"
    error.url;     // "http://127.0.0.1:4010/v1/jobs"
    error.cause;   // the error the transport threw
  }
}
```

### What an error holds

An error is printed, logged and serialised, so no `HTTPError` carries a secret, with or without `httpClient()`. The
`message`, `request`, `response`, `cause` and `originalError` are masked as the error is built:

- **By name**, for every client: the [built-in names](#built-in-names), the config's `reporting.mask`, and every
  [`mask`](#masking-by-name) of the client and the request. A masked query value is hidden whether it was added with
  `.param(...)` or written into `baseUrl`, as a signed URL is. `user:pass@` is cut from every URL.
- **By value**, once `@autometa/http/runner` is loaded (`httpClient()` loads it): the env's `.secret()` values, also in the fields
  of a `URLSearchParams` or `FormData` body.

```ts
const admin = HTTP.create({
  baseUrl: "https://cafe.example.test",
  mask: { fields: ["**.password"] },
}).header("authorization", "Bearer made-up-token");

try {
  const response = await admin.route("sessions").data({ user: "maya", password: "made-up" }).post();
  response.expect(201);
} catch (error) {
  if (error instanceof HTTPStatusError) {
    error.request.headers["authorization"]; // "Bearer ‹masked›"
    error.request.data;                     // { user: "maya", password: "‹masked›" }
  }
}
```

A `cause` that repeats a masked value, such as a transport library's error that keeps the request it sent, is held as a
plain `Error` with the name, message, stack, system codes and causes of the original, masked, and none of its other
members; `instanceof` the library's class is then `false`. A cause that holds nothing secret is the value that was
thrown. The error keeps no way back to a raw value: read it from what you sent, or from the response the call returned,
which is as it arrived.

A `Blob` or a stream cannot be read as the error is built, so the error's request and response hold a description in its
place, never the content: `‹omitted: Blob, 26 bytes of text/plain›`, `‹omitted: ReadableStream›`, `‹omitted: stream›` or
`‹omitted: iterator›`. When a call throws, the client cancels the streamed response body it will not hand over (and that
of an attempt it retries), so its connection is free. To read a streamed error response, leave `throwOnServerError` off and
check the status of the response the call returns.

### Redirects

The client follows a redirect itself and records each hop, so a `302` to a storage bucket is not invisible. A response carries the hops it went through in `response.redirects`, and the ledger, the `capture` attachment, a failed check and the report show them.

```ts
const receipt = await http.route("orders", "o_1", "receipt").get();

receipt.status;     // 200: the response the last hop reached
receipt.redirects;  // [
                    //   { status: 302, url: "https://cafe.example.test/orders/o_1/receipt", location: "/files/o_1" },
                    //   { status: 302, url: "https://cafe.example.test/files/o_1", location: "https://storage.example.test/receipts/o_1.pdf?X-Goog-Signature=..." },
                    // ]
```

What the client does with each hop is what `fetch` does:

| Status | Method and body on the next request |
| --- | --- |
| `303` | `GET` with no body (`HEAD` stays `HEAD`) |
| `301`, `302` | `GET` with no body for a `POST`; any other method and its body are kept |
| `307`, `308` | the method and the body, as they were |

A relative `Location` is resolved against the URL of the hop. A hop to another origin drops the headers that carry a credential: `authorization`, `proxy-authorization`, `cookie`, `x-api-key`, `api-key`, and any header [a `mask` names](#masking-by-name), also for a client with [`keepCredentials`](#credentials-and-other-origins). A `3xx` with no `Location` is the response. A `307` or `308` sends the body again: a string, bytes, `URLSearchParams`, `Blob` and `FormData` are held in full and are sent as they are. Only a one-shot stream (a `ReadableStream`, an async iterable) cannot be, and is [`AM4113`](../technical/error-codes.md#am4113). The client follows at most 10 redirects: one more is [`AM4113`](../technical/error-codes.md#am4113), which names the chain.

**Asserting the redirect itself.** `redirects: "manual"` returns the `3xx` as the response and follows nothing, so a check can say what the server answered. Set it on the client, on a derived client, or on one request:

```ts
const client = HTTP.create({ baseUrl: "https://cafe.example.test", redirects: "manual" });

const moved = await client.route("orders", "o_1", "receipt").get();
moved.expect(302);
moved.headers["location"];                       // "/files/o_1"

const followed = await client.redirects("follow").route("orders", "o_1", "receipt").get(); // one derived client
const once = await client.route("orders", "o_1", "receipt").get({ redirects: "follow" });  // one request
```

Any other value is [`AM4114`](../technical/error-codes.md#am4114), thrown before a request is sent. `redirects` is the transport's option: the built-in fetch transport follows hops itself; a custom transport follows redirects its own way and lists what it followed in `HTTPTransportResponse.redirects`, if it can.

A `Location`, `Content-Location`, `Link` or `Refresh` header that carries a signed URL is masked the same way where it is recorded (the capture text, the response an error holds), so a `redirects: "manual"` check does not leak the signature either. `response.headers` is as it arrived.

The URLs in `response.redirects` are as they were sent, because the test may need them (a signed URL to download from). What is **recorded** is masked: the ledger's `redirects` field, the capture text and a failed check show `X-Goog-Signature=‹masked›` ([built-in names](#built-in-names)).

## Advanced Configuration

### Retries

`retry` re-sends a request when it **throws**. Use it for transient failures: a dropped connection, a
gateway that briefly answers `503`, a service that is still starting up.

```ts
await http
  .route("flaky-endpoint")
  .throwOnServerError(true) // turn 5xx responses into errors so they can be retried
  .retry({
    attempts: 3, // up to 3 retries after the first request (4 requests in total)
    delay: 1000,
    retryOn: ({ response }) =>
      [500, 502, 503].includes(response?.status ?? 0),
  })
  .get();
```

`HTTPRetryOptions`:

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `attempts` | `number` | (required) | Maximum number of **retries** after the first request. `attempts: 3` sends at most 4 requests. |
| `delay` | `number \| (attempt) => number \| Promise<number>` | `100` | Base wait in ms before a retry, or a function that returns the exact wait for the 1-based retry number. |
| `backoff` | `"fixed" \| "linear" \| "exponential"` | `"linear"` | How a numeric (or default) `delay` grows between retries. Ignored when `delay` is a function. |
| `retryOn` | `({ error, attempt, request, response? }) => boolean \| Promise<boolean>` | see below | Decides whether a failure is retried. |

Without `retryOn`, a request is retried when it fails with an `HTTPTransportError` (the request never got a
response: connection refused, DNS failure, aborted by `.timeout(ms)`) or when the error carries a response with a
status of `500` or above. A plain 5xx response does not throw unless `throwOnServerError(true)` is set, so turn
that on (as above) if you want server errors retried. 4xx responses never throw, so they are returned rather than
retried. An `HTTPSchemaValidationError` on a response below `500` is retried only when your `retryOn` returns `true`
for it.

#### Retry backoff

`backoff` chooses how a numeric `delay` grows. The waits below are the ones the client sleeps before each retry
(`attempts: 4, delay: 200`):

| `backoff` | Wait before retry 1, 2, 3, 4 | Formula |
| --- | --- | --- |
| `"fixed"` | 200, 200, 200, 200 ms | `delay` |
| `"linear"` (default) | 200, 400, 600, 800 ms | `delay * retry` |
| `"exponential"` | 200, 400, 800, 1600 ms | `delay * 2 ** (retry - 1)` |

```ts
.retry({ attempts: 4, delay: 200, backoff: "fixed" });       // 200, 200, 200, 200
.retry({ attempts: 4, delay: 200 });                         // 200, 400, 600, 800 (linear is the default)
.retry({ attempts: 4, delay: 200, backoff: "exponential" }); // 200, 400, 800, 1600
.retry({ attempts: 4 });                                     // 100, 200, 300, 400 (default base of 100ms)
```

When `delay` is a function, its return value is used as-is and `backoff` is ignored:

```ts
.retry({ attempts: 3, delay: (retry) => [250, 1000, 5000][retry - 1] ?? 5000 });
```

If every retry fails, the last error is thrown unchanged (for example `HTTPServerError: Server responded with status 503`
or `HTTPTransportError: GET https://api.example.com/v1/jobs failed: connect ECONNREFUSED`).

### Polling

`retry` does not help when the server answers successfully but the work is not done yet. A `200` response
whose body says `"status": "running"` does not throw, so it is returned as-is. For body-driven waits, such as
starting a job and waiting until it reaches a terminal state, use `poll`:

```ts
const job = await http
  .route("jobs", jobId)
  .returns<{ status: "running" | "completed" | "failed" }>()
  .poll({
    until: (response) => response.data.status !== "running",
    interval: 500, // fixed wait between requests, in ms (default 1000); '500ms' works too
    timeout: 30_000, // overall budget in ms; '30s' works too
    // attempts: 20,  // and/or a maximum number of requests
  });
```

`poll` re-sends the same request (with the route, headers, params and plugins of the client it is called on) until
`until` returns `true`, then resolves with that `HTTPResponse`.

`HTTPPollOptions<T>`:

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `until` | `(response: HTTPResponse<T>, context: { attempt, elapsedMs }) => boolean \| Promise<boolean>` | (required) | Called with every response. Return `true` to stop polling and resolve with that response. Throw to stop polling with your own error. |
| `interval` | `Duration \| (attempt: number) => Duration` | `1000` | Wait between requests: milliseconds, or a string such as `'500ms'`. Never multiplied: there is no backoff. A function receives the 1-based attempt that was just evaluated. |
| `timeout` | `Duration` | none | Overall time budget: milliseconds, or a string such as `'30s'`, `'2m'`. |
| `attempts` | `number` | none | Maximum number of requests (an integer of at least 1). |
| `method` | `HTTPMethod` | `"GET"` | The HTTP method to poll with. |
| `requestOptions` | `HTTPAdditionalOptions` | none | Extra transport options for each request. |

A `Duration` is milliseconds as a number, or a string with a unit (`'500ms'`, `'30s'`, `'2m'`, `'1h'`). `poll` runs on
the same retry loop as [`ensure.eventually`](./assertions.md#ensureeventually), which waits for any value rather than
for a response; see [how the two relate](./assertions.md#how-this-relates-to-httppoll).

At least one of `timeout` or `attempts` is required, so a poll can never run forever. Calling `poll` without either
throws `HTTP.poll requires at least one of \`timeout\` or \`attempts\` so that polling cannot run forever` before any
request is sent. A non-positive `timeout` or an `attempts` below 1 is rejected the same way.

#### Worked example: wait for a report job

The scenario starts an asynchronous export, then waits for it to finish. The step fails fast if the job ends in
`failed`, and gives up with a clear error if the job is still running after the budget.

```gherkin title="features/reports/export.feature"
Feature: Export a sales report

  Scenario: The export finishes
    When I request a sales report export
    Then the export eventually completes
    And the export has a download link
```

```ts title="src/suite.ts"
import { defineEnv, defineSuite, e, ensure, httpClient, slot } from "@autometa/autometa";
import { HTTPPollTimeoutError } from "@autometa/autometa";

type JobStatus = "queued" | "running" | "completed" | "failed";

interface ExportJob {
  id: string;
  status: JobStatus;
  downloadUrl?: string;
  failureReason?: string;
}

// The job is kept in a state slot, so the steps of one scenario share it.
export const root = defineSuite({
  env: defineEnv({ REPORTS_API_URL: e.url().default("http://localhost:4000") }),
  state: { exportJob: slot<ExportJob>() },
  fixtures() {
    return { http: httpClient(({ env }) => ({ baseUrl: env.REPORTS_API_URL })) };
  },
});
export const { Then, When } = root;

const TERMINAL: ReadonlySet<JobStatus> = new Set(["completed", "failed"]);

When("I request a sales report export", async ({ state, http }) => {
  const response = await http.route("reports", "exports").data({ report: "sales" }).returns<ExportJob>().post();
  ensure(response.status).toBe(202);
  state.exportJob = response.data;
});

Then("the export eventually completes", async ({ state, http }) => {
  const job = await http
    .route("reports", "exports", state.exportJob.id)
    // Each status check is a normal request: a brief 503 is retried inside the
    // same poll attempt, with 100ms, 200ms, 400ms between retries.
    .throwOnServerError(true)
    .retry({ attempts: 3, delay: 100, backoff: "exponential" })
    .returns<ExportJob>()
    .poll({
      until: ({ data }, { attempt, elapsedMs }) => {
        console.log(`check ${attempt} after ${elapsedMs}ms: ${data.status}`);
        if (data.status === "failed") {
          // Throwing from `until` stops polling straight away; the error is
          // propagated unchanged instead of waiting for the timeout.
          throw new Error(`Export ${data.id} failed: ${data.failureReason ?? "no reason given"}`);
        }
        return TERMINAL.has(data.status);
      },
      interval: 500,
      timeout: 30_000,
    });

  state.exportJob = job.data;
});

Then("the export has a download link", ({ state }) => {
  ensure(state.exportJob.status).toBe("completed");
  ensure(state.exportJob.downloadUrl).toBeDefined();
});
```

A typical run prints one line per status check and resolves on the first terminal status:

```text
check 1 after 12ms: queued
check 2 after 518ms: running
check 3 after 1024ms: running
check 4 after 1531ms: completed
```

#### When the budget runs out

If `until` never returns `true` within `timeout` / `attempts`, `poll` throws an `HTTPPollTimeoutError`. It extends
`HTTPError`, so it carries the last request and response, plus details about the poll:

| Property | Type | Description |
| --- | --- | --- |
| `name` | `"HTTPPollTimeoutError"` | |
| `message` | `string` | `Polling condition was not met after <attempts> attempt(s) over <elapsedMs>ms: <reason>. Last response status: <status>` |
| `reason` | `"timeout" \| "attempts"` | Which budget ran out. When both are set and both are spent, `"timeout"` is reported. |
| `attempts` | `number` | How many requests were evaluated. |
| `elapsedMs` | `number` | Milliseconds since polling started. |
| `response` | `HTTPResponse` | The last response received, so you can report the last status the server returned. |
| `request` | `HTTPRequest` | The request that produced it. |

The reason text is `the timeout was reached` or `the maximum number of attempts was reached`:

```text
HTTPPollTimeoutError: Polling condition was not met after 3 attempt(s) over 1012ms: the maximum number of attempts was reached. Last response status: 200
HTTPPollTimeoutError: Polling condition was not met after 61 attempt(s) over 30004ms: the timeout was reached. Last response status: 200
```

Catch it when the step should say more than the default message, for example the last status in the body:

```ts
import { HTTPPollTimeoutError } from "@autometa/autometa";

Then("the export completes within {int} checks", async (checks: number, { state }) => {
  try {
    await api
      .route("reports", "exports", state.exportJob.id)
      .returns<ExportJob>()
      .poll({ until: ({ data }) => data.status === "completed", interval: 500, attempts: checks });
  } catch (error) {
    if (error instanceof HTTPPollTimeoutError) {
      const last = error.response?.data as ExportJob | undefined;
      throw new Error(
        `Export ${state.exportJob.id} was still "${last?.status}" after ${error.attempts} checks (${error.elapsedMs}ms)`
      );
    }
    throw error;
  }
});
```

Timing rules:

- The deadline is checked after each response. If time is left, the next wait is shortened so that polling never
  sleeps past `timeout`; one last request is sent right at the deadline.
- A single request that hangs is not interrupted by the poll `timeout`. Combine `poll` with `.timeout(ms)` (per
  request) or `.abortSignal(...)` when that matters.
- `until` runs for every response, including the first, so a job that is already finished resolves after one request
  with no wait.

#### `retry` versus `poll`

| | `retry` | `poll` |
| --- | --- | --- |
| Re-sends when | the request **throws** (transport error, 5xx with `throwOnServerError`, or anything `retryOn` accepts) | the response is fine but `until(response)` returns `false` |
| Typical use | transient network or server errors | waiting for asynchronous work: job status, eventual consistency, a resource to appear |
| Waits | `delay`, grown by `backoff` (`linear` by default) | a fixed `interval` (no backoff) |
| Budget | `attempts` retries | `timeout` (ms) and/or `attempts` (requests); one is required |
| When it gives up | throws the last request error unchanged | throws `HTTPPollTimeoutError` with the last response |
| Configured on | the client (`.retry(...)` / `.sharedRetry(...)`), applies to every request | the call itself (`.poll({...})` instead of `.get()`) |

They compose: when a client has a `retry` policy, every request a `poll` sends is protected by it, so a status check
that fails with a `503` is retried inside the same poll attempt instead of failing the poll. Errors that survive the
retry policy, and errors thrown by `until`, are propagated unchanged; they are never wrapped in
`HTTPPollTimeoutError`.

### Logging

Enable logging to see request and response details in the console.

```ts
// autometa.config.ts
export default defineConfig({
  default: {
    logging: {
      http: true,
    },
  },
});
```

### Plugins

Extend the client with plugins to add custom behavior (e.g., authentication, logging).

```ts
import { HTTP, type HTTPPlugin } from "@autometa/autometa";

const authPlugin: HTTPPlugin = {
  name: "auth",
  onRequest({ request }) {
    request.headers.authorization = `Bearer ${getToken()}`;
  },
};

const http = HTTP.create({
  plugins: [authPlugin],
});
```

#### A change to `use()`

`use(plugin)` registers a plugin on the client it is called on **and on the clients derived from it afterwards**. It no longer reaches a client that was derived from it *before* the call, and it never reaches the client it was derived from. Before this change `use()` pushed into one plugin list that a client shared with every client derived from it, so a plugin added to a derived client also appeared on its parent and its siblings, and a plugin added to the root reached clients derived earlier. A client is immutable in everything else (`route`, `header` and `with` return new clients), and `use()` now follows that.

```ts
const http = HTTP.create({ baseUrl: "https://orders.example" });
const orders = http.route("orders"); // derived here

// Before: `plugin` ran for `orders` too (and, added to `orders`, for `http` as well).
// Now:
http.use(plugin);
await http.get();   // runs `plugin`
await orders.get(); // does not: `orders` was derived before the call
```

To migrate, call `use()` before deriving, or call it on the derived client:

```ts
const http = HTTP.create({ baseUrl: "https://orders.example" }).use(plugin);
const orders = http.route("orders"); // derived after: has `plugin`

// or, for a client that already exists:
const audited = orders.use(plugin); // `orders` and what is derived from it; `http` is not touched
```

In a suite tree, pass `plugins: [...]` to `httpClient(...)` rather than calling `use()` in a step: the plugins then belong to the client and to everything derived from it.

### The exchange ledger

The ledger records each HTTP call a client makes as one small record on the step that made it. Reports and coverage tools read these records from the run's [Cucumber Messages stream](../technical/messages.md#autometa-media-types); a step can read them too. Add the plugin to a client:

```ts title="src/suite.ts"
import { defineEnv, defineSuite, e, slot } from "@autometa/autometa";
import { HTTP, ledgerPlugin } from "@autometa/autometa";

export const root = defineSuite({
  env: defineEnv({
    MENU_URL: e.url().default("http://localhost:4000"),
    MENU_TOKEN: e.string().secret(),
  }),
  state: { price: slot<{ price: number }>() },
  fixtures() {
    return { menu: ({ env }) => HTTP.create({ plugins: [ledgerPlugin()] }).url(env.MENU_URL) };
  },
});
export const { When } = root;

When("I ask the menu service for the espresso price", async ({ state, app, env }) => {
  const reply = await app.menu
    .route("v1", "menu", "espresso")
    .param("size", "small")
    .header("Authorization", `Bearer ${env.MENU_TOKEN}`)
    .returns<{ price: number }>().get();
  state.price = reply.data;
});
```

Run it with `autometa run --standalone --format messages:reports/run.ndjson` and the call appears in the stream as an attachment with media type `application/vnd.autometa.http-exchange+json`, attached to the `When` step. This is the record of a real call:

```json
{
  "version": 1,
  "method": "GET",
  "match": "undocumented",
  "status": 200,
  "durationMs": 26.47,
  "attempts": 1,
  "params": { "query": ["size"], "header": ["authorization"] },
  "step": {
    "id": "i-ask-the-menu-service-for-the-espresso-price-149cb0f25117fc49",
    "keyword": "When",
    "text": "I ask the menu service for the espresso price"
  },
  "fields": ["item:string", "price:number"]
}
```

**What a record holds**

| Field | Meaning |
| --- | --- |
| `version` | The record version, `1`, as in every Autometa record. A reader ignores fields it does not know; later releases add the conformance fields without changing `version`. |
| `method` | `GET`, `POST`, and so on, in upper case. |
| `template` | The path template, such as `/v1/orders/{id}`. With a spec attached (below), the matched operation's template from the spec. Without one it is absent unless a plugin or an `onSend` hook sets `request.template`. It is never the path that was requested. |
| `spec`, `specHash` | The name and `sha256:` hash of the OpenAPI spec attached to the client. Absent when the client has no spec. |
| `operationId` | The matched operation's `operationId`, when `match` is `matched`. |
| `match` | `matched`: the spec has an operation for this method and path. `undocumented`: no spec is attached, or the spec has no such operation. `tagged` (the request named its operation) is reserved for `.operation(id)`, which does not exist yet. |
| `ambiguous` | Only `true`, only when more than one template fitted the request and a tie-break chose one. |
| `status` | The final response's status. Absent when the call ended without a response (a refused connection, a timeout). |
| `durationMs` | From the first attempt's start to the final outcome, so retry waits are included. |
| `attempts` | How many requests the call sent. A retry is another attempt of the same record, never a second record. |
| `params` | The **names** of the query parameters and headers the request carried when it was sent (after `onSend` hooks, with the per-call `headers` option merged in), sorted; header names are lower case. A header a transport adds on its own, such as `content-type` for a JSON body, is not listed. |
| `step` | The step's `id`, `keyword` (`When`, `And`, without trailing space) and `text`. Absent in a hook. |
| `fields` | The field shape of a JSON response body, as it arrived (see below). Absent when the body is not JSON. |
| `fieldsTruncated` | Only when the caps cut `fields`: how many values were left out. |
| `error` | Only when no response arrived: `{ "type": "HTTPTransportError" }`, the class of the error. |
| `redirects` | Only when the call followed redirects: `{ status, url, location }` for each hop, in order. The one place a record holds a URL, and its credentials are masked (the [built-in names](#built-in-names) and any query parameter a `mask` names). |
| `revealed` | Only when a `reveal` showed something a wider scope masks: `{ headers, query, fields }`, the names and never the values. The report marks them "Shown by rule". |
| `trace` | Only when the call carried [trace context](#trace-context): `{ traceId, spanIds, sampled, startMs }`, the ids of its `traceparent`, one span id for each request sent, and when the first was sent in milliseconds since 1970. |

**Attaching an OpenAPI spec.** Give the client its spec and the ledger names the operation each call belongs to. [`autometa coverage openapi`](../../how-to/http-and-apis/openapi-coverage.md) counts these records (coverage is computed from the run, never from your step code). The spec is the one the config already names in `openapi.specs`, so the client takes it by that name:

```ts title="src/suite.ts"
import { defineEnv, defineSuite, e, httpClient, slot } from "@autometa/autometa";

export const root = defineSuite({
  env: defineEnv({ CAFE_URL: e.url().default("http://localhost:4000") }),
  state: { order: slot<{ id: number }>() },
  fixtures() {
    return { http: httpClient(({ env }) => ({ baseUrl: env.CAFE_URL, spec: "cafe" })) };
  },
});
export const { When } = root;

When("I look up order {int}", async (id: number, { state, http }) => {
  state.order = (await http.route("v1", "orders", id).returns<{ id: number }>().get()).data;
});
```
with the spec declared once, in the config:

```ts title="autometa.config.ts"
export default defineConfig({
  default: { openapi: { specs: { cafe: { source: "specs/cafe.yaml" } } } },
});
```

The record of that call:

```json
{
  "version": 1,
  "method": "GET",
  "spec": "cafe",
  "specHash": "sha256:3f9c0b…",
  "template": "/v1/orders/{orderId}",
  "operationId": "getOrder",
  "match": "matched",
  "status": 200,
  "durationMs": 14.2,
  "attempts": 1,
  "params": { "query": [], "header": [] },
  "step": { "id": "…", "keyword": "When", "text": "I look up order 42" }
}
```

The `42` is nowhere in it: a record holds the spec's template, never the path. A call the spec does not describe is `"match": "undocumented"`, with `spec` and `specHash` so a report knows which spec it was measured against, and no `template` or `operationId`.

- **`HTTP.create({ spec })`** attaches it, **`http.with({ spec })`** and **`http.withSpec(spec)`** return a client with another spec (or `null` for none), and every client derived from either (`.route(...)`, `.header(...)`, `.retry(...)`) inherits it, as it inherits the base URL and headers. `spec` is a spec object or a name (below); `httpClient({ spec })` and `defineHttpSteps({ spec, specs })` take both too.
- **What is matched.** The method and the path *relative to the client's base URL*: the segments you passed to `route(...)`. The base URL's own path (`https://host/api`) is not part of it. If the spec's first `servers` entry has a path (`/api`) and the relative path starts with it, that prefix is dropped too, so a spec whose paths are relative to `/api` matches whether the client's base URL ends in `/api` or the route starts with it. A query string is ignored.
- **Which template wins.** A concrete path first (`/orders/recent` before `/orders/{orderId}`), then the template with the fewest parameter segments, then the longest literal prefix. A match that needed the tie-break between templates has `"ambiguous": true`, so a spec author can see two templates that overlap. A concrete path winning over a template is OpenAPI's own rule and is not ambiguous.
- **A spec is anything with `name`, `hash` and `match(method, path)`.** A spec from `loadSpec` or the generated `spec.ts` fits as it is; this package does not depend on `@autometa/openapi` (it is an optional peer, needed only when a spec is given by name). A spec whose `match` throws counts as no match, so recording never fails a call.
- A plugin sees the spec as `exchange.spec` in its callbacks.

#### By name, from the config

A client takes its spec by the name the config gives it in [`openapi.specs`](../technical/cli.md#autometa-coverage-openapi): `HTTP.create({ spec: "back-office" })`, `http.with({ spec: "back-office" })`, `http.withSpec("back-office")`, `httpClient({ spec: "back-office" })`. The config, `autometa coverage openapi` and the client then share one declaration of where each spec is, and a call counts toward the named spec exactly as it does with a spec object: the record names the same spec and hash.

- **Resolution.** The name is looked up in the `openapi.specs` of the project that is running, and its `source` is read relative to the project's folder ([`projectRoot()`](./packages-and-imports.md#the-projects-folder)), whatever folder the command was run from. It is the same resolution `autometa coverage openapi` uses (`selectConfiguredSpecs` and `loadConfiguredSpec` in [`@autometa/openapi`](./openapi.md#configured-specs)), so a `validate: "warn"` in the config applies to the client too.
- **When it loads.** A file cannot be read while a step file is imported, so the client loads its spec when its first call is made (or when you `await http.resolveSpec()`), once per process: every client that names the spec shares one load, however many scenarios build one. `http.getSpec()` is `undefined` until the spec has loaded, and `http.getSpecName()` is the name from the start. A spec object is used as it is, as before.
- **When a name is wrong.** A name the config does not have fails as the client is built, with [`AM4112`](../technical/error-codes.md#am4112), naming the specs the config has and the nearest name. A config with no `openapi.specs` is the same code, with a hint, and so is a script with no project to look in: outside a run, pass a spec object.
- **How the config is reached.** Every host records the project's folder and its `openapi.specs` before it imports a project's step files, in the process that runs them: the standalone runtime and Vitest, Jest and Playwright alike. A fixture or a step file reads them from there, so nothing is passed through the suite and the name works in a module scope as well as in a fixture factory. The standalone runtime records them when it loads the project, Vitest and the standalone workers in `featureEntry`, and Jest and Playwright's CommonJS mode in `featureEntrySync`. The client loads `@autometa/openapi` with `import()`, and with `require` where the host refuses `import()` (Jest's sandbox does). The café guide runs a client with `spec: "cafe"` on all four hosts.
- **Types.** The name is a plain `string`: a typo is found when the client is built, not by the compiler. A mapped step that uses an operation of a named spec has an `operation` typed as `string`, checked when the step first runs.

**The response's field shape.** `fields` lists the paths in a JSON response body and the JSON type at each, never a value. It is taken when the response arrives, before an `onReceive` hook, your schema or any other code reads it, so it says what the server sent even when your validator strips fields or rejects the body. The validator still decides whether the step passes; coverage later uses `fields` to say *why* a response did not match the spec (a missing `data.total`, an undocumented `data.legacyId`; OpenAPI design 7.7), which a validator's error message cannot say reliably. Comparing with a spec is not part of this release.

```json
{
  "data": { "id": "ord_1042", "total": 12.5, "items": [{ "sku": "latte" }, { "sku": "mocha", "legacyId": 9 }] },
  "byEmail": { "ana@example.test": { "seen": true }, "ben@example.test": { "seen": false } }
}
```

becomes

```json
["byEmail:object", "byEmail.*:object", "byEmail.*.seen:boolean",
 "data:object", "data.id:string", "data.items:array", "data.items[]:object",
 "data.items[].legacyId:number", "data.items[].sku:string", "data.total:number"]
```

- A path is the keys from the root joined with `.`; `[]` stands for the elements of an array. All elements merge into one `[]` path, so a list of 10,000 orders is as small as a list of one, and a path that has two types in a mixed array appears twice. Entries are unique and sorted, a parent before its children.
- **Keys can be data**, and with no spec attached the ledger cannot tell. An object is recorded as a map, `path.*`, with all its values merged under `*`, when it has more than 50 keys or any key that is not a plain property name: the key does not match `/^[A-Za-z_$][A-Za-z0-9_$-]*$/` (an email, a date, a number, anything with a space or a dot), is longer than 40 characters, contains three digits in a row (`ord_123`), or is a long hex string (a UUID). The rule is deliberately conservative: a real name such as `sha256` is recorded as a map and loses its name, but a key is never written that looks like an email, a UUID or a number. A key that looks like a word (`ana`, `usr_abc`) cannot be told from a property name and is written.
- Caps: 8 levels deep and 200 paths (the first 200 found). When a cap cuts something, `fieldsTruncated` says how many values were left out.
- The walk is bounded in work and memory: it looks at no more than 10,000 objects, arrays and new primitive types, builds nothing per element, and counts what it skips from the array's length. A response of a million elements costs about what one of ten thousand does, and a repeated primitive of a type already recorded (the second to millionth number in a list) is passed over without a visit.
- Only a parsed JSON object or array is described. Plain text, an empty body, a stream and a binary body have no `fields`. The request body is not described yet.

**Finding the scenario.** A record names no scenario. The attachment that carries it already links to its test step, test case and pickle: follow `testStepId` to the `testCase`, and the `testCaseStarted` (`testCaseStartedId`) to its `pickleId`, as in [reading the stream](../technical/messages.md). That is the join to use, because the executor's own scenario id is not the `pickle.id` of the stream.

**What a record never holds.** No header value, query value, request body, response body value or URL: a record says which headers and parameters were sent, never what they carried, and an error message (which can contain a host name or a credential) is replaced by the error's class. That makes the record safe to keep, merge and upload without redaction. Bodies and headers will appear only in failure output and capture attachments, after redaction.

**Retries are one record.** With `http.retry({ attempts: 1 })`, a call that fails once and then succeeds is one record with `attempts: 2` and the final `status`:

```json
{
  "version": 1,
  "method": "GET",
  "match": "undocumented",
  "status": 200,
  "durationMs": 6.94,
  "attempts": 2,
  "params": { "query": [], "header": [] },
  "step": {
    "id": "i-ask-the-menu-service-for-the-espresso-price--retrying-once-c313047f71e594ca",
    "keyword": "When",
    "text": "I ask the menu service for the espresso price, retrying once"
  },
  "fields": ["item:string", "price:number"]
}
```

**Outside a run the ledger does nothing.** Standalone, in a plain script, or in a step whose promise outlived the step, the plugin adds no record, reads no value and changes nothing about the call. Inside a run it attaches to the running step, or to the running hook when the call is made in one (a hook record has no `step`).

**Reading the scenario's exchanges.** `scenarioExchanges()` returns the records of the scenario running now, in the order the calls were made (a call still in flight is not listed yet, and keeps its place), including those of earlier steps. It returns the records that went into the stream, so a step sees what the report will show:

```ts
import { scenarioExchanges } from "@autometa/autometa";

Then("the menu service was asked once", () => {
  const exchanges = scenarioExchanges();
  ensure(exchanges).toHaveLength(1);
  ensure(exchanges[0]?.status).toBe(200);
});
```

Outside a run it returns an empty list. It is the base of `ensure.http.last(...)`, below.

**A retried scenario starts each attempt empty.** With `test.retries` (or a repetition) the same scenario runs again on a new world, and the ledger starts again with it: `scenarioExchanges()`, `lastHttpResponse(...)` and `ensure.http.last(...)` read the calls of the attempt that is running, never those of an attempt before it. A call the first attempt made is not there for the second to match, so a retry cannot pass on the strength of an earlier attempt's response. The report still holds every attempt's records (each under its own attempt), and OpenAPI coverage counts the calls of every attempt, because both read what was attached, not the ledger.

```ts
import { scenarioExchanges } from "@autometa/autometa";

When("I place the order", async ({ http }) => {
  await http.route("orders").post({ item: "espresso" });
});

Then("the order was placed once", () => {
  // On the second attempt of a retried scenario this is 1, not 2: the first attempt's call is not counted.
  ensure(scenarioExchanges()).toHaveLength(1);
});
```

**Asserting on the last call that matches.** A step often asserts on a call that an earlier step made, and passing the response between steps through the world is clutter. `ensure.http.last({ method, path, operationId })` finds it in the ledger: it is the same matchers, over the response of the **last** call of this scenario that matches the filter ("last" is the last call made, not the last to finish). The response is kept in memory with the scenario; it is not in the report's record.

```ts
When("I submit a batch", async ({ http }) => {
  await http.route("v1", "jobs").data({ batchSize: 10 }).post();
});

Then("the batch was accepted", ({ ensure }) => {
  ensure.http.last({ method: "POST", path: "/v1/jobs" }).toHaveStatus(202);
});

Then("a job lookup was never refused", ({ ensure }) => {
  ensure.not.http.last({ operationId: "getJob" }).toHaveStatus(404);
});
```

Every key given must match; at least one is required.

| Key | Matches |
| --- | --- |
| `method` | the HTTP method, in any case: `"post"` is `"POST"` |
| `path` | the route template (`"/v1/jobs/{jobId}"`, from `.path(...)` or the spec) **or** the path that was requested (`"/v1/jobs/j_1"`). A leading or trailing slash, a query and a fragment do not matter |
| `operationId` | the spec's operation id, for a call the spec matched |

When nothing matches, the error is [`AM4107`](../technical/error-codes.md#am4107) and lists what the scenario did make, by method, template and status (a URL in it is masked), so a typo or a call that never happened is visible at once:

```text
AM4107: no HTTP exchange in this scenario matches { method DELETE, path /v1/jobs }. The scenario made these 2 exchanges: POST /v1/jobs -> 202; GET /v1/jobs/{jobId} -> 200.
```

The same lookup without the matchers is `lastHttpResponse(filter)`, which returns the `HTTPResponse` (or throws `AM4107`). It reads the ledger, so the client must have the ledger plugin: `httpClient()` installs it, and a client of your own needs `ledgerPlugin()`.

**Where the matchers come from.** `httpClient()` brings the four HTTP matchers (`toHaveStatus`, `toHaveHeader`, `toBeCacheable`, `toHaveCorrelationId`) and the `http` facet (`ensure.http.last(...)`) to the node that declares it and to every node below, as [a package fixture that brings assertions](./suite-tree-api.md#a-package-fixture-that-brings-assertions): a node with the client writes nothing. A tree with no client opts in to the matchers by declaring them, and has no `ensure.http`, since there is no ledger:

```ts
import { defineSuite } from "@autometa/autometa";
import { httpMatchers } from "@autometa/autometa";

export const root = defineSuite({ assertions: { matchers: { ...httpMatchers } } });
// ensure(res).toHaveStatus(200) works on any response with a numeric `status` and `headers`:
// an HTTPResponse, a fetch Response, an axios response.
```

`ensure.http.last(...)` is read both ways (`ensure.http` and `ensure.not.http`), so its chain proves nothing about the reply: `.value` is the reply as recorded, and `toHaveStatus` does not narrow it. `toHaveStatus` narrows a response you hold: `ensure(state.createJob).toHaveStatus(202).value.data`. A failed HTTP matcher prints the status, the header's value or the parsed `Cache-Control` directives, and never the response, which holds its request.

**Checking the schema in your own tests.** There are two JSON Schemas. `HTTP_EXCHANGE_SCHEMA` is for **readers**: it accepts fields it does not know, so records from a newer version still parse (in a zod or Standard Schema reader, use a loose object, never a strict one). `HTTP_EXCHANGE_STRICT_SCHEMA` is the same schema with `additionalProperties: false` on every object; this package's own tests validate with it, so a field the record does not declare (a header value, a URL) fails the test. `@autometa/messages/testing` checks records against either (see [Testing a record you own](../technical/messages.md#testing-a-record-you-own)):

```ts
import { HTTP_EXCHANGE_MEDIA_TYPE, HTTP_EXCHANGE_STRICT_SCHEMA } from "@autometa/autometa";
import { assertValidRecord, recordsOf } from "@autometa/messages/testing";

// In a test of what the ledger wrote: strict, so an unexpected field fails.
for (const { record } of recordsOf(envelopes, HTTP_EXCHANGE_MEDIA_TYPE)) {
  assertValidRecord(HTTP_EXCHANGE_STRICT_SCHEMA, record);
}
```

**Writing your own plugin that spans retries.** `onRequest`, `onResponse` and `onError` fire for every attempt, so they cannot say when a call is over: a response can still be followed by a retry (a later plugin throws and `retryOn` allows it). Plugin callbacks therefore receive an `exchange` with an opaque `key` shared by every attempt of one call and a 1-based `attempt` number, and a plugin can add `onSettled`, which fires once when the call is over, with the response (also when the call failed after a response arrived: a 5xx with `throwOnServerError`, a body that failed schema validation, an `onReceive` hook that threw) or the error. It fires however the call ends, also when a retry cannot start (the caller cancelled during the backoff, a header factory or a `delay` or `retryOn` callback failed), with the attempts actually sent. The ledger records in `onSettled`:

```ts
const timings = new WeakMap<object, number>();

const timer: HTTPPlugin = {
  name: "timer",
  onRequest({ exchange }) {
    if (exchange?.attempt === 1) timings.set(exchange.key, performance.now());
  },
  onSettled({ exchange, response, error }) {
    const started = timings.get(exchange.key);
    if (started === undefined) return;
    const outcome = response ? `status ${response.status}` : `error ${String(error)}`;
    console.log(`${exchange.attempt} attempt(s), ${outcome}, ${Math.round(performance.now() - started)} ms`);
  },
};
```

A plugin that throws from `onSettled` fails the call; it is never mistaken for a failed attempt and retried. `onParsed` fires for each attempt that gets a response, right after the body is parsed and before `onReceive` hooks and schema validation (not for streamed responses); the ledger reads the body shape there.

In a suite tree you do not add the plugin: [`httpClient`](#the-httpclient-fixture) installs it on the client it builds, and on every client derived from it. Elsewhere, add `ledgerPlugin()` to the clients whose calls you want recorded.

### Trace context

With [`tracing.propagate`](../technical/configuration.md#tracing-keys) in the config, or `tracing: true` on a client, each request carries a W3C `traceparent` header: `00-<trace id>-<span id>-<flags>`. [Trace a test run](../../how-to/http-and-apis/tracing.md) shows the setup.

```ts title="src/clients.ts"
import { HTTP } from "@autometa/autometa";

export const cafe = HTTP.create({ baseUrl: process.env.CAFE_URL ?? "http://localhost:4000", tracing: true });
export const payments = cafe.with({ baseUrl: "https://payments.example", tracing: false });
```

| What | Rule |
| --- | --- |
| Trace id | One for each attempt of a scenario, shared by every client. A call made outside a scenario, in a script or a feature hook, has one of its own. |
| Span id | One for each request sent, so each retry has its own. |
| Flags | `01` when the trace is sampled, `00` when it is not: see [`tracing.sample`](../technical/configuration.md#tracing-keys). |
| `baggage` | With `tracing.baggage`, `autometa.run` and `autometa.scenario`, after any members the request already has. |
| Your own header | A `traceparent` on the client, the request or the call's `headers` option is sent as you wrote it, and no `baggage` is added. |
| A client's `tracing` | `false` sends no context whatever the config says; `true` sends it whatever the config says. |
| Export | With [`tracing.export`](../technical/configuration.md#tracing-keys), each request that carries Autometa's `traceparent` is also a span, with the id it sent: named by method and route template, never the concrete path. |

The headers are added before the plugins run. A plugin reads the ids of the request from `exchange.trace` (`{ traceId, spanId, sampled }`), and `onSettled` from `trace`, the same shape as the record's `trace`.

```ts title="src/plugins/log-failures.ts"
import type { HTTPPlugin } from "@autometa/autometa";

export const logFailures: HTTPPlugin = {
  name: "log-failures",
  onSettled({ response, trace }) {
    if (trace && (!response || response.status >= 500)) console.log(`server trace ${trace.traceId}`);
  },
};
```

While a request with Autometa's `traceparent` is being sent through `fetch`, a second `traceparent` that an instrumentation in the test process adds is removed, so the server reads one header and it is the recorded one.

### The `httpClient` fixture

`@autometa/http/runner` exports `httpClient(options | (world) => options, { scope }?)`, the client as a [package fixture](../../guide/suite-tree.md#http) of the suite tree: it puts `http` at the top of the world, one client per scenario by default. `@autometa/autometa` exports it from its root, so a project imports `httpClient` from there; a project that installs `@autometa/http` on its own imports it from `@autometa/http/runner`. It is a separate entry point, so `@autometa/http` itself imports nothing from the suite tree; `@autometa/suite-tree` and `@autometa/env` are optional peer dependencies, needed only by `/runner` (install them if you use `@autometa/http` without core). The entry point shares the main entry's classes: a client it builds is an `instanceof HTTP`, its failures are `instanceof HTTPError`, and `HTTP.registerSharedPlugin` reaches it. `@autometa/http` exports `HTTP`, `HTTPError`, `HTTPTransportError`, `HTTPSchemaValidationError` and `HTTPPollTimeoutError` as values, so `rejects.toThrow(HTTPError)` works with an import from that package alone.

| Option | Meaning |
| --- | --- |
| `baseUrl`, `headers`, `timeout`, `retry`, `spec`, `parseAs`, `transport`, `plugins` | as in `HTTP.create`. Plugins run after the ledger |
| `signal` | an `AbortSignal` added to the scope's own |
| `redirects`, `mask` | as in `HTTP.create`: [redirects](#redirects) and [masking by name](#masking-by-name) |
| `tracing` | as in `HTTP.create`: [trace context](#trace-context). Default: what the config says |
| `capture` | `true`, or `{ bodyLimit }` (default 4000): after each call, attach a text rendering of the exchange to the running step, with every line redacted, and a [credential header](#credential-headers) masked by name. Off by default |

What every call through the client, and through any client derived from it, gets: a ledger record (see above); redaction of the env's `.secret()` values in `capture`'s text and in the `request`, `response`, `cause` and `originalError` an `HTTPError` holds ([what an error holds](#what-an-error-holds)), however deep a secret sits in a body (a body that refers to itself is shown as `[Circular]` where it loops); and cancellation when the fixture's scope ends, after the scope's cleanups and teardowns have run, so a cleanup can still call the client (calls in flight are aborted then; calls made later fail at once with an `HTTPTransportError` whose cause says that the scenario, or the scope the fixture was given, has ended). The function form receives the factory world (`env`, `app`, `cleanup`) and may be `async`; a step then waits for the fixture like any [asynchronous fixture](../../guide/suite-tree.md#asynchronous-fixtures).

The fixture also brings the HTTP matchers and `ensure.http.last(...)` to its node and the nodes below (see [where the matchers come from](#the-exchange-ledger)). Its type says so (`BringingFixtureDef`), and `HttpBrings` names what it brings.

`capturePlugin(options)` is the plugin behind `capture`, for a client you build yourself. The `HttpClient` type is `HTTP`.

The ledger record names headers and parameters and holds no values (so a secret is never in it; the one URL it holds is a redirect hop, masked); `capture` is the opt-in rendering with values, masked as `‹ENV_KEY›`. A secret is masked when its env was read in the run: declare it with `.secret()` in `defineEnv`.

#### Credential headers

A header that carries a credential is masked by its name, whether or not the env declares its value a secret. A bearer token that a fixture got from a sign-in is in no env, and it still must not reach a failure's text, a `capture` attachment, the report or the Messages stream. The check is on the header's name, whatever its case, and it applies to a request's headers and a response's headers alike:

| Header | What shows | Example |
| --- | --- | --- |
| `authorization`, `proxy-authorization` | the scheme, then the mask | `Bearer ‹masked›`, `Basic ‹masked›` |
| `x-api-key`, `api-key` | the mask | `‹masked›` |
| `cookie` | each cookie's name, its value masked | `theme=‹masked›; session=‹masked›` |
| `set-cookie` | the cookie's name and its attributes, the value masked | `session=‹masked›; Path=/; HttpOnly` |

The scheme stays so that a failure still says what kind of credential it was. A value that the env declares secret, or that a step registered with `registerSecrets`, keeps showing its own name: `Bearer ‹BARISTA_TOKEN›` instead of `Bearer ‹masked›`. In a `cookie` or `set-cookie` value a declared secret is named wherever it sits, in a cookie's name or an attribute (`Path=/‹TENANT›`) as well as in a value. When a registered secret is only a part of the value (`Bearer <token>-and-more`), the whole credential is masked, so nothing of it is left on show. Any other header is shown as it is, and only a declared secret in it is masked.

The list of credential names is built in and a request can show one (see [Reveal](#reveal)). To mask another header, query parameter or body field by what it is called, use [`mask`](#masking-by-name). To mask a value wherever it appears, whatever it is called, register the value with `registerSecrets({ SESSION: value })`, which masks it in every header, in the URL and in the bodies. The request that was sent is never changed: only what is written down (the failure's text, the `capture` attachment, the request and response an `HTTPError` holds) is masked.

```ts
import { registerSecrets } from "@autometa/autometa/env";

// A token that no env declares: register it, so output shows ‹BARISTA_TOKEN› and not ‹masked›.
registerSecrets({ BARISTA_TOKEN: signedIn.data.token });
```


### Masking by name

Masking by value hides a secret wherever it appears (the env's `.secret()` values, `registerSecrets`). Masking by name hides whatever has a given name: a header, a query parameter, a field of a JSON body. Use it for a value no env declares, such as a session id the server hands out. `mask` takes the names:

```ts
import { HTTP } from "@autometa/autometa";

const cafe = HTTP.create({
  baseUrl: "https://cafe.example.test",
  mask: {
    headers: ["x-session-id"],             // any case; request and response headers
    query: ["api_token"],                  // the value of the parameter, in every URL that is recorded
    fields: ["**.password", "data.card.number"], // JSON paths in request and response bodies
  },
});
```

A masked value shows as `‹masked›` (a declared secret keeps showing its own name, `‹CAFE_PASSWORD›`) in a failed check, the `capture` attachment, the request and response an `HTTPError` holds, the ledger's redirect URLs and the report. **The response the test receives is never changed**: `response.data.password` is still the password.

| Name | Matches |
| --- | --- |
| `headers` | a header name, without regard to case |
| `query` | a query parameter name, without regard to case: its value (up to the next `&` or `#`, or to a space when the URL is in a sentence; a quote or an apostrophe is part of it) in the request URL, (a name also masks the forms the client writes an array or an object in: `api_token[]`, `api_token[0]`, `api_token[k]`, `api_token.k`), in a redirect hop's URL and in its `Location`, and in any message that shows a URL |
| `fields` | a JSON path from the root of the body: keys joined by `.`. `*` stands for one key, `**` for any number of them (also none), so `**.password` finds `password` at any depth, `data.*.number` one level under `data`. An array adds no level: `orders.card.number` reaches every order's `card.number`. A masked field's whole subtree is replaced |

A body nested more than 500 levels deep is walked that far: what lies beyond is shown as `‹omitted: nested beyond 500 levels›` in what is recorded, never unmasked. The body the test receives is not changed.

`fields` apply to JSON bodies: a parsed value, or text and bytes that parse as JSON. A form-encoded body is text, and its fields are not read; mask its parameters by value.
A `Buffer` or typed array nested inside an object body is sent as a list of numbers, so `fields` do not read JSON inside it.
Bytes that are not valid UTF-8 text are not searched for a secret: an `HTTPError` holds a body of them as it is.
A value a mask takes out of the request or response is searched for in an `HTTPError`'s message and cause as it is, URI-encoded and JSON-escaped, and not in other encodings (base64, hex, HTML entities and so on; a `.secret()` value is also known by its base64).

#### Built-in names

These query parameters carry a credential, so they are masked in every recorded URL without a `mask`, whatever the case of their name:

| Name | What it is |
| --- | --- |
| `X-Goog-Signature`, `X-Goog-Credential` | a Google Cloud signed URL |
| `X-Amz-Signature`, `X-Amz-Credential`, `X-Amz-Security-Token` | an Amazon S3 presigned URL |
| `Signature`, `Policy` | a CloudFront signed URL |
| `sig` | an Azure SAS |
| `upload_id` | a resumable upload's session id: anyone holding the URL can upload |
| `access_token` | an OAuth bearer token in the query (RFC 6750) |

A bare `key` is not built in: it is too generic to mask by default, so a `mask` or the config's `reporting.mask` names it. The [credential headers](#credential-headers) are built in too. A client cannot reveal a built-in name; one request can (below).

These names are masked in a URL that is recorded from a **response header** as well: `Location`, `Content-Location`, `Link` (each URL between `<` and `>`) and `Refresh`. A resumable upload returns its session URL in `Location`, and a redirect does too, so `Location: https://storage.example.test/upload?upload_id=abc&name=x` is recorded as `…/upload?upload_id=‹masked›&name=x`. The header the test receives is unchanged.

#### Scopes: the most specific wins

A name is masked by the widest scope that names it and shown again by a narrower one that `reveal`s it. From widest to narrowest:

1. the built-in names;
2. the config's [`reporting.mask`](../technical/configuration.md#reportingmask), for every client;
3. the client's `mask` (and the `mask` of a client derived from it with `.with({ mask })` or `.mask(...)`, which adds to it);
4. a rule with `where`, for the operations it names;
5. the `mask` of one request: `client.get({ mask: { ... } })`.

```ts
const sessions = HTTP.create({
  baseUrl: "https://cafe.example.test",
  mask: [
    { fields: ["**.password"] },                                // every operation of this client
    { where: "POST /v1/sessions", reveal: { fields: ["password"] } }, // except this one: a documented, public value
    { where: ["createToken"], fields: ["clientSecret"] },       // an operationId, when the client has a spec
  ],
});
```

`where` is an `operationId` (the client needs a spec for it to match) or `"METHOD /path/{param}"`, matched against the request's path template and against the path that was sent. `mask` is one scope or a list of them; the same shape is the client's, a rule's and a request's, so the example above reads the same in `httpClient({ mask })`.

Within one scope a mask beats a reveal for the same name, and a scope with `where` counts as narrower than the client's plain ones whatever order they are written in.

#### Reveal

`reveal` takes the same lists (`headers`, `query`, `fields`) and shows names that a wider scope masks. It is for a value that is a secret in one app and public in another: one client masks `password`, a client for the documented sign-in endpoint reveals it.

```ts
await client.route("files", "o_1").get({ mask: { reveal: { query: ["X-Goog-Signature"] } } });
```

- The **config** takes no `reveal` (nor `where`): it is the widest scope. Writing one there is [`AM4115`](../technical/error-codes.md#am4115).
- A **client** or a rule with `where` cannot reveal a built-in name; only one request can. That is [`AM4114`](../technical/error-codes.md#am4114) at the point the client is built.
- A **declared secret** can never be revealed. A field a rule shows still has the env's `.secret()` values inside it masked: `"password":"‹CAFE_PASSWORD›"`.
- Whatever a scope showed is marked. The ledger's record has `revealed`, the names and never the values; the capture text ends with `shown by rule: body field password`; the report lists them under "Shown by rule". It is visible that it was on purpose.

An option that is not valid (`mask: { feilds: [...] }`, a path with an empty segment, a `where` in a request's `mask`) is [`AM4114`](../technical/error-codes.md#am4114).

### Streaming Responses

If you need the raw response body (stream) rather than parsed JSON/text, enable streaming:

```ts
const response = await http.asStream().get();
// response.data is the raw stream (transport-dependent)
```

A streamed body is never read, so it is never validated: `.returns({ ... })` and streaming cannot be combined. A streamed response is typed `unknown` whatever `.returns` said before it, `.asStream().returns({ ... })` does not compile, and a request that has both fails before it is sent with [`AM4109`](../technical/error-codes.md#am4109). `.returns<T>()` validates nothing, so it may say what the stream is: `http.asStream().returns<Readable>().get()`.

The `signal` of the client, `abortSignal` and a per-call `signal` still abort a streamed body while it is being read. The timeout does not: it ends once the response arrives. Read the body or cancel it when you are done with it, so the client can let go of those signals.

### Transports

The Fetch transport is the default, and the only one that ships: `HTTP.create()` uses it. A transport is an object with a `send` method (`HTTPTransport`, exported from `@autometa/http`), so a client can take another one.

The `signal` in a transport's options is always one of the attempt's own, never the one you gave. It aborts with the same reason when the timeout passes or a `signal`, `abortSignal` or lifetime `signal` aborts, so hand it to whatever sends the request. The client unlinks it from those signals when the attempt ends (a streamed body: when it has been read, cancelled or has failed), so a signal that lives as long as a worker collects no listeners, however many calls hang off it.

The axios transport is a recipe, not an export: `@autometa/http` does not depend on axios for anything it ships. Copy the file below into your project when you want to share an existing axios instance or have Node stream semantics. It is the whole transport, and it imports its types from `@autometa/http`:

```ts
// src/http/axios-transport.ts
import type { HTTPRequest } from "@autometa/autometa";
import type { HTTPTransport } from "@autometa/autometa";
import type { HTTPAdditionalOptions, HttpStatusCode } from "@autometa/autometa";

export interface AxiosRequestConfigLike extends Record<string, unknown> {
  url?: string;
  method?: string;
  headers?: Record<string, string | number | boolean | null | undefined>;
  params?: Record<string, unknown>;
  data?: unknown;
  validateStatus?: (status: number) => boolean;
  signal?: AbortSignal;
  responseType?: "arraybuffer" | "blob" | "document" | "json" | "text" | "stream";
}

export interface AxiosResponseLike<T = unknown> {
  status: number;
  statusText: string;
  data: T;
  headers?: Record<string, string | string[]>;
}

export interface AxiosLike {
  request(config: AxiosRequestConfigLike): Promise<AxiosResponseLike>;
}

export function createAxiosTransport(
  axios: AxiosLike
): HTTPTransport<AxiosRequestConfigLike> {
  if (!axios || typeof axios.request !== "function") {
    throw new Error("Axios transport requires an axios-like client instance.");
  }

  return {
    async send<TRequest, TResponse>(
      request: HTTPRequest<TRequest>,
      options: HTTPAdditionalOptions<AxiosRequestConfigLike> = {}
    ) {
      const {
        headers: optionHeaders,
        streamResponse,
        ...restOptions
      } = options;

      const config: AxiosRequestConfigLike = {
        url: request.fullUrl ?? "",
        method: request.method ?? "GET",
        headers: { ...request.headers },
        data: request.rawBody ? rawBytes(request.data) : request.data,
        validateStatus: () => true,
        // The body as bytes: axios would otherwise guess at JSON itself, turning a text `123` into a number. The client
        // reads the bytes by the response's `Content-Type`.
        responseType: "arraybuffer",
        ...restOptions,
      };

      if (optionHeaders) {
        config.headers = mergeHeaders(config.headers ?? {}, optionHeaders);
      }

      // `.raw(...)`: axios gives a body with no content type `application/x-www-form-urlencoded` (a string, bytes alike),
      // and with a JSON one it encodes a string again. `false` is axios's way to say "leave the header off".
      if (request.rawBody && !hasHeader(config.headers ?? {}, "content-type")) {
        config.headers = { ...config.headers, "Content-Type": false };
      }

      if (streamResponse) {
        config.responseType = restOptions.responseType ?? "stream";
      }

      const response = await axios.request(config);

      return {
        status: response.status as HttpStatusCode,
        statusText: response.statusText,
        headers: response.headers ?? {},
        data: response.data as TResponse,
      };
    },
  } satisfies HTTPTransport<AxiosRequestConfigLike>;
}

/**
 * A raw body as something axios sends untouched: `Buffer`s and `ArrayBuffer`s it passes through, a string it would encode
 * and a typed array it would reduce to its whole underlying buffer (which can be more than the view). So text becomes its
 * UTF-8 bytes and a view becomes a copy of exactly its bytes.
 */
function rawBytes(data: unknown): unknown {
  if (typeof data === "string") {
    return typeof Buffer !== "undefined" ? Buffer.from(data, "utf8") : new TextEncoder().encode(data).buffer;
  }
  if (ArrayBuffer.isView(data) && !(typeof Buffer !== "undefined" && Buffer.isBuffer(data))) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice().buffer;
  }
  return data;
}

function hasHeader(headers: Record<string, unknown>, name: string) {
  const lower = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === lower && headers[key] !== false);
}

function mergeHeaders(
  base: Record<string, string | number | boolean | null | undefined>,
  overrides: Record<string, string | number | boolean | null | undefined>
) {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined || value === null) {
      continue;
    }
    next[key] = String(value);
  }
  for (const [key, value] of Object.entries(overrides)) {
    // Header names are case-insensitive: a per-call value replaces (or, with null, removes) the inherited one however each is cased.
    const lower = key.toLowerCase();
    for (const existing of Object.keys(next)) {
      if (existing.toLowerCase() === lower) {
        delete next[existing];
      }
    }
    if (value !== undefined && value !== null) {
      next[key] = String(value);
    }
  }
  return next;
}
```

Then pass an axios instance to it:

```ts
import axios from "axios";
import { HTTP } from "@autometa/autometa";
import { createAxiosTransport } from "./http/axios-transport";

const http = HTTP.create({
  transport: createAxiosTransport(axios),
});
```

### HTTP Logs + Autometa Events

You can pair HTTP logging with Autometa test events (see [Events](../technical/events.md)) to create richer reporting.
If your runner executes scenarios concurrently, prefer storing logs in a `state` slot or a fixture instead of a single global `activeScenarioId`.

```ts
import { createLoggingPlugin, type HTTPLogEvent, HTTP } from "@autometa/autometa";
import { registerTestListener } from "@autometa/autometa/events";

let activeScenarioId: string | undefined;
const logsByScenario = new Map<string, HTTPLogEvent[]>();

HTTP.registerSharedPlugin(createLoggingPlugin((event) => {
  if (!activeScenarioId) {
    return;
  }
  const logs = logsByScenario.get(activeScenarioId) ?? [];
  logs.push(event);
  logsByScenario.set(activeScenarioId, logs);
}));

registerTestListener({
  onScenarioStarted({ event }) {
    activeScenarioId = event.scenario.id;
    logsByScenario.set(activeScenarioId, []);
  },
  onScenarioCompleted({ event }) {
    const logs = logsByScenario.get(event.scenario.id) ?? [];
    console.log(`[http] ${event.scenario.name}`, logs);
    activeScenarioId = undefined;
  },
});
```
