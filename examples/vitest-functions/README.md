# Vitest Functions Example

This package demonstrates how to exercise the Brew Buddy feature catalogue with the Autometa CLI and a custom Vitest-backed step harness.

## Running the feature suite

1. Ensure the Brew Buddy API is running locally (see `examples/.api`).
2. Build the Autometa CLI once so the `autometa` binary is available:
   ```sh
   pnpm --filter @autometa/cli run build
   ```
3. Execute the feature specifications from this package directory:
   ```sh
   pnpm --filter @autometa/examples-vitest-functions exec autometa run
   ```
   The CLI will pick up `autometa.config.ts`, register the Brew Buddy steps, and execute the feature files in `examples/.features`.

Use `pnpm run features` inside this package for a shorthand command.

## What this demonstrates: waiting for asynchronous work with `poll`

`../.features/orders/order-readiness.feature` drives the Brew Buddy brewing endpoint, which accepts an order at once (`202`, status `brewing`) and only reports its final status after a number of status checks. The steps live in `src/steps/order-readiness.ts`; the whole recipe is `waitForOrderStatus`.

| Scenario | Behaviour it pins down |
|----------|------------------------|
| An order eventually becomes ready | `poll` re-sends `GET /orders/:ticket` every `interval` until `until` returns `true`, then resolves with that response. One request per poll attempt. |
| A cancelled order fails fast instead of waiting for the timeout | Throwing from `until` stops polling immediately and the error propagates unchanged, so a terminal failure does not wait for the whole budget. |
| Give up with a clear error when the order is not ready in time | When `attempts` (or `timeout`) is spent, `poll` throws `HTTPPollTimeoutError` with `reason`, `attempts` and the last `response` attached. |
| Ride out a temporary status outage while waiting | With `throwOnServerError(true)` and `retry({ backoff: "exponential" })`, a `503` is re-sent inside the same poll attempt: 2 poll attempts, 4 HTTP requests. |

Minimal adoption code:

```ts
const order = await http
  .route("orders", ticket)
  // optional: re-send transient 5xx responses inside a poll attempt
  .throwOnServerError(true)
  .retry({ attempts: 3, delay: 50, backoff: "exponential" })
  .poll<Order>({
    until: (res) => {
      if (res.data.status === "cancelled") throw new Error("order was cancelled"); // fail fast
      return res.data.status === "ready";
    },
    interval: 100, // fixed wait between requests, never multiplied
    timeout: 10_000, // and/or attempts: 20; at least one is required
  });
// When the budget runs out: HTTPPollTimeoutError { reason, attempts, elapsedMs, response }
```

`.route(...)`, `.retry(...)` and the other non-`shared*` methods return a derived copy, so the shared client used by other steps is not changed. Lower-level behaviour (interval timing, deadline clamping, `.timeout(ms)` for hung requests, shared vs derived configuration, backoff strategies) is covered by the integration tests in `packages/http/integration`.

## Architecture Notes

### World State & Services

The global `BrewBuddyWorld` object is kept lean. Complex state management is delegated to specialized services like `BrewBuddyStreamManager`.

- **BrewBuddyStreamManager**: Handles Server-Sent Events (SSE) connections, buffering events, warnings, and errors. It encapsulates the logic for waiting for specific events or counts, keeping the World object focused on high-level coordination.

### Utilities

- **`src/utils/json.ts`**: Provides robust JSON path resolution and value coercion, used for verifying API response structures.
- **`src/utils/assertions.ts`**: Wraps `@autometa/assertions` to provide domain-specific assertion helpers, such as `requireResponse` and path-based expectations.
- **`src/utils/sse.ts`**: A lightweight SSE client implementation that supports waiting for events and handling stream lifecycle.

### Testing

Unit tests for the utility modules are located in `src/utils/__test__/`. Run them with:

```sh
pnpm test
```

