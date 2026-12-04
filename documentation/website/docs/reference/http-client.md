---
sidebar_position: 8
---

# HTTP Client

The `@autometa/http` package provides a fluent, type-safe HTTP client designed for testing. It includes built-in support for retries, logging, and schema validation. Most fluent calls *derive a narrower client* (a new `HTTP` instance with additional scope), while `shared*` calls mutate the current instance.

## Derivable (Recursive) Client Model

Think of `HTTP` as a “recursive builder”: each call produces a more specific client that carries forward everything configured so far (base URL, route segments, headers, params, retry policy, hooks, schema rules, etc).

- **Derived calls** (e.g. `route`, `header`, `param`, `retry`, `schema`) return a new client and do not affect the original.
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

## Basic Usage

The `HTTP` class is the entry point. Configure a shared instance and then compose requests with `.route(...)`, `.param(...)`, `.header(...)`, etc.

```ts
import { HTTP } from "@autometa/http";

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

Supported methods: `get`, `post`, `put`, `patch`, `delete`, `head`, `options`.

```ts
await http.route("users").data({ name: "Bob" }).post();
```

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

Query params are serialized by Autometa (via `URLSearchParams`) before the request hits the transport, so the behaviour is consistent across Fetch and Axios.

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

## Response Handling

Each method returns an `HTTPResponse` object.

```ts
const response = await http.route("users").get();

response.status;       // number
response.statusText;   // string
response.headers;      // Record<string, string> (lowercased keys)
response.data;         // Parsed body (JSON, text, etc.)
```

### Transforming responses

If you want to project a response into a domain model (or just return a subset),
use `transform(...)`. The transformer runs **after** parsing and schema validation.

```ts
import { HTTP } from "@autometa/http";

type User = { id: number; name: string };

const userName = await HTTP.create()
	.url("https://api.example.com")
	.route("users", 1)
	.transform<User>((response) => response.data.name)
	.get();
// userName: string (inferred)
```

You can also combine it with schema validation:

```ts
import { z } from "zod";

const UserSchema = z.object({ id: z.number(), name: z.string() });

const userId = await HTTP.create()
	.url("https://api.example.com")
	.route("users", 1)
	.schema(UserSchema, 200)
	.transform((response) => response.data.id)
	.get();
```

### Schema Validation

You can validate the response body against a schema for specific status codes (or ranges). If validation fails, it throws an `HTTPSchemaValidationError`.

```ts
import { z } from "zod";

const UserSchema = z.object({
	id: z.number(),
	name: z.string(),
});

const user = await http
	.route("users", 1)
	.schema(UserSchema, 200)
	.get();

// user.data is typed as { id: number, name: string }
```

## Advanced Configuration

### Retries

Configure retry logic for flaky endpoints.

```ts
await http
	.route("flaky-endpoint")
	.retry({
		attempts: 3,
		delay: 1000,
		retryOn: ({ response }) =>
			[500, 502, 503].includes(response?.status ?? 0),
	})
	.get();
```

By default a numeric `delay` grows linearly (`delay * attempt`; with no `delay` the base is 100ms).
Use `backoff` to choose the growth explicitly:

```ts
.retry({ attempts: 4, delay: 200, backoff: "fixed" }); // 200, 200, 200, 200
.retry({ attempts: 4, delay: 200, backoff: "linear" }); // 200, 400, 600, 800 (default)
.retry({ attempts: 4, delay: 200, backoff: "exponential" }); // 200, 400, 800, 1600
```

`backoff` is ignored when `delay` is a function, since the function already returns the exact delay.

### Polling

`retry` only re-sends a request when it throws (a transport error, a 5xx with `throwOnServerError`, or a
schema failure). A `200` response whose body says the work is still in progress is returned as-is.
For body-driven waits, such as creating a job and polling until it reaches a terminal state, use `poll`:

```ts
const job = await http
	.route("jobs", jobId)
	.poll<{ status: "running" | "completed" | "failed" }>({
		until: (response) => response.data.status !== "running",
		interval: 500, // fixed wait between requests, in ms (default 1000)
		timeout: 30_000, // overall budget in ms
		// attempts: 20,  // and/or a maximum number of requests
	});
```

- `poll` re-sends the same request (GET by default; pass `method` for others) until `until(response, { attempt, elapsedMs })`
  returns `true` (it may be async), then resolves with that response.
- At least one of `timeout` or `attempts` is required so a poll can never run forever.
- When the budget is exhausted an `HTTPPollTimeoutError` is thrown. It carries the last `response`, the `request`,
  the number of `attempts`, `elapsedMs` and a `reason` (`"timeout"` or `"attempts"`).
- `interval` may be a number or a function of the attempt number. It is never multiplied, and the wait is
  shortened so that polling never sleeps past `timeout`.
- Each poll request goes through the normal pipeline, so a configured `retry` policy still protects each
  individual request from transient failures. Errors from a request or from `until` are propagated unchanged.
- A single request that hangs is not interrupted by the poll `timeout`; combine it with `.timeout(ms)` or
  `.abortSignal(...)` when that matters.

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
import { HTTP, type HTTPPlugin } from "@autometa/http";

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

### Streaming Responses

If you need the raw response body (stream) rather than parsed JSON/text, enable streaming:

```ts
const response = await http.asStream().get();
// response.data is the raw stream (transport-dependent)
```

### Transports

By default, `HTTP.create()` uses a Fetch-based transport. You can swap in an Axios transport when you need Node stream semantics or want to share an existing Axios instance:

```ts
import axios from "axios";
import { HTTP, createAxiosTransport } from "@autometa/http";

const http = HTTP.create({
	transport: createAxiosTransport(axios),
});
```

### HTTP Logs + Autometa Events

You can pair HTTP logging with Autometa test events (see [Events](./events)) to create richer reporting.
If your runner executes scenarios concurrently, prefer storing logs on the world/app instead of a single global `activeScenarioId`.

```ts
import { createLoggingPlugin, type HTTPLogEvent, HTTP } from "@autometa/http";
import { registerTestListener } from "@autometa/events";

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
