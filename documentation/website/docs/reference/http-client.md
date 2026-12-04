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
or `HTTPTransportError: Failed to execute HTTP request`).

### Polling

`retry` does not help when the server answers successfully but the work is not done yet. A `200` response
whose body says `"status": "running"` does not throw, so it is returned as-is. For body-driven waits, such as
starting a job and waiting until it reaches a terminal state, use `poll`:

```ts
const job = await http
	.route("jobs", jobId)
	.poll<{ status: "running" | "completed" | "failed" }>({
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

```ts title="src/steps/report-export.steps.ts"
import { HTTP, HTTPPollTimeoutError } from "@autometa/http";
import { Then, When, ensure } from "../step-definitions";

type JobStatus = "queued" | "running" | "completed" | "failed";

interface ExportJob {
	id: string;
	status: JobStatus;
	downloadUrl?: string;
	failureReason?: string;
}

// Part of your world type (see `.withWorld(...)` on the runner builder).
interface ReportsWorld {
	exportJob: ExportJob;
}

const TERMINAL: ReadonlySet<JobStatus> = new Set(["completed", "failed"]);

const api = HTTP.create().url(process.env.REPORTS_API_URL ?? "http://localhost:4000");

When("I request a sales report export", async (world: ReportsWorld) => {
	const response = await api.route("reports", "exports").data({ report: "sales" }).post<ExportJob>();
	ensure(response.status).toBe(202);
	world.exportJob = response.data;
});

Then("the export eventually completes", async (world: ReportsWorld) => {
	const job = await api
		.route("reports", "exports", world.exportJob.id)
		// Each status check is a normal request: a brief 503 is retried inside the
		// same poll attempt, with 100ms, 200ms, 400ms between retries.
		.throwOnServerError(true)
		.retry({ attempts: 3, delay: 100, backoff: "exponential" })
		.poll<ExportJob>({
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

	world.exportJob = job.data;
});

Then("the export has a download link", (world: ReportsWorld) => {
	ensure(world.exportJob.status).toBe("completed");
	ensure(world.exportJob.downloadUrl).toBeDefined();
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
import { HTTPPollTimeoutError } from "@autometa/http";

Then("the export completes within {int} checks", async (checks: number, world: ReportsWorld) => {
	try {
		await api
			.route("reports", "exports", world.exportJob.id)
			.poll<ExportJob>({ until: ({ data }) => data.status === "completed", interval: 500, attempts: checks });
	} catch (error) {
		if (error instanceof HTTPPollTimeoutError) {
			const last = error.response?.data as ExportJob | undefined;
			throw new Error(
				`Export ${world.exportJob.id} was still "${last?.status}" after ${error.attempts} checks (${error.elapsedMs}ms)`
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
