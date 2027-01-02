<!-- cspell:disable -->

# @autometa/http

Composable HTTP client utilities with transport adapters, fluent request builders, and batteries-included behaviors (error mapping, retries, logging, streaming).

## Installation

```bash
pnpm add @autometa/http
```

## Quick Start

```ts
import { http } from "@autometa/http";

const client = http().baseUrl("https://api.example.com");

const response = await client
	.get("/users")
	.query({ limit: 25 })
	.execute();

console.log(response.status); // 200
console.log(response.body);   // Parsed JSON payload
```

## Features

- Typed error hierarchy (`HTTPError`, `HTTPTransportError`, `HTTPSchemaValidationError`) with rich metadata
- AbortSignal propagation for cancellable requests
- Configurable retry policies (max attempts, delays, custom retry predicate)
- Scoped timeouts via `sharedTimeout()` / `timeout()` with automatic aborts
- Plugin system with logging hooks (see `createHttpLogger`)
- An exchange ledger, `ledgerPlugin()`: inside an Autometa run, each call is recorded (method, status, attempts, parameter and header names, never values) as an attachment on the running step, and `scenarioExchanges()` reads them back. It does nothing outside a run. See the [HTTP client reference](https://bendat.github.io/autometa/docs/reference/api/http-client#the-exchange-ledger).
- An OpenAPI spec on a client, `HTTP.create({ spec })` or `http.withSpec(spec)` (a spec from `@autometa/openapi`'s `loadSpec` fits): the ledger then names the operation of each call (`spec`, `specHash`, `template`, `operationId`, `match`), never the path that was requested. `autometa coverage openapi` counts these records. See [the exchange ledger](https://bendat.github.io/autometa/docs/reference/api/http-client#the-exchange-ledger).
- Derived clients, `client.with({ baseUrl, headers, timeout, retry, spec, signal, transport, keepCredentials })`: a new client that changes only what it is given and shares the plugins (the ledger among them) of the one it came from. Header names are case-insensitive, a header whose value is `undefined` is skipped, and `withoutHeader(name)` drops one the client inherited. `HTTP.create` takes the same settings.
- Credentials stay home: a request to another origin than the client's base URL goes without `authorization`, `proxy-authorization`, `cookie`, `x-api-key`, `api-key`, token and signed-URL parameters, and anything `mask` names, unless it says `keepCredentials: true`. See [credentials and other origins](https://bendat.github.io/autometa/docs/reference/api/http-client#credentials-and-other-origins).
- `httpClient(...)` from `@autometa/http/runner`: the client as a package fixture of the suite tree (see below).
- Streaming responses via `stream()`/`asStream()` without JSON parsing

## In a suite tree: `httpClient`

`@autometa/http/runner` is the client as a package fixture of an Autometa suite tree: it puts `http` at the top of the world, one client per scenario, built from the typed `env`. A project that installs `@autometa/autometa` imports the same function from its root (`import { httpClient } from "@autometa/autometa"`), which exports everything this package and its `/runner` entry export, and does not list `@autometa/http`. Without `@autometa/autometa`, install `@autometa/suite-tree` and `@autometa/env` next to this package: they are optional peer dependencies, needed only by the `/runner` entry point, and the main entry imports neither.

```ts
import { defineEnv, defineSuite, e } from "@autometa/autometa";
import { httpClient } from "@autometa/http/runner";

export const root = defineSuite({
  env: defineEnv({ CAFE_URL: e.url(), CAFE_API_KEY: e.string().secret() }),
  fixtures() {
    return {
      // `http` reaches every step as `({ http }) => ...`.
      http: httpClient(({ env }) => ({
        baseUrl: env.CAFE_URL,
        headers: { "api-key": env.CAFE_API_KEY },
        capture: true, // also attach a rendering of every exchange, with secrets masked
      })),
    };
  },
});
```

A group changes the client with an override, and a second service is a named fixture derived from it. Both share the ledger of the root client:

```ts
export const admin = root.group("admin", {
  fixtures({ override }) {
    // The admin service takes the cafe's key. Without `keepCredentials` it is not sent to another origin.
    return { http: override(({ http, env }) => http.with({ baseUrl: env.ADMIN_URL, keepCredentials: true })) };
  },
});

export const loyalty = root.group("loyalty", {
  fixtures() {
    return {
      loyaltyApi: ({ http, env }) =>
        http.with({ baseUrl: env.LOYALTY_URL, headers: { "x-loyalty-key": env.LOYALTY_KEY } }).withoutHeader("api-key"),
    };
  },
});
```

Every call through the client, and through any client derived from it, is recorded in the exchange ledger in the order the calls were made, masks the env's `.secret()` values in what it writes (`capture`) and in the request and response an `HTTPError` holds, and is cancelled when the scenario ends, after its cleanups have run. See [the suite tree guide](https://bendat.github.io/autometa/docs/guide/suite-tree#http) and the [reference](https://bendat.github.io/autometa/docs/reference/api/http-client#the-httpclient-fixture).

## HTTP steps (`@autometa/http/steps`)

`@autometa/http/steps` provides declarative business-language step packs (`defineHttpSteps`), generic outcome steps (`httpOutcomeSteps`), and Karate-style technical HTTP steps (`httpSteps`, configurable via `httpSteps.with({ http, payloadDir, schemas, fields })`), all backed by your `http` fixtures, pack-private response slots, exchange ledger redaction, `#(...)` templates, and fuzzy markers (`#string`, `#uuid`, `#ignore`, `##...`, `#[]`, etc.):

```ts
import { defineHttpSteps, httpOutcomeSteps } from "@autometa/http/steps";

export const orderSteps = defineHttpSteps("orders", {
  responses: { order: "Place Order" },
  actions: {
    "I place an order for {string}": {
      args: ["drink"],
      request: "POST /orders",
      body: { drink: "#(drink)" },
      storeAs: "order",
    },
  },
  checks: {
    "the order is accepted": {
      response: "order",
      status: 201,
      contains: { id: "#uuid", status: "queued" },
    },
  },
});
```

Customized technical packs retain their selected client and fixture space. Their default response phrase follows the pack name (`http-steps:custom response` for `httpSteps.with({ fields: {} })`); give packs distinct names and explicit response phrases when needed. Absolute request URLs replace inherited routes, and request paths preserve repeated and trailing slashes.

### Which client a mapped pack sends through

By default a `request` action uses the fixture `http`, and an `operation` action uses the client whose spec has the operation. `clients: ["backOffice"]` names the fixtures a pack may use instead. A pack anchored on a suite-tree node, `defineHttpSteps(node, name, config)`, also takes `http`, in three forms:

| `http` | Example |
| --- | --- |
| a client fixture's name | `http: "backOffice"` |
| a client | `http: HTTP.create({ baseUrl: "https://till.cafe.test" })` |
| a selector of the node's world | `http: (world) => world.app.adminApi.client` |

```ts
import { defineHttpSteps } from "@autometa/http/steps";
import { root } from "./suite"; // its fixtures include adminApi: () => new AdminApi()

export const adminSteps = defineHttpSteps(root, "admin", {
  http: (world) => world.app.adminApi.client,
  responses: { shop: "Shop" },
  actions: {
    // `storeAs` is optional: this answer is read by nothing, so it is not stored.
    "the manager rings the bell": { request: "POST /bell" },
    "the manager opens the shop": { request: "POST /shops/current/open", storeAs: "shop" },
  },
  checks: { "the shop is open": { response: "shop", status: 200 } },
});
```

The selector is typed from the anchor, is read at each request and may be async. `http` and `clients` do not go together. `.with({ http })` takes all three forms on an anchored pack (a name only on one without an anchor) and keeps the anchor's `app` and `env` in the copy's type.

Attach packs to any suite-tree node (`use: [orderSteps, httpOutcomeSteps]`), re-target named service fixtures with `.with({ http: "loyaltyApi" })`, or route `operation: "<operationId>"` actions across OpenAPI-backed client fixtures. See the [mapped HTTP steps guide](https://bendat.github.io/autometa/docs/how-to/http-and-apis/mapped-http-steps) and the [technical HTTP steps guide](https://bendat.github.io/autometa/docs/how-to/http-and-apis/technical-http-steps).

## Error Handling

Errors thrown by the client expose status, request metadata, and transport details. Catch specific subclasses when you need to branch logic:

```ts
import { HTTPTransportError } from "@autometa/http";

try {
	await http().get("/slow").execute();
} catch (error) {
	if (error instanceof HTTPTransportError) {
		console.error("Transport failure", error.transport);
	}
}
```

## Retries & Delays

```ts
await http()
	.get("/flaky")
	.retry(config =>
		config
			.maxAttempts(3)
			.delay(fn => fn.exponential({ base: 100, max: 2000 }))
			.shouldRetry(({ response }) => response?.status === 503)
	)
	.execute();
```

## Streaming Responses
## Timeouts

Apply timeouts without wiring your own `AbortController`. Timeouts compose with existing signals and respect retries:

```ts
await http()
	.timeout(5000)
	.get();

// combine with a per-request signal
const controller = new AbortController();
await http()
	.timeout(2000)
	.get({ signal: controller.signal });
```

Timeouts use `AbortController` under the hood and can be shared (`sharedTimeout`) or scoped per request.

Set `stream()` when you want the raw response stream. Transports bypass JSON parsing and validation so you can pipe the body directly:

```ts
const stream = await http()
	.get("/events")
	.stream()
	.execute();

for await (const chunk of stream.body) {
	process.stdout.write(chunk);
}
```

## Testing

The package ships with Vitest unit suites and integration tests that exercise the fluent builder against live-like transports. Run everything with:

```bash
pnpm --filter @autometa/http test
```

Integration tests are the recommended place to add coverage for additional transport behaviors (such as verifying streaming support end-to-end).

Integration tests run against a real `node:http` server on an ephemeral loopback port (no external network) and double as a usage playbook:

```bash
pnpm --filter @autometa/http test:integration
```

- `integration/http.poll.integration.test.ts`: `poll` until a body predicate passes, failing fast from the predicate, `HTTPPollTimeoutError` for attempt and time budgets, fixed and function intervals, and how `poll` composes with `retry`, `throwOnServerError`, `.timeout(ms)`, derived/shared configuration and dynamic headers.
- `integration/http.retry-backoff.integration.test.ts`: `fixed`, `linear` (default) and `exponential` backoff timing, which failures are retried (5xx with `throwOnServerError`, reset and refused connections) and which are not (4xx, 5xx without `throwOnServerError`, anything `retryOn` rejects).
