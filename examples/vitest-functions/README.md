# Vitest Functions Example

This package runs the Brew Buddy feature catalogue as a **suite tree** on Vitest: one root (`src/suite.ts`) that declares
the parameter types, the assertion facets, the state a scenario shares between steps and the fixtures, and step files that
add their steps to it. It needs no builder: there is no `CucumberRunner`, no world type to keep in step with a composition
root. See [Write a project as a suite tree](../../documentation/website/docs/getting-started/suite-tree.md) and the
smaller [`suite-tree-cafe`](../suite-tree-cafe) example for the tree itself.

## Running the feature suite

```sh
pnpm --filter @autometa/examples-vitest-functions run features
```

The script starts the Brew Buddy API (`examples/.api`) when nothing answers on `http://127.0.0.1:4000` (set
`AUTOMETA_SKIP_EXAMPLES_API=1` to use one you started yourself, and `BREW_BUDDY_BASE_URL` to aim at another), then runs
`vitest run`. The `autometa()` plugin in `vitest.config.ts` turns each feature file into a test file.

Other ways to run the same project, from this package directory:

```sh
pnpm exec autometa verify              # parse, resolve and bind every feature; runs no scenario
pnpm exec autometa run --standalone    # the built-in runtime (the API must be running)
pnpm run test                          # unit tests of src/utils
pnpm run type-check                    # tsc, including the type-level playbooks in src/type-tests
```

`autometa.config.ts` lists the feature roots (the shared catalogue in `examples/.features` and this package's own
`features/`) and the step files: `src/suite.ts`, then every file in `src/steps`.

## How the builder concepts map to the tree

| Before (builder) | Now (suite tree) |
| --- | --- |
| `CucumberRunner.builder().withWorld(...).app(CompositionRoot)` | `defineSuite({ ... })` in `src/suite.ts` |
| `world.scenario.*` (menu snapshot, last order, ...) | state slots (`state: scenarioSlots` in `src/world.ts`), read and written as `world.state.order` |
| `world.aliases`, `world.lifecycle` (shared by a feature's scenarios) | `app.shared`, a **feature-scoped fixture** |
| `world.app` (client, memory service, stream manager, tag registry) | fixtures: `app.client`, `app.memory`, `app.streamManager`, `app.tags` |
| `world.baseUrl` from `BREW_BUDDY_BASE_URL` | `env.BREW_BUDDY_BASE_URL` (`defineEnv`) |
| `.assertionPlugins({ response, json })` | `assertions.facets`, built from the same plugins: `world.ensure.response.hasStatus(200)` |
| `.parameterTypes([...])` | `parameterTypes` of the root, each from `defineParameterType` |
| `BeforeScenario`, `AfterScenario`, `AfterStep`, `BeforeFeature` | `Before`, `After`, `AfterStep`, `BeforeFeature` on the root |
| `world.runtime.requireDataTable()` | `world.table` (a `DataTable`), `requireDataTable(world)` for one that must exist |
| `world.runtime.requireTable("horizontal")` | `requireTable(world, "horizontal")` in `src/support/tables.ts` |
| `Pending(...)` | `skip(reason)` on the world (not used here) |

### What has no tree equivalent yet

These parts of the example still work, but not the way the builder wrote them. Each is a decision for the maintainer.

- **A step's `table` and `docString` options** (`tableOf`, `defineTableType`, `docStringOf`, `defineDocStringType`). A tree step
  takes `timeout` and `tags` as options only, and `tableTypes` and `docStringTypes` on a node are accepted but read by no
  host. `src/support/step-data.ts` gives `readTable(world, declaration)` and `readDocString(world, declaration)`, which
  apply the same declarations to the running step with the executor's own functions: typed rows, `value`, the cell
  errors. `features/tables/typed-tables.feature` runs on them, and `src/type-tests/typed-tables.test-d.ts` holds the types.
- **Regular-expression step text.** `Given`, `When` and `Then` of the tree take a Cucumber expression only. The three steps
  in `src/steps/requests.ts` that used one are Cucumber expressions now (`{string}`, `{}`).
- **The scenario in a parameter type.** A builder parameter type's transformer received the world, and `{menuSelection}`
  used it to check the beverage against the scenario's region. A tree transformer is not given the scenario's state, so
  `assertRegionFits` in `src/steps/menu.ts` does that check in the step.
- **Step metadata.** `world.runtime.currentStep` held the feature, outline, example row and step definition, with source
  lines. The tree's world has `scenario.name`, `scenario.tags` and `step.text`; `src/steps/debug.ts` adds the step's keyword
  and line from the executor's context (`tryGetAttachmentContext`). The feature name and the definition's source are not
  available, so `BeforeFeature` no longer records the feature's name.
- **A step's outcome in a hook.** The builder's `AfterStep` was told the step's status. A tree `AfterStep` is not: it runs
  after a failing step too, and the world has no outcome, so `src/suite.ts` records the step's keyword and text and no status.
  The shared `lifecycle-hooks` feature has a `status` column (the builder examples check it), which the step in
  `src/steps/lifecycle.ts` leaves unchecked and says so in the step's log. It checks that each step was seen. When the tree
  exposes a step's status, record it again and check the column.
- **The doc string's content type** (`"""json`) is not on the tree's world either; `docStringMediaType()` in
  `src/support/tables.ts` reads it from the executor's context.
- **A world-bound assertion plugin** (`ensure.not.response...`, a plugin that reads the world). Facets are plain objects
  that are the same for the whole run, so `src/suite.ts` hands each plugin a stand-in world that reads the running
  scenario's client, and the one `.not` step uses `hasStatusNot`.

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
import { HTTPError } from "@autometa/core";

// Partial body match and nested property checks
ensure(response.data).toMatchObject({ status: "queued", items: [{ name: "Flat White" }] });
ensure(response.data).toHaveProperty("items[0].milk", "oat");

// A client call that should fail; the chain continues with the HTTPError
const rejection = await ensure(client.get()).rejects.toThrow(HTTPError);
rejection.toHaveProperty("response.status", 404);

// A synchronous guard
ensure(() => requireResponse(world.app.client)).toThrow("No HTTP response recorded");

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
| ensure.soft takes a function subject | `ensure.soft(() => requireResponse(world.app.client)).toThrow(...)` is a soft check of a throw |
| ensure.all reports every failed assertion in the block at once | Hard assertions in the block are collected; the block throws one `EnsureAggregateError` listing each failure in order |

A step with a failing soft check fails its scenario, so this playbook shows the
passing form and captures the aggregated error from `ensure.all`.
`examples/hook-semantics` (`features/soft-assertions.feature`) runs the failing
forms on purpose and checks the step failure output.

```ts
import { ensure, is } from "@autometa/core";

Then("the order matches the queued shape", (world) => {
  ensure(world.app.client.lastResponseBody).toMatchObject({
    id: is.stringMatching(/^[0-9a-f-]{36}$/),
    ticket: is.stringMatching(/^TCK-\d+$/),
    status: "queued",
    total: is.any(Number),
    items: is.arrayContaining([is.objectContaining({ name: "Flat White" })]),
  });
});

Then("the order is checked softly", (world) => {
  const order = world.app.client.lastResponseBody as Order;
  ensure.soft(order.status, { label: "order.status" }).toBe("queued");
  ensure.soft(order.items, { label: "order.items" }).toHaveLength(1);
});
```

## Architecture Notes

### State and fixtures

The root holds the suite's state slots and fixtures; nothing else is global.

- **State slots** (`src/world.ts`, `scenarioSlots`): what one scenario's steps hand to each other (the last menu item, the
  placed order, the order wait). Every scenario starts with them empty, so nothing leaks between scenarios. A slot that
  may be absent is read with `recall(world.state, "order")`, which gives `undefined`, or with `world.state.has("order")`.
- **`app.shared`** (feature-scoped fixture): the ticket and recipe aliases and the lifecycle record that the scenarios of one
  feature file add to.
- **`app.client`**: the Brew Buddy API client, one per scenario, aimed at `env.BREW_BUDDY_BASE_URL`. It remembers the last
  response for the assertions after a call.
- **`app.memory`**, **`app.streamManager`**, **`app.tags`**: the services around it. The stream manager closes its event
  stream when the scenario ends (a `cleanup.add` in its factory), which replaces the builder's `AfterScenario` hook.

`BrewBuddyStreamManager` handles Server-Sent Events (SSE) connections, buffering events, warnings, and errors, so the steps
stay about the scenario.

### Utilities

- **`src/utils/json.ts`**: Provides robust JSON path resolution and value coercion, used for verifying API response structures.
- **`src/utils/assertions.ts`**: The `response` and `json` assertion plugins that `src/suite.ts` turns into facets, and `requireResponse`.
- **`src/utils/sse.ts`**: A lightweight SSE client implementation that supports waiting for events and handling stream lifecycle.
- **`src/support/tables.ts`** and **`src/support/step-data.ts`**: reading a step's table and doc string (see above).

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
`requireDataTable(world)` (`world.table`) and compares rows with the table matchers.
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
  ensure(openOrders).toMatchTable(requireDataTable(world));
});

When("I place an order for {string}", (drink, world) => {
  const [options] = requireDataTable(world, { transpose: true }).hashes(); // | size | M |
  // options is { size: "M", shots: "2" }
});
```
