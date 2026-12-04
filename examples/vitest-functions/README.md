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

## Playbook: ensure matchers on API responses

`features/assertions/ensure-matchers.feature` runs against the Brew Buddy API
together with the shared catalogue (this package also reads its own
`features/` directory, see `vitest.config.ts` and `autometa.config.ts`). The
step code is in `src/steps/ensure-matchers.ts`.

### What this demonstrates

| Scenario | Behaviour |
| --- | --- |
| toMatchObject passes on a partial match of the order body | Only the listed keys are compared; nested arrays are matched element by element |
| toMatchObject fails with a diff when the body differs | The failure names the matcher and shows an Expected/Received diff of the mismatching key |
| toHaveProperty checks nested paths and values | `"items[0].milk"` style paths, key-array paths, presence-only checks and `.not` |
| toHaveProperty explains a wrong value and a missing path | Failures name the path and show the value found there, or say that it does not exist |
| rejects.toThrow captures the HTTP error from a 404 | Passing an error class narrows the chain to that error so you can keep asserting; substrings and RegExps also work |
| rejects.toThrow fails when the request succeeds | `.not.rejects.toThrow()` asserts a call resolves; the positive form fails with "Expected promise to reject, but it resolved" |
| toThrow guards a synchronous helper | `toThrow(substring)` and `toThrow(RegExp)` on a function that throws |
| toThrow fails when the function returns normally | The failure says the function returned normally |
| toBe compares literal-union values with plain step values | `ensure(order.status).toBe(status)` where `status` is a `string` step argument, with no cast |

Failure scenarios use `src/utils/expect-failure.ts`: it captures the
`EnsureError` a matcher throws and checks its matcher name and message
fragments, so a change to the failure output fails the scenario.

`src/type-tests/ensure-equality.test-d.ts` holds the type-level guarantees for
`toBe` and is checked by `pnpm type-check`: comparisons against a widened
primitive must compile, and a different primitive or a mismatched object shape
must still be a compile error.

Minimal adoption code:

```ts
import { HTTPError } from "@autometa/http";

// Partial body match and nested property checks
ensure(response.data).toMatchObject({ status: "queued", items: [{ name: "Flat White" }] });
ensure(response.data).toHaveProperty("items[0].milk", "oat");

// A client call that should fail; the chain continues with the HTTPError
const rejection = await ensure(client.get()).rejects.toThrow(HTTPError);
rejection.toHaveProperty("response.status", 404);

// A synchronous guard
ensure(() => requireResponse(world)).toThrow("No HTTP response recorded");

// Literal union vs a plain string, no cast needed
ensure(order.status).toBe(statusFromStep);
```

## Playbook: matcher values, soft checks and ensure.all

`features/assertions/ensure-matcher-values.feature` runs against the Brew Buddy
API like the playbook above. The step code is in
`src/steps/ensure-matcher-values.ts`.

| Scenario | Behaviour |
| --- | --- |
| Matcher values describe the fields that change on every run | `is.stringMatching`, `is.any(Number)`, `is.stringContaining` stand in for the id, ticket, total and timestamp inside one `toMatchObject` |
| Matcher values nest inside arrays and other matcher values | `is.arrayContaining([is.objectContaining({ ... })])`, `is.closeTo`, and a matcher value as the expected value of `toHaveProperty` |
| A failed matcher value prints readably and shows only the real difference | The failure prints `StringMatching /^ORD-/` and `Any<Number>`; fields that matched do not appear as `-`/`+` lines |
| ensure.soft checks every field of the order in one step | Three `ensure.soft(...)` checks in one Then step; if any failed, the step fails at its end listing each failure |
| ensure.soft takes a function subject | `ensure.soft(() => requireResponse(world)).toThrow(...)` is a soft check of a throw |
| ensure.all reports every failed assertion in the block at once | Hard assertions in the block are collected; the block throws one `EnsureAggregateError` listing each failure in order |

A step with a failing soft check fails its scenario, so this playbook shows the
passing form and captures the aggregated error from `ensure.all`.
`examples/hook-semantics` (`features/soft-assertions.feature`) runs the failing
forms on purpose and checks the step failure output.

```ts
import { is } from "@autometa/assertions";

Then("the order matches the queued shape", (world) => {
  ensure(world.app.lastResponseBody).toMatchObject({
    id: is.stringMatching(/^[0-9a-f-]{36}$/),
    ticket: is.stringMatching(/^TCK-\d+$/),
    status: "queued",
    total: is.any(Number),
    items: is.arrayContaining([is.objectContaining({ name: "Flat White" })]),
  });
});

Then("the order is checked softly", (world) => {
  const order = world.app.lastResponseBody as Order;
  ensure.soft(order.status, { label: "order.status" }).toBe("queued");
  ensure.soft(order.items, { label: "order.items" }).toHaveLength(1);
});
```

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


## Playbook: building API request bodies with a DTO builder

`features/dto-builder/order-request-builder.feature` posts orders to the Brew
Buddy API using the builder in `src/builders/order-request.builder.ts` (steps:
`src/steps/order-request-builder.ts`). This package also reads its own
`features/` directory next to the shared catalogue, see `vitest.config.ts` and
`autometa.config.ts`.

### What this demonstrates

| Scenario | Behaviour |
| --- | --- |
| buildSync builds a request body in a synchronous helper | `buildSync()` returns the DTO directly, so a plain synchronous helper can build the body |
| Custom and generated builder methods chain in any order | Custom methods from `extend({ methods })` stay available after generated setters (`loyaltyEmail`) and helpers (`append`), with no casts |
| defaultSync builds the default request body | `factory.defaultSync()` is the synchronous counterpart of `default()` |
| buildSync surfaces validation errors and skipValidation bypasses them | A synchronous validator throws straight out of `buildSync()`; `{ skipValidation: true }` builds a deliberately invalid body to test the API's own validation (422) |
| build() still awaits an asynchronous validator | `await build()` runs an async validator that checks the live menu |
| build() rejects when the asynchronous validator fails | The async validator's error becomes the rejection of `build()` |
| buildSync refuses to run an asynchronous validator | `buildSync()` throws a `TypeError` that points to `build()` instead of returning a promise |

`src/type-tests/order-request-builder.test-d.ts` holds the type-level
guarantees and is checked by `pnpm type-check`: each step of a
custom → generated → custom chain keeps the full builder type, `buildSync()`
returns `OrderInput` while `build()` returns `MaybePromise<OrderInput>`, and
wrong-typed values (to generated setters, `set`, or custom methods) or
undefined methods are compile errors.

Minimal adoption code:

```ts
import { DtoBuilder } from "@autometa/core/dto";

export const orderRequest = DtoBuilder.forInterface<OrderInput>({
  defaults: { items: () => [{ name: "Espresso" }] },
  validator: (order) => {
    if (order.items.length === 0) throw new Error("An order request needs at least one item");
  },
}).extend({
  methods: {
    drink(name: string) {
      return this.items([{ name }]); // `this` is the typed builder
    },
    paidBy(method: PaymentMethod) {
      return this.payment({ method });
    },
  },
});

// Synchronous: no await needed
const body = orderRequest.create().drink("Flat White").loyaltyEmail(email).paidBy("tap").buildSync();

// Asynchronous validators still go through build()
const checked = await orderRequest.extend({ validator: checkMenu }).create().drink("Flat White").build();
```

## Playbook: data tables and the table matchers

`features/tables/data-tables.feature` reads the table a step receives through
`world.runtime.requireDataTable()` and compares rows with the table matchers.
No scenario calls the API. The step code is in `src/steps/data-tables.ts`.

| Scenario | Behaviour |
| --- | --- |
| raw, rows, hashes and transpose behave as in cucumber-js | `raw()` keeps the header, `rows()` drops it, `hashes()` is one object per body row, `rowsHash()` needs two columns |
| row, column, cell and subTable use grid positions | The header is row 0: `cell(1, 2)` is `raw()[1][2]`; `column(1)` keeps the header cell, `column("size")` does not |
| A two-column table reads with rowsHash | Cells stay strings: `"02"` is not `2` |
| A vertical table reads with transpose true | `requireDataTable({ transpose: true }).hashes()` turns the keys in the first column into headers |
| hashesBy keys each row by the first column | A blank corner cell leaves the key column out of each record; `hashesBy("drink")` keeps it; a repeated key names both rows |
| Reading outside the table fails with the table's size | `cell(5, 0)` and `column("sizes")` throw errors that say what the table holds |
| asInstances builds one class instance per row | Headers are camel-cased or mapped with `headerMap`; values are strings |
| toMatchTable, toMatchTableInAnyOrder, toContainTableRows | Only the table's columns are compared; a table cell is text, rows built in code may hold `is.*` matcher values |
| A mismatch prints the rows as a - and + table | The failure shows the rows, the wrong cells by path and the closest row |

```ts
Then("the open orders are", (world) => {
  ensure(openOrders).toMatchTable(world.runtime.requireDataTable());
});

When("I place an order for {string}", (drink, world) => {
  const [options] = world.runtime.requireDataTable({ transpose: true }).hashes(); // | size | M |
  // options is { size: "M", shots: "2" }
});
```
