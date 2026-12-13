---
sidebar_position: 14
---

# Mapped HTTP steps (`@autometa/http/steps`)

When your Gherkin features stay in business language — keeping URLs, HTTP verbs, and status codes out of `.feature` files — `@autometa/http/steps` lets you map business phrases to HTTP operations, templates, response slots, and assertions without writing repetitive step-handler boilerplate.

:::info What is in this guide
`@autometa/http/steps` ships both **Tier 2** mapped business steps (`defineHttpSteps`, `httpOutcomeSteps`, `statusCodeParam` — recommended for keeping features in domain language) and **Tier 1** Karate-style technical HTTP steps (`httpSteps`), both backed by `@autometa/http`'s recursive client, exchange ledger, secret redaction, and `@autometa/assertions`'s `is.*` matchers.
:::

## 1. Define a mapping pack (`defineHttpSteps`)

Create a `.ts` mapping file next to your group or module and attach it with `use: [...]`:

```ts title="src/packs/cafe-http-steps.ts"
import { defineHttpSteps } from "@autometa/http/steps";

export const cafeOrderSteps = defineHttpSteps("cafe-orders", {
  // Response slots owned privately by this pack (each phrase must be unique on a node chain: AM2529)
  responses: {
    order: "Submit Cafe Order",
    lookup: "Fetch Cafe Order",
  },

  // Human table field names mapped to nested payload paths; unlisted names use camelCase
  fields: {
    drink: "drink",
  },

  actions: {
    "a barista submits an order for {string}": {
      args: ["drink"],
      request: "POST /orders",
      body: { drink: "#(drink)", quantity: 1, size: "12oz", shots: 1 },
      table: { types: { quantity: "int", shots: "int" } },
      succeeds: 201,
      fails: 409,
      storeAs: "order",
    },
    "the barista retrieves the submitted order": {
      request: "GET /orders/{id}",
      path: { id: "#(order.data.id)" },
      storeAs: "lookup",
    },
  },

  checks: {
    "the cafe accepts the order": {
      response: "order",
      status: 201,
      header: { "content-type": "#regex ^application/json" },
      contains: {
        id: "#uuid",
        drink: "#toBeOnTheMenu",
        status: "queued",
      },
    },
    "the submitted order details include:": {
      response: "order",
      contains: "#(table)",
    },
    "the cafe refuses the order because {string}": {
      args: ["reason"],
      response: "order",
      status: 409,
      contains: {
        error: "OUT_OF_STOCK",
        reason: "#(reason)",
      },
    },
  },
});
```

Attach the pack to any node whose world provides `http` (plus any custom `parameterTypes` and `assertions.matchers` referenced by the pack):

```ts title="src/groups/api/mapped/node.ts"
import { httpOutcomeSteps } from "@autometa/http/steps";
import { api } from "../node";
import { cafeOrderSteps } from "../../../packs/cafe-http-steps";

export const mapped = api.module("mapped", {
  use: [cafeOrderSteps, httpOutcomeSteps],
});
```

```gherkin title="src/groups/api/mapped/mapped.feature"
Feature: Mapped business steps for cafe orders

  Scenario: Submitting and retrieving an order with mapped steps and outcome checks
    When a barista submits an order for "latte"
      | quantity | 2 |
      | shots    | 3 |
    Then the cafe accepts the order
    And my "Submit Cafe Order" request succeeded
    And the submitted order details include:
      | status | queued |
      | drink  | latte  |
    When the barista retrieves the submitted order
    And my "Fetch Cafe Order" request succeeded with "OK"

  Scenario: Refusing an out-of-stock order keeps business language in the feature
    When a barista submits an order for "decaf"
    Then the cafe refuses the order because "Inventory depleted for decaf"
    And my "Submit Cafe Order" request failed
    And my "Submit Cafe Order" request failed with "Conflict"
```

Every scenario in [`examples/suite-tree-cafe`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe/src/groups/api/mapped) runs this flow across standalone, Vitest, Jest, and Playwright.

## 2. Placeholders (`#(...)`)

Templates in `path`, `query`, `headers`, `body`, `matches`, `contains`, and `header` use `#(...)` placeholders. A string that is solely `#(...)` preserves its runtime type (number, boolean, object, array); embedded placeholders inside longer text interpolate to strings.

| Placeholder | Resolves to |
| --- | --- |
| `#(drink)` | Step expression argument named in `args` (or inferred from `{paramName}`) |
| `#(table)` | Parsed Gherkin data table (key/value object or header rows array); field names map through `fields` then camelCase |
| `#(docString)` | Step docString (parsed JSON when tagged `json` / `application/json` / `+json`, otherwise text) |
| `#(order.data.id)` | Nested property from a stored response slot (`data`, `status`, case-insensitive `headers`) |
| `#(env.KEY)` | Variable from the attached node's env schema (validated at attachment time: `AM4502`) |
| `#(uuid)`, `#(now)` | Built-in random RFC 9562 UUID and ISO timestamp generators |

- **Escaping `#(`:** Write `"\\#(literal)"` to send `#(literal)` literally.
- **No silent `undefined`:** Reading a missing field from a prior response fails loudly with [`AM4503`](../reference/error-codes.md#am4503), naming the slot phrase, status code, and step that sent the request.

## 3. Data tables and `fields`

Key/value tables (two columns wide, unless `table: { shape: "rows" }` sets row objects) convert human labels through `fields` first, then `camelCase` (`"discount percentage"` becomes `"discountPercentage"`). Untyped cells stay strings per Autometa's no-guessing rule; declare strict column conversions in `table.types`:

```ts
table: {
  fills: "items[0]",
  types: { shots: "int", price: "float", express: "boolean", meta: "json", drink: "drink" },
}
```

Bad cell conversions fail with [`AM4505`](../reference/error-codes.md#am4505).

## 4. Fuzzy markers (`is.*` values)

In `matches`, `contains`, `header`, docStrings, and check tables, `#` tokens translate directly into `@autometa/assertions` [`is.*`](../reference/assertions.md#matcher-values-is) matchers:

| Marker | Translates to | Meaning |
| --- | --- | --- |
| `#string`, `#number`, `#boolean`, `#array` | `is.any(...)` | Type check |
| `#object` | Plain-object matcher | Non-null, non-array object |
| `#notnull` | `is.anything()` | Any non-nullish value |
| `#null` | `null` | Exact `null` |
| `#uuid`, `#email`, `#url`, `#json` | `is.toBeUUID()`, `is.toBeEmail()`, `is.toBeURL()`, `is.toBeJSON()` | String format checks |
| `#ignore` | `is.ignored()` | Any value, or absent key |
| `#present`, `#notpresent` | `is.present()`, `is.absent()` | Key presence (even `null`) or absence |
| `#regex <pattern>` | `is.stringMatching(new RegExp(pattern))` | Regex match |
| `#[]`, `#[n]`, `#[] #string`, `#[2] #number` | `is.arrayOf(...)` | Array item and length checks |
| `##string`, `##uuid`, `##<inner>` | `is.optional(is.nullable(...))` | Absent, `null`, or matching inner marker |
| `#schema Name` | `is.schema(schemas.Name)` | Synchronous Standard Schema v1 registered under `schemas` |
| `#toBeOnTheMenu` | `world.is.toBeOnTheMenu()` | Any synchronous custom `defineMatcher` registered on the node |
| `\\#hashtag` | `"#hashtag"` | Literal string starting with `#` |

- **No `#?` JavaScript predicates:** Writing `"#? ..."` fails immediately with [`AM4504`](../reference/error-codes.md#am4504). Put custom logic in a typed `defineMatcher` on the node (`"#matcherName"`) or a `check` escape function.

### `matches` vs `contains`

- **`matches`** checks exact structure (keys must match; array order and length matter).
- **`contains`** compiles recursively to nested `is.objectContaining(...)` and `is.arrayContaining(...)` (and `is.any(Array)` for empty `[]`), so extra keys and extra array elements are allowed at any depth.

## 5. Generic outcomes (`httpOutcomeSteps`) and migration aid

Attach `httpOutcomeSteps` once (usually on `root` or a group) to gain six status-free and status-explicit `Then` steps backed by every response phrase in the scenario's node chain (from both `defineHttpSteps` and hand-written `response(...)` slots):

- `Then my "<phrase>" request succeeded` (checks `succeeds`, defaulting to `'2xx'` or documented 2xx OpenAPI responses)
- `Then my "<phrase>" request failed` (checks `fails`, defaulting to `'4xx'`)
- `Then my "<phrase>" request succeeded with "<statusName>"` / `<statusInt>`
- `Then my "<phrase>" request failed with "<statusName>"` / `<statusInt>`

For teams migrating custom `{statusCode}` steps from `@autometa/phrases`, `@autometa/http/steps` also exports `statusCodeParam` (`defineParameterType`) and `parseStatusInput`.

## 6. Code escapes and pack-state interop

When a mapping needs custom logic, replace `path`, `query`, `headers`, `body`, or write `call` / `check` with a typed function:

```ts
actions: {
  "I run a custom call": {
    call: ({ app, table }) => app.orders.create(table),
    storeAs: "order",
  },
},
checks: {
  "every price is under {float}": {
    args: ["max"],
    response: "order",
    check: (res, { ensure, args }) => {
      ensure((res.data as { total: number }).total < args.max).toBe(true);
    },
  },
},
```

Pass the anchor node as the first argument (`defineHttpSteps(ordersNode, "orders", { ... })`) when escapes need your node's typed `app`, `env`, or custom parameter types. Hand-written steps can also read mapped slots read-only through `cafeOrderSteps.state.order.get()` and `.has()`.

## 7. Multi-service OpenAPI routing and `.with({ http })`

Actions using `operation: "<operationId>"` inspect every `httpClient(...)` fixture (and `override(...)` of one) visible on the scenario's node — without touching unrelated `app` fixtures — and route to whichever attached OpenAPI `spec` defines that operation id:

- **1 matching client:** routes the request through that client and derives default `succeeds` from the operation's documented 2xx responses.
- **0 matches:** throws [`AM4320`](../reference/error-codes.md#am4320) with nearest `operationId` suggestions.
- **2+ matches:** throws [`AM4321`](../reference/error-codes.md#am4321) naming the conflicting clients.

Derived `app` fixtures opt in explicitly via `clients: ["http", "loyaltyApi"]` on `defineHttpSteps(...)` or `pack.with({ clients: ["http", "loyaltyApi"] })`. For a single client, re-target with `pack.with({ http: "loyaltyApi" })`; if that client has no attached `spec`, `defineHttpSteps` falls back to the operation's validated metadata from its own `spec`/`specs`.

To re-target an overridden `http` fixture in a subgroup or module, re-attach the same pack with `use: [orderSteps]` (D-88 lexical binding).

Every mapped step is located at the `defineHttpSteps(...)` call in your mapping file, not in `@autometa/http`. Anything that names a step's definition shows that place. For example, if a hand-written `When("the barista retrieves the submitted order", ...)` is added to the cafe's `mapped` module, `autometa steps` reports the clash with both locations:

```text
Ambiguous steps (1)
  src/groups/api/mapped/mapped.feature
    line 13  When the barista retrieves the submitted order
      AM2102: matches 2 definitions on one node; a run takes the first
      - When "the barista retrieves the submitted order"  [api/mapped, pack cafe-orders]  src/packs/cafe-http-steps.ts:68
      - When "the barista retrieves the submitted order"  [api/mapped]  src/groups/api/mapped/mapped.steps.ts:11
```

The line is that of the call, `export const cafeOrderSteps = defineHttpSteps("cafe-orders", {` at line 68 of the cafe's pack, and not of the entry inside it (a line per entry is not reported yet).

## 8. Redacted failure output

When any mapped check fails, the error prints the mapping location, response phrase, expected/received diff, originating action step, method/URL, redacted request headers and body excerpt, response timing, and status — with all `.secret()` env values masked (`‹ENV_KEY›`). Failing checks inside `assertions: { mode: "soft" }` nodes accumulate into the step's soft failure summary. A failed mapped check is an `EnsureError` from `@autometa/assertions`, the same class as any other failed assertion, so `instanceof EnsureError` and the reporters treat it like one.

For example, with the cafe's `"the cafe accepts the order"` check changed to `status: 200`, the response is a `201` and the step fails like this (from a standalone run of `examples/suite-tree-cafe`):

```text
✗ Scenario: Submitting and retrieving an order with mapped steps and outcome checks (89 ms)
  EnsureError: mapped in src/packs/cafe-http-steps.ts:68 → response 'Submit Cafe Order' must have status 200 (OK)
  ✓ When a barista submits an order for "latte" (src/groups/api/mapped/mapped.feature:4:5)
  ✗ Then the cafe accepts the order (src/groups/api/mapped/mapped.feature:7:5)
    expected status 200 (OK), received 201 (Created)

    'Submit Cafe Order', made by: a barista submits an order for "latte"
      → POST http://127.0.0.1:55522/orders (mapped in src/packs/cafe-http-steps.ts:68)
        api-key: ‹CAFE_API_KEY›
        {"drink":"latte","quantity":2,"size":"12oz","shots":3}
      ← 201 Created   35 ms
        {"id":"f1933b9a-7b0e-4068-88dc-fffb5dfe210f","drink":"latte","quantity":2,"size":"12oz","shots":3,"status":"queued","total":8,"path":"/orders","key":"‹CAFE_API_KEY›"}
```

`mapped in` names your mapping file (relative to the project root, with `/` on every platform) and the line of its `defineHttpSteps(...)` call. The key is masked, as the `.secret()` env value it is.

## 9. Tier 1: Technical HTTP steps (`httpSteps`)

When you are writing protocol, contract, or smoke features where URLs, HTTP verbs, and status codes belong directly in `.feature` files, attach the prebuilt `httpSteps` pack instead of writing boilerplate step definitions:

```ts title="src/groups/api/technical/node.ts"
import { httpSteps } from "@autometa/http/steps";
import { api } from "../node";

export const technical = api.module("technical", {
  use: [httpSteps],
});
```

```gherkin title="src/groups/api/technical/technical.feature"
Feature: Technical Karate-style HTTP steps for cafe orders

  Scenario: Placing and fetching a cafe order with technical HTTP steps
    Given the header "x-trace" is "cafe-tier1"
    And the request body is:
      """json
      {
        "drink": "latte",
        "quantity": 2,
        "size": "12oz",
        "shots": 2
      }
      """
    When I POST /orders
    Then the status is 201
    And the response header "content-type" is "#regex ^application/json"
    And the response matches:
      """json
      {
        "id": "#uuid",
        "drink": "#toBeOnTheMenu",
        "quantity": 2,
        "size": "12oz",
        "shots": 2,
        "status": "queued",
        "total": 8,
        "path": "/orders",
        "key": "#ignore"
      }
      """
    And I save the response as "placed"
    When I GET /orders/#(placed.data.id)
    Then the status is "OK"
    And the response contains:
      """json
      {
        "id": "#(placed.data.id)",
        "drink": "latte",
        "status": "queued"
      }
      """

  Scenario: Posting a request body loaded from a payload file
    Given the request body is the file "src/groups/api/technical/payloads/latte-order.json"
    When I POST /orders
    Then the status is "2xx"
    And the response contains:
      | drink  | latte  |
      | status | queued |
```

See the full runnable playbook in [`examples/suite-tree-cafe`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe/src/groups/api/technical).

### Step reference

| Step | Behaviour |
| --- | --- |
| `Given the base url is {string}` | Overrides the client base URL for subsequent verb calls in the scenario. Accepts `#(...)` placeholders such as `#(env.ORDERS_URL)`. |
| `Given the header {string} is {string}` | Adds one header to the pending request draft (resolved through `#(...)`). |
| `Given the headers are:` | Adds two-column key/value headers to the pending request draft. |
| `Given the query parameter {string} is {string}` | Adds one query parameter to the pending request draft. |
| `Given the query parameters are:` | Adds two-column key/value query parameters to the pending request draft. |
| `Given the request body is:` | Sets the draft body from a docString (parsed as JSON when tagged `json` / `application/json` / `+json` or untagged `{...}`/`[...]`, otherwise text) with `#(...)` resolved. |
| `Given the request body is the file {string}` | Loads a payload file relative to `payloadDir` (or the project root when omitted); `.json` files parse and resolve `#(...)`, and other extensions interpolate `#(...)` as text. Fails with `AM4505` if missing or invalid JSON. |
| `When I GET\|POST\|PUT\|PATCH\|DELETE\|HEAD\|OPTIONS {word}` | Resolves `#(...)` in the route or full URL, applies draft base URL, headers, query parameters, and body, runs through `http`, records the exchange, and writes the pack-private `"the response"` slot. |
| `And I save the response as {string}` | Snapshots the current response into a named alias (read later as `#(placed.data.id)`, `#(placed.status)`, `#(placed.headers.<name>)`). Rejects empty or reserved names (`uuid`, `now`, `table`, `docString`, `env`, `response`) with `AM4502`. |
| `Then the status is {int}` / `Then the status is {string}` | Checks status code, class (`"2xx"`), range, or RFC reason phrase (`"OK"`, `"Created"`). |
| `Then the response matches:` | Exact structure match (`ensure(res.data).toEqual(...)`) using a docString or two-column data table, with fuzzy `#...` markers, `#schema`, and node matchers. |
| `Then the response contains:` | Deep containment check (`is.objectContaining` / `is.arrayContaining`, or substring match for plain text) from a docString or two-column data table. |
| `Then the response header {string} is {string}` | Case-insensitive response header check supporting literals, `#regex ...`, `#present`, `#notpresent`, and `#(...)`. |

### Draft lifecycle and scoped `"the response"` slot

- **Draft resets per request:** `baseUrl` persists across verb calls within a scenario, while pending `headers`, `query` parameters, and request `body` always reset after each verb step completes (even if the transport throws).
- **Scoped, isolated slot:** Unlike an implicit global "last HTTP response", Tier 1's `"the response"` is stored privately inside `httpSteps`. Hand-written steps or hooks calling `http` directly never overwrite it. Hand-written steps can inspect it read-only via `httpSteps.state.response.get()` / `.has()`, and `httpOutcomeSteps` works alongside it using `"the response"` (`And my "the response" request succeeded`).

### Customizing and re-targeting (`httpSteps.with(...)`)

Configure schemas, table `fields`, payload directory, custom response phrase, or another client fixture with `.with(...)`:

```ts
const loyaltyTechnicalSteps = httpSteps.with({
  http: "loyaltyApi",           // target named fixture instead of `http`
  payloadDir: "payloads/loyalty", // resolved relative to the project root
  schemas: { Card: LoyaltyCardSchema },
  fields: { "card holder": "holder" },
  responsePhrase: "loyalty card response", // defaults to "<http> response" when `http` is set
});
```

Each `.with(...)` creates a fresh pack. By default, `httpSteps` uses `the response`; specifying `http` chooses `<http> response`. Other customizations use `<pack name> response`, where the default pack name appends `:custom` to the previous name. Chaining retains the selected client and fixture space:

```ts
const parentSteps = httpSteps.with({ http: "loyaltyApi" });
const childSteps = parentSteps.with({ fields: { "card id": "id" } });
// Attach parentSteps to a parent node and childSteps to its child.
```

An explicit `responsePhrase` is inherited by chained packs. Distinct packs with the same name or phrase can collide; assign distinct `name` and `responsePhrase` values when attaching them together. Duplicate phrases produce [`AM2529`](../reference/error-codes.md#am2529). Absolute request URLs replace the fixture route; relative targets append to it. Both preserve repeated and trailing path slashes.
