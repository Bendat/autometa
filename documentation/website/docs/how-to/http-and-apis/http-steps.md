---
title: "Mapped HTTP steps (@autometa/http/steps)"
sidebar_label: "Technical HTTP steps"
description: "Map business phrases to HTTP operations with step packs, and use the technical HTTP steps when the route belongs in the text."
slug: /how-to/http-and-apis/http-steps
---

# Mapped HTTP steps (`@autometa/http/steps`)

When your Gherkin features stay in business language — keeping URLs, HTTP verbs, and status codes out of `.feature` files — `@autometa/http/steps` lets you map business phrases to HTTP operations, templates, response slots, and assertions without writing repetitive step-handler boilerplate.

:::info What is in this guide
`@autometa/http/steps` ships both **Tier 2** mapped business steps (`defineHttpSteps`, `httpOutcomeSteps`, `statusCodeParam` — recommended for keeping features in domain language) and **Tier 1** Karate-style technical HTTP steps (`httpSteps`), both backed by `@autometa/http`'s recursive client, exchange ledger, secret redaction, and `@autometa/assertions`'s `is.*` matchers.
:::

## 1. Define a mapping pack (`defineHttpSteps`)

Create a `.ts` mapping file next to your group or module and attach it with `use: [...]`:

```ts title="src/packs/cafe-http-steps.ts"
import { defineHttpSteps } from "@autometa/autometa/http/steps";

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
import { httpOutcomeSteps } from "@autometa/autometa/http/steps";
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
    And my "Fetch Cafe Order" request succeeded

  Scenario: Refusing an out-of-stock order keeps business language in the feature
    When a barista submits an order for "decaf"
    Then the cafe refuses the order because "Inventory depleted for decaf"
    And my "Submit Cafe Order" request failed
```

Every scenario in [`examples/suite-tree-cafe`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe/src/groups/api/mapped) runs this flow across standalone, Vitest, Jest, and Playwright. Section 5 has the status forms (`succeeded with "Created"`, `failed with "Conflict"`).

### Action keys

Each action names one request (`request`, `operation`, or `call`) and can shape it and the response it reads. The keys, with the section that explains each in full:

| Key | Takes | Example |
| --- | --- | --- |
| `request` | `"METHOD /route"`, with `{name}` route variables filled by `args` or `path` | `request: "GET /cards/{holder}"` |
| `operation` | an OpenAPI `operationId` from an attached `spec` (section 7) | `operation: "submitOrder"` |
| `call` | a function that makes the call itself (section 6) | `call: ({ app, table }) => app.orders.create(table)` |
| `keyword` | `"Given"`, `"When"`, or `["Given", "When"]`: which keywords the phrase may follow. Default `"When"` | `keyword: ["Given", "When"]` |
| `query` | query parameters, as a template object | `query: { q: "#(term)" }` |
| `headers` | request headers, as a template object, added to the client's | `headers: { "x-trace": "#(trace)" }` |
| `withoutHeaders` | header names the client sends by default, left out of this one request | `withoutHeaders: ["api-key"]` |
| `path`, `body` | route variables and the request body, templates or functions | `body: { drink: "#(drink)", quantity: 1 }` |
| `returns` | a schema per status or status class, for the responses that status selects | `returns: { 201: OrderSchema, "4xx": ProblemSchema }` |
| `succeeds`, `fails` | the statuses the outcome steps accept (section 5) | `succeeds: [201, 202]` |
| `storeAs` | the response phrase the result is stored under | `storeAs: "order"` |

```ts title="src/packs/cafe-http-steps.ts"
actions: {
  "I search the menu for {string}": {
    args: ["term"],
    request: "GET /menu",
    query: { q: "#(term)" },
    headers: { "x-trace": "menu-search" },
    withoutHeaders: ["api-key"],
    storeAs: "menu",
  },
  "a barista has a loyalty card for {string}": {
    args: ["holder"],
    keyword: ["Given", "When"],
    request: "POST /cards",
    body: { holder: "#(holder)" },
    returns: { 201: LoyaltyCardSchema, "4xx": ProblemSchema },
    storeAs: "card",
  },
},
```

`keyword: ["Given", "When"]` makes one phrase usable as both a setup line and an action, which covers most of what a composite step would be asked for (section 10). A `returns` schema is any Standard Schema v1 validator (zod, valibot, arktype) or an object with a `parse` or `validate` function. The response is validated with the schema registered for its status or its status class.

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
- **No silent `undefined`:** Reading a missing field from a prior response fails loudly with [`AM4503`](../../reference/technical/error-codes.md#am4503), naming the slot phrase, status code, and step that sent the request.

## 3. Data tables and `fields`

Key/value tables (two columns wide, unless `table: { shape: "rows" }` sets row objects) convert human labels through `fields` first, then `camelCase` (`"discount percentage"` becomes `"discountPercentage"`). Untyped cells stay strings per Autometa's no-guessing rule; declare strict column conversions in `table.types`:

```ts
table: {
  fills: "items[0]",
  types: { shots: "int", price: "float", express: "boolean", meta: "json", drink: "drink" },
}
```

Bad cell conversions fail with [`AM4505`](../../reference/technical/error-codes.md#am4505).

## 4. Fuzzy markers (`is.*` values)

In `matches`, `contains`, `header`, docStrings, and check tables, `#` tokens translate directly into `@autometa/assertions` [`is.*`](../../reference/api/assertions.md#matcher-values-is) matchers:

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

- **No `#?` JavaScript predicates:** Writing `"#? ..."` fails immediately with [`AM4504`](../../reference/technical/error-codes.md#am4504). Put custom logic in a typed `defineMatcher` on the node (`"#matcherName"`) or a `check` escape function.

### `matches` vs `contains`

- **`matches`** checks exact structure (keys must match; array order and length matter).
- **`contains`** compiles recursively to nested `is.objectContaining(...)` and `is.arrayContaining(...)` (and `is.any(Array)` for empty `[]`), so extra keys and extra array elements are allowed at any depth.

## 5. Generic outcomes (`httpOutcomeSteps`) and migration aid

Attach `httpOutcomeSteps` once (usually on `root` or a group). It gives six `Then` steps, backed by every response phrase in the scenario's node chain (from both `defineHttpSteps` and hand-written `response(...)` slots):

| Step | Checks |
| --- | --- |
| `Then my "<phrase>" request succeeded` | the action's `succeeds`, defaulting to `2xx` (or the documented 2xx OpenAPI responses) |
| `Then my "<phrase>" request failed` | the action's `fails`, defaulting to `4xx` |
| `Then my "<phrase>" request succeeded with "<status>"` or `with <code>` | exactly that status: a name (`"Created"`), a class (`"2xx"`), or an integer (`201`) |
| `Then my "<phrase>" request failed with "<status>"` or `with <code>` | the same, for a failure |

Use the status-free forms by default. The status forms are for when the status is the claim the scenario makes: `failed with "Not Found"` and `failed with "Forbidden"` are different claims, and so are `succeeded with 201` and `succeeded with 202`.

```gherkin title="src/groups/api/mapped/mapped.feature"
Scenario: Submitting an order
  When a barista submits an order for "latte"
  Then my "Submit Cafe Order" request succeeded
  And my "Submit Cafe Order" request succeeded with "Created"

Scenario: Refusing an out-of-stock order
  When a barista submits an order for "decaf"
  Then my "Submit Cafe Order" request failed
  And my "Submit Cafe Order" request failed with "Conflict"
```

### Where the line is between the verbs

The line is the status, not the name. **Below 400 is a success**, and a 3xx counts as one, as a client sees it: a redirect is `succeeded`. **400 and above is a failure**: `failed` is the verb for a request you expect the service to refuse.

The verb and the status must agree. A step that says the other thing is a feature error, not a failed check: it fails with [`AM4506`](../../reference/technical/error-codes.md#am4506) when the step runs, whatever the service answered, and the message says which verb fits:

```gherkin
Then my "Submit Cafe Order" request succeeded with "Conflict"
```

```text
AM4506: my "Submit Cafe Order" request succeeded with "Conflict": 409 (Conflict) is not a success status. Write: my "Submit Cafe Order" request failed with "Conflict"
```

The same holds for a status class: `succeeded with "4xx"` is refused (`the 4xx class is not a success status`), and `failed with "2xx"` is refused for the same reason. A class that agrees with its verb is accepted: `succeeded with "2xx"` and `failed with "4xx"`.

### Migrating from `@autometa/phrases`

`@autometa/phrases` is not part of 1.0 (see [Packages that are gone in 1.0](../../migrating/from-autometa-v0.md#packages-that-are-gone-in-10)). Suites that wrote their own `{statusCode}` steps can keep them. `@autometa/http/steps` exports `statusCodeParam`, a `defineParameterType`, and `parseStatusInput`, which reads a status the same way the outcome steps do. Register the type on the node that declares your step:

```ts title="src/groups/api/mapped/node.ts"
import { statusCodeParam } from "@autometa/autometa/http/steps";
import { defineSuite } from "@autometa/autometa";

export const mapped = defineSuite({
  parameterTypes: [statusCodeParam],
  // ...
});
```

```ts
import { parseStatusInput } from "@autometa/autometa/http/steps";

const accepted = parseStatusInput("Accepted"); // { kind: "exact", code: 202, label: "202 (Accepted)" }
```

When a team's own `my {response} request succeeded with {statusCode}` step is attached next to `httpOutcomeSteps`, the two texts are ambiguous. Rename one of them, or remove the old one once the features use the built-in forms.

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
- **0 matches:** throws [`AM4320`](../../reference/technical/error-codes.md#am4320) with nearest `operationId` suggestions.
- **2+ matches:** throws [`AM4321`](../../reference/technical/error-codes.md#am4321) naming the conflicting clients.

Derived `app` fixtures opt in explicitly via `clients: ["http", "loyaltyApi"]` on `defineHttpSteps(...)` or `pack.with({ clients: ["http", "loyaltyApi"] })`. For a single client, re-target with `pack.with({ http: "loyaltyApi" })`; if that client has no attached `spec`, `defineHttpSteps` falls back to the operation's validated metadata from its own `spec`/`specs`.

An `operation:` action has no `request:`: the method and route come from the spec, and the body, headers, and `storeAs` are the same as any action. The cafe example maps two operations from two specs in one pack (`examples/suite-tree-cafe/src/packs/cafe-http-steps.ts`):

```ts
const cafeSpecSteps = defineHttpSteps("cafe-multi-service", {
  specs: [cafeSpec, loyaltySpec],
  responses: { specOrder: "Spec Cafe Order", specCard: "Spec Loyalty Card" },
  actions: {
    "a guest places a {string} order and earns loyalty points": {
      args: ["drink"],
      operation: "submitOrder", // routed to the client whose spec defines it
      body: { drink: "#(drink)", quantity: 1 },
      storeAs: "specOrder",
    },
    "the guest views loyalty status for {string}": {
      args: ["holder"],
      operation: "getLoyaltyCard", // routed to app.loyaltyApi, whose spec defines it
      storeAs: "specCard",
    },
  },
});
```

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
import { httpSteps } from "@autometa/autometa/http/steps";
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
- **Only the response is public:** The pending draft and the saved responses are the pack's own. `httpSteps.state` exposes `response` and nothing else, so a hand-written step that needs a saved response reads it by its phrase, through `And I save the response as` and the templates, not through the pack's state.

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

An explicit `responsePhrase` is inherited by chained packs. Distinct packs with the same name or phrase can collide; assign distinct `name` and `responsePhrase` values when attaching them together. Duplicate phrases produce [`AM2529`](../../reference/technical/error-codes.md#am2529). Absolute request URLs replace the fixture route; relative targets append to it. Both preserve repeated and trailing path slashes.

## 10. Coming from Karate

Karate's reuse keywords have no direct counterpart in the HTTP steps, on purpose. Each one maps to a mechanism Autometa already has, with a declared scope and failure output that name the step.

| Karate | Autometa | Example |
| --- | --- | --- |
| `* def ticket = response.ticket` | Tier 2: the response slot holds it, read in a later step as `#(order.data.ticket)`. Tier 1: `And I save the response as "placed"` | `path: { id: "#(order.data.id)" }` |
| `* call read('login.feature')` in a `Background` | A fixture for the value (a token), or middleware for the header | `token: fixture(({ app }) => app.auth.token(), { scope: "feature" })` |
| `callonce` (once per feature file) | A feature-scoped fixture | `seed: fixture(({ app }) => app.menu.seed(), { scope: "feature" })` |
| `karate.callSingle()` (once per run) | On the standalone runtime, a run-scoped fixture. On Vitest and Jest a worker is one test file, so a worker-scoped fixture runs once per file: for setup that must run once per run, use the host's global setup ([services for a run](../running/services-for-a-run.md)) | `seed: fixture(({ app }) => app.menu.seed(), { scope: "run" })` (standalone) |
| `call read('create-user.feature') users` (a loop over an array) | A Scenario Outline, one row per item | `Examples:` table in the feature |
| Calling a feature as a reusable flow | A phrase usable as a setup line, a `call` to a controller method, or a hand-written step | see below |

Fixtures are declared in `fixtures` on the node that owns them, and `fixture(factory, { scope })` comes from `@autometa/suite-tree`. The [suite tree](../../guide/suite-tree.md#fixtures) page has the scopes and their teardown order.

A reusable flow has three replacements. None of them is a step that runs other steps:

```ts
// 1. A setup phrase that is also a request: one phrase, usable after Given or When.
"a barista has a loyalty card for {string}": {
  args: ["holder"],
  keyword: ["Given", "When"],
  request: "POST /cards",
  body: { holder: "#(holder)" },
  storeAs: "card",
},

// 2. One phrase that needs several calls: the last response is stored.
"I place and pay for a {string}": {
  args: ["drink"],
  // A `call` is code: it reads the captured value from `args`. `#(…)` is filled in only in declarative fields.
  call: ({ app, args }) => app.orders.placeAndPay({ drink: String(args.drink) }),
  storeAs: "order",
},

// 3. Anything else: a hand-written step, which reads mapped slots through the pack's handle.
```

Each `call` appears in the ledger under its step, so a report shows which requests ran. A mapped phrase is one exchange, stored in one slot: there is no key that runs several actions under one phrase. Karate's dynamic outlines, whose Examples come from a JSON or CSV file, are not part of the HTTP steps: write the rows in the feature's `Examples:` table.

## 11. Reference: the keys each declaration takes

A key that a declaration or an options object does not take is refused when the mapping loads, as [`AM4501`](../../reference/technical/error-codes.md#am4501). The message names the nearest key it could mean, and the keys the object takes, in the same words wherever the key is written:

```text
AM4501: src/packs/cafe-http-steps.ts:3: 'a barista submits an order for {string}': unknown key "suceeds" in an action. Did you mean "succeeds"? An action takes: args, keyword, request, operation, path, query, headers, withoutHeaders, body, table, returns, succeeds, fails and storeAs.
```

A key with no near match is named without a suggestion, and a key that belongs to a different kind of action gets a sentence that says so, as `path` does beside `call`. The lists below are complete.

### The config: `defineHttpSteps(name, config)`

| Key | Takes | Meaning |
| --- | --- | --- |
| `responses` | a record of slot keys to business phrases | Required, at least one. The slots the pack's actions and checks store into (section 1) |
| `actions` | a record of phrase to action | The phrases that make requests (section 1) |
| `checks` | a record of phrase to check | The phrases that check a stored response (section 1) |
| `fields` | a record of human field names to payload paths | Table field names (section 3) |
| `schemas` | a record of names to Standard Schema validators | Used by `#schema Name` markers (section 4) |
| `spec`, `specs` | one OpenAPI spec, or an array of them | The operations an `operation:` action can name (section 7) |
| `clients` | an array of client fixture names | The fixtures the pack may route through when a step names no `http` (section 7) |
| `parameterTypes` | an array of `defineParameterType` results | Parameter types the phrases use |

### An action

Every action takes `args`, `keyword`, `table`, `succeeds`, `fails` and `storeAs`, and one target:

| Key | Takes | Target | Meaning |
| --- | --- | --- | --- |
| `request` | `"METHOD /route"` | a request | The request made (section 1) |
| `operation` | an OpenAPI `operationId` | a request | The request made, from an attached spec (section 7) |
| `path` | a record or a function | a request | Route variables, when `args` does not supply them |
| `query`, `headers`, `withoutHeaders`, `body` | templates or functions | a request | The query, headers, header names left out, and body of the request |
| `returns` | a record of statuses or status classes to schemas | a request | The response schema each status selects |
| `call` | a function that makes the call | a call | The call itself (section 6). A `call` makes no request, so the request keys above are refused beside it |
| `args` | an array of names | both | The names of the phrase's parameters, in order. By default they are the `{...}` placeholders of the phrase, in order |
| `keyword` | `"Given"`, `"When"`, or both | both | Which keywords the phrase may follow. Default `"When"` |
| `table` | a table configuration (below) | both | How the step's table is read |
| `succeeds`, `fails` | a status or a list of them | both | The statuses the outcome steps accept (section 5). Defaults: the success statuses of the operation, or `2xx`; and `4xx` |
| `storeAs` | a declared response slot key | both | Where the result is stored. Required |

### A check

| Key | Takes | Meaning |
| --- | --- | --- |
| `response` | a declared response slot key | Required. The response the check reads |
| `status` | a status, a list, or a range | The status it must have |
| `matches`, `contains` | a template | The body it must match, or contain |
| `header` | a record of header names to templates | The headers it must have |
| `table` | a table configuration | How the step's table is read |
| `check` | a function | A custom check, which fails the step when it throws |
| `args` | an array of names | The phrase's arguments, as for an action |

A check takes at least one of `status`, `matches`, `contains`, `header` or `check`.

### A table

| Key | Takes | Meaning |
| --- | --- | --- |
| `fills` | a payload path | Where the table's rows are merged into the body |
| `shape` | `"keyValue"` or `"rows"` | How the rows are read. Two columns are `keyValue` by default, and more are `rows` |
| `types` | a record of column names to `"string"`, `"int"`, `"float"`, `"boolean"`, `"json"`, or the name of a `parameterTypes` entry | The type each column is converted to (`AM4505` when a cell does not convert) |

### `pack.with(...)` on a pack from `defineHttpSteps`

| Key | Takes | Meaning |
| --- | --- | --- |
| `http` | a client fixture name | Routes the pack through that client (section 7) |
| `space` | `"app"` or `"top"` | Where that client is looked up, when it is not on the node |
| `clients` | an array of client fixture names | The clients the pack may route through, by name |
| `specs` | an array of OpenAPI specs | The specs its `operation:` actions resolve against |
| `name` | a string | The name the pack shows in `autometa steps` and in messages |

A key the copy does not take is refused where the copy is made, as [`AM4501`](../../reference/technical/error-codes.md#am4501). The message names the line that calls `.with(...)`, not the line that defined the pack, so a pack defined in `src/packs/cafe-http-steps.ts` and re-targeted in `src/features/steps/cafe.ts` gives:

```text
AM4501: src/features/steps/cafe.ts:12: cafe.with(...): unknown key "htpp" in the options. Did you mean "http"? The options take: http, space, clients, specs and name.
```

The copy's steps still point at the file that defined the mapping, where `autometa steps` and a failure's location read them.

### `httpSteps.with(...)` (tier 1)

| Key | Takes | Meaning |
| --- | --- | --- |
| `http` | a client fixture name | Routes the steps through that client (section 9) |
| `space` | `"app"` or `"top"` | Where that client is looked up |
| `name` | a string | The name the pack shows in messages |
| `payloadDir` | a folder, relative to the project root | Where `Given the request body is the file {string}` looks |
| `schemas` | a record of names to Standard Schema validators | Used by `#schema Name` markers |
| `fields` | a record of human field names to payload paths | Table field names, as in section 3 |
| `responsePhrase` | a string | The phrase the pack's `"the response"` slot is named by in messages |

The state that `httpSteps` keeps for its own steps (the pending draft and the saved responses) is not one of these keys, and not part of the state the pack exposes.
