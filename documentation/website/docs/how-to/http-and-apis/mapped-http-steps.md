---
title: "Map business phrases to HTTP calls"
sidebar_label: "Mapped HTTP steps"
description: "Keep routes, verbs and status codes out of your features: map business phrases to HTTP calls and checks with a mapping pack."
slug: /how-to/http-and-apis/mapped-http-steps
---

# Map business phrases to HTTP calls

This page shows how to keep URLs, HTTP verbs and status codes out of your `.feature` files: a mapping pack turns business phrases into HTTP calls, templates, response slots and checks, and you write no step handler for any of them.

:::info Two ways to call an API
This page is the mapped way, which keeps features in business language. When the route belongs in the feature text, as in a contract or smoke test, use the [technical HTTP steps](./technical-http-steps.md) instead. Both run through `@autometa/http`'s client, exchange ledger and secret redaction, and check with the `is.*` matchers. The [reference](../../reference/api/http-steps.md) lists the keys a mapping takes and the text of every built-in step.
:::

## Before you start

You need a node whose world provides an `http` client (see [the `httpClient` fixture](../../reference/api/http-client.md#the-httpclient-fixture)). The examples use the café project in [`examples/suite-tree-cafe`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe).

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
| `message`, `attributes`, `envelope` | the payload and attributes of a message, sent wrapped in an envelope, instead of `body` ([messages in envelopes](#messages-in-envelopes)) | `message: ({ args }) => stockEvent(args.sku)` |
| `returns` | a schema per status or status class, for the responses that status selects | `returns: { 201: OrderSchema, "4xx": ProblemSchema }` |
| `succeeds`, `fails` | the statuses the outcome steps accept (section 5); `succeeds` is also what setup must be answered with | `succeeds: [201, 202]` |
| `mustSucceed` | whether the step fails when the answer is outside `succeeds` ([a request as setup](#a-request-as-setup)). Default `true` through `Given`, `false` through `When` | `mustSucceed: false` |
| `storeAs` | optional: the response slot the result is stored in | `storeAs: "order"` |

Leave `storeAs` out when nothing reads the response later, as for setup that only has to succeed:

```ts
actions: {
  "the till is open": { keyword: "Given", request: "PUT /till" },
  "the barista rings the bell": { request: "POST /bell" },
},
```

Nothing is stored, so no check or outcome step can read it. A `Given` still fails when its request is refused, and the failure names the step in place of a response phrase.

The verb in `request` is one of `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `QUERY`, `HEAD` and `OPTIONS`, in any case. A search that sends its criteria in a body is `request: "QUERY /shops/{shop}/orders/search"` with `body` (a template or a function) and `args` for the route variables; `storeAs` keeps the response as for any other request. A verb outside that list is [AM4501](../../reference/technical/error-codes.md#am4501).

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

`keyword: ["Given", "When"]` makes one phrase usable as both a setup line and an action, which covers most of what a composite step would be asked for (see [Coming from Karate](../../migrating/coming-from-karate.md)). A `returns` schema is any Standard Schema v1 validator (zod, valibot, arktype) or an object with a `parse` or `validate` function. The response is validated with the schema registered for its status or its status class.

### A request as setup

An action reached through `Given` sets the scenario up, so its request must succeed. If the answer is outside the action's `succeeds` statuses (`2xx`, unless the action or its OpenAPI operation says otherwise), the step fails there and shows the exchange. Without this, a `500` in setup shows up lines later, at a check that expected data.

- `And` and `But` after a `Given` are setup too, whatever `keyword` the action declares ([`step.type`](../../reference/api/suite-tree-api.md#where-a-world-is-and-how-things-went)). `*` is not.
- Through `When`, the answer is stored and left for a `Then` to check.
- `mustSucceed: false` is for setup that is meant to be refused. `mustSucceed: true` holds a `When` to the same rule.

```ts title="src/packs/cafe-http-steps.ts"
actions: {
  "the cafe has an order for {string}": {
    args: ["drink"],
    keyword: "Given",
    request: "POST /orders",
    body: { drink: "#(drink)", quantity: 1 },
    succeeds: 201,
    storeAs: "order",
  },
  "the cafe has already turned down {string}": {
    args: ["drink"],
    keyword: "Given",
    request: "POST /orders",
    body: { drink: "#(drink)", quantity: 1 },
    mustSucceed: false,
    storeAs: "order",
  },
},
```

```gherkin title="src/groups/api/mapped/mapped.feature" file=examples/suite-tree-cafe/src/groups/api/mapped/mapped.feature region=setup
Scenario: A request made in a Given must succeed
  Given the cafe has an order for "latte"
  When the barista retrieves the submitted order
  Then the retrieved order matches the submission

Scenario: Setup that is meant to be refused
  Given the cafe has already turned down "decaf"
  Then the cafe refuses the order because "Inventory depleted for decaf"
```

## 2. Placeholders (`#(...)`)

Templates in `path`, `query`, `headers`, `body`, `matches`, `contains`, and `header` use `#(...)` placeholders. A placeholder is a path (`order.data.id`), or a call of named functions on values (`base64(json(change))`, [below](#functions)): never an operator, a condition or JavaScript. A string that is solely `#(...)` preserves its runtime type (number, boolean, object, array); embedded placeholders inside longer text interpolate to strings.

| Placeholder | Resolves to |
| --- | --- |
| `#(drink)` | Step expression argument named in `args` (or inferred from `{paramName}`) |
| `#(table)` | Parsed Gherkin data table (key/value object or header rows array); field names map through `fields` then camelCase |
| `#(docString)` | Step docString. In an action it is parsed JSON when tagged `json` / `application/json` / `+json`, otherwise text. In a check it is parsed JSON when it is valid JSON, tagged or not (`true`, `42`, `{ ... }`), otherwise text, unless the response being checked is text (a string not sent as JSON): then an untagged doc string is text unless it opens with `{` or `[`. So `matches: "#(docString)"` with an untagged `true` compares the boolean with a JSON response and the text `true` with a text response |
| `#(order.data.id)` | Nested property from a stored response slot (`data`, `status`, case-insensitive `headers`) |
| `#(env.KEY)` | Variable from the attached node's env schema (validated at attachment time: `AM4502`) |
| `#(uuid)`, `#(now)` | Built-in random RFC 9562 UUID and ISO timestamp generators |
| `#(unique)`, `#(uniqueInt)` | A value no other call of the run makes: the scenario's `unique.id()` and `unique.int()`, a new one each time they are written ([Unique test data](../steps-and-data/unique-test-data.md#in-http-steps)) |
| `#(unique('order'))`, `#(uniqueInt('order'))` | The same value everywhere the name is written in the scenario: `unique.id('order')` and `unique.int('order')`. The name is one text in quotes |
| `#(base64(json(change)))` | A call of a function: the built-ins below, or one the pack declares with `functions` |

- **A doc string in a check:** an untagged doc string that is valid JSON is the value it says, so a check can take the whole expected body from the step:

  ```ts
  checks: {
    "the answer is:": { response: "answer", status: 200, matches: "#(docString)" },
  },
  ```

  ```gherkin
  Then the answer is:
    """
    true
    """
  ```

  The doc string is the boolean `true` against a JSON response, and the text `true` against a `text/plain` one. A doc string tagged `text`, or one that is not valid JSON, is text. A request body from `#(docString)` in an action is unchanged: only a doc string tagged `json` is parsed.
- **Escaping `#(`:** Write `"\\#(literal)"` to send `#(literal)` literally.
- **`unique` and `uniqueInt` are reserved.** An action's `args` and a response's key cannot be called `unique` or `uniqueInt`, because the placeholder would hide them ([AM4501](../../reference/technical/error-codes.md#am4501)). `#(unique)` takes no path after it, and a call of it takes no more than one name, written in quotes ([AM4502](../../reference/technical/error-codes.md#am4502)).
- **No silent `undefined`:** Reading a missing field from a prior response fails loudly with [`AM4503`](../../reference/technical/error-codes.md#am4503), naming the slot phrase, status code, and step that sent the request.

### Functions

A placeholder can call a function, with the values it works on in brackets. Calls nest, a value can be a path, a number (`42`) or text in single quotes (`'flat white'`, with `\'` for a quote), and a call can be followed by a path to read inside what it makes: `#(parseJson(decodeBase64(pushed.data.message.data)).after.id)`. These are the functions the package ships; a name that is one of them cannot be declared again:

| Function | Does | Notes |
| --- | --- | --- |
| `json(x)` | Compact JSON text of a value | The usual inner step of an encoded field. |
| `parseJson(text)` | The value that JSON text holds | [AM4510](../../reference/technical/error-codes.md#am4510) when it is not JSON, with how the text starts. |
| `base64(x)` | Text (as UTF-8) or bytes, as base64 | An object is refused: write `base64(json(x))`, so what is encoded is never a guess. |
| `base64url(x)` | The same, in the URL-safe alphabet with no padding | JWT segments, cursors. |
| `decodeBase64(text)` | Base64 text, in either alphabet, as text | Bytes that are not UTF-8 text are refused, with their length. |
| `urlencode(x)` | `encodeURIComponent` of the text | |
| `gzip(x)` | Text or bytes, as gzipped bytes | `base64(gzip(json(x)))` composes. |
| `file('name.json')` | A payload file, read the way `Given the request body is the file` reads it | Relative to the payload folder; it cannot leave it. A `.json` file is parsed. Its own placeholders are filled in, and a file that includes itself is [AM4510](../../reference/technical/error-codes.md#am4510). |

A pack declares its own functions in the `functions` option of its config, beside `schemas` and `fields`. A function is synchronous and pure, and takes the values of its arguments:

```ts title="src/steps/messages.steps.ts" file=none reason="a mapping of the page's own, not a file of the example"
import { defineHttpSteps } from "@autometa/autometa/http/steps";

export const messageSteps = defineHttpSteps("messages", {
  responses: { push: "Push Message" },
  functions: { cents: (amount: unknown) => Math.round(Number(amount) * 100) },
  actions: {
    "I push the change for {string}": {
      args: ["city"],
      request: "POST /push",
      headers: { "x-total": "#(cents('4.5'))" },
      body: {
        message: {
          data: "#(base64(json(city)))",
          attributes: { city: "#(city)" },
        },
      },
      storeAs: "push",
    },
  },
  checks: {
    "the pushed city is {string}": {
      args: ["city"],
      response: "push",
      matches: { data: "#(base64(json(city)))" },
    },
  },
});
```

- **Checked when the mapping loads.** A name that no function has is [AM4502](../../reference/technical/error-codes.md#am4502) there, with the nearest name; a built-in name, or something in `functions` that is not a function, is [AM4501](../../reference/technical/error-codes.md#am4501). A function that throws when a step runs is [AM4510](../../reference/technical/error-codes.md#am4510), naming the function and the placeholder.
- **A whole placeholder keeps the type of what the call makes.** Inside longer text the value is written as text; bytes there are AM4510, which says to wrap them in `base64(...)`.
- **A body that is text or bytes is sent as it is**, with no JSON encoding and no `content-type` of its own: `body: "#(base64(json(change)))"` sends the base64 text. An object body is still sent as JSON.
- **A secret that goes through a function stays masked.** The text a function makes from a value that is masked in output is masked too, under the name of the call, in the ledger, in failure output and in the report.
- **`file('name.json')`** reads a payload file from the project root, the way a technical pack's `payloadDir` does, with its own placeholders filled in.

### Messages in envelopes

A service that consumes events over HTTP is sent a delivery: a Pub/Sub push, or a CloudEvent, with your data inside it. Name the [envelope](./test-an-event-consumer.md) once, say `message` where you would say `body`, and the mapping holds the data only:

```ts title="src/packs/stock-steps.ts"
import { pubsubPush } from "@autometa/autometa/http/envelopes";
import { defineHttpSteps } from "@autometa/autometa/http/steps";

export const stockSteps = defineHttpSteps("stock", {
  responses: { notice: "Stock Notice", published: "Published Events" },
  envelope: pubsubPush({ subscription: "projects/local-project/subscriptions/stock" }),
  actions: {
    "the warehouse announces {int} of {string}": {
      args: ["quantity", "sku"],
      request: "POST /events/stock",
      message: { sku: "#(sku)", quantity: "#(quantity)" },
      attributes: { origin: "warehouse" },
      storeAs: "notice",
    },
    "the stock events are pulled": {
      request: "POST /v1/projects/local-project/subscriptions/stock-events:pull",
      storeAs: "published",
    },
  },
  checks: {
    "the stock is booked": {
      response: "published",
      status: 200,
      message: { at: "receivedMessages[0]" },
      contains: { type: "stock.booked" },
      check: (_response, { message, ensure }) => ensure(message?.attributes?.["origin"]).toBe("warehouse"),
    },
  },
});
```

```gherkin
When the warehouse announces 5 of "beans"
And the stock events are pulled
Then the stock is booked
```

`body` is always the body on the wire; `message` is always wrapped. In an action:

| Key | Takes | Meaning |
| --- | --- | --- |
| `message` | a template or a function, as `body` | The payload. A step table fills it as it fills a body, and `#null` and `#notpresent` mean the same. An action has a `body` or a `message`, not both |
| `attributes` | a record or a function | The message's attributes. Every value is sent as text, and one that is `#notpresent`, `#null` or `undefined` is left out |
| `envelope` | an envelope | Used for this action instead of the config's |

A header the action sets wins over the envelope's. An action reached through `Given` [must succeed](#a-request-as-setup), as any request does.

In a check, `message: true` reads the whole response as a message (what a binary CloudEvent needs), and `message: { at: "receivedMessages[0]" }` reads the value at a path of the body. `matches` and `contains` then compare the payload, and `check` is handed `ctx.message`, with its `payload`, `attributes`, `id` and `time`. `status` and `header` still read the response. A check unwraps with the config's `envelope`: a pack has one envelope for what it reads, so a suite with two kinds declares two packs.

A `message` with no envelope, a `body` beside a `message`, and a check whose `message` nothing reads are refused when the mapping loads, as [`AM4501`](../../reference/technical/error-codes.md#am4501). A response that is not the envelope's shape fails the check with [`AM4509`](../../reference/technical/error-codes.md#am4509). A failure [shows the decoded message before the wire body](./test-an-event-consumer.md#8-what-a-failure-and-the-report-show), for what was sent and for what the check read, with secrets masked inside it.

## 3. Data tables and `fields`

Key/value tables (two columns wide, unless `table: { shape: "rows" }` sets row objects) convert human labels through `fields` first, then `camelCase` (`"discount percentage"` becomes `"discountPercentage"`). Untyped cells stay strings per Autometa's no-guessing rule; declare strict column conversions in `table.types`:

```ts
table: {
  fills: "items[0]",
  types: { shots: "int", price: "float", express: "boolean", meta: "json", drink: "drink" },
}
```

Bad cell conversions fail with [`AM4505`](../../reference/technical/error-codes.md#am4505).

### Markers in a request

`#null` and `#notpresent` work in the values of a request, as they do in the [technical steps](./technical-http-steps.md#null-absent-and-the-overlay-step): written as the whole value, `#null` is sent as `null`, `#notpresent` leaves the field out (and an array element), `\#null` is the text, and `#fff` is a text like any other. They are read in `body`, `path`, `query` and `headers` templates, and in a step's table, once, where they are written: a table is read once for the whole step, so a column type of your own runs once for each cell, and what a placeholder makes (`#(note)`, `#(env.NOTE)`) is a value, never a marker. In text, a `#null` cell is the word `null` (`"note: #(table.note)"` is `note: null`, as `#(json(table))` has `null`), and a `#notpresent` cell cannot go in text (it is [`AM4503`](../../reference/technical/error-codes.md#am4503)). Code that is handed the table (a `call`, a function mapping, a function in `functions`) sees `null` for `#null` and no key for `#notpresent`. A function in `functions` that answers with `absent` (exported by `@autometa/autometa/http/steps`) leaves the field out too.

```ts title="src/steps/orders.steps.ts" file=none reason="a mapping of the page's own, not a file of the example"
import { absent, defineHttpSteps } from "@autometa/autometa/http/steps";

export const orderSteps = defineHttpSteps("orders", {
  responses: { placed: "Place Order" },
  functions: { unlessBlank: (note: unknown) => (note === "" ? absent : note) },
  actions: {
    "a barista takes an order with the note {string}": {
      args: ["note"],
      request: "POST /orders",
      // `size` is never sent. A note of "" is left out too, and any other note is sent as the text it is, "#null" included.
      body: { drink: "latte", size: "#notpresent", note: "#(unlessBlank(note))" },
      storeAs: "placed",
    },
  },
});
```

With a mapping whose body is `{ note: "#(table.note)", line: "note: #(table.note)" }` and a `json` column `note`, the cell decides what is sent:

```gherkin title="a feature of the page's own" file=none reason="a feature of the page's own, not a file of the example"
When a barista takes an order with:
  | note | #null |
# sends { "note": null, "line": "note: null" }

When a barista takes an order with:
  | note | "#null" |
# sends { "note": "#null", "line": "note: #null" }: a quoted marker is the text

When a barista takes an order with:
  | note | #notpresent |
# sends no "note", and "line" is AM4503: a value that is not there cannot go inside text
```

A column typed `json` in `table.types` reads its cells by the same rule as a `json` column in [a table of your own steps](../../reference/api/data-tables.md#json-cells-absent-null-or-a-value): `#null` is `null`, `#notpresent` leaves the key out, a JSON number, `true`, `false`, a quoted string, an object or an array is that value, and anything else is the text as written, so `latte` needs no quotes and `"2"` is the text 2. A cell that opens like an object, an array or a quoted string and is not valid JSON is [`AM4505`](../../reference/technical/error-codes.md#am4505). A `body: (ctx) => ...` function is the function's own, and its texts are not read for markers.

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
| `\\\\#hashtag` | `"\\#hashtag"` | Each backslash before `#` is one level of escape, as in a table cell: one is taken off |

- **No `#?` JavaScript predicates:** Writing `"#? ..."` fails immediately with [`AM4504`](../../reference/technical/error-codes.md#am4504). Put custom logic in a typed `defineMatcher` on the node (`"#matcherName"`) or a `check` escape function.

### `matches` vs `contains`

- **`matches`** checks exact structure (keys must match; array order and length matter).
- **`contains`** compiles recursively to nested `is.objectContaining(...)` and `is.arrayContaining(...)` (and `is.any(Array)` for empty `[]`), so extra keys and extra array elements are allowed at any depth.

A failure is headed by the key, and its diff shows only what the placeholders did not accept. A value a marker accepted is written as it was received; a marker that refused its value stays as you wrote it:

```text
matches(expected)
Expected the received value to match

Expected: {"drink": "latte", "id": "ord_1", "lines": [{"sku": "cup"}]}
Received: {"drink": "mocha", "id": "ord_1", "lines": [{"sku": "cup"}]}

- Expected
+ Received

  Object {
-   "drink": "latte",
+   "drink": "mocha",
    "id": "ord_1",
```

Here the check said `matches: { id: "#string", drink: "latte", lines: "#array" }`, and only `drink` is a difference. Under `contains`, keys and list items the check does not name are not differences either, and an item it does name is compared with the received item most like it.

### Checking a response that is not JSON

A check compares the body with a payload, and the client reads the body by its `Content-Type` first: a JSON type is parsed, `text/*` and XML are strings, anything else is a `Uint8Array`. A body that is not JSON cannot match an object, so the check fails with a message that names the kind of body, where it would otherwise show a diff of a string against an object:

```ts
import { defineHttpSteps } from "@autometa/autometa/http/steps";

export const downloadSteps = defineHttpSteps("downloads", {
  responses: { download: "Download" },
  actions: {
    "I fetch the logo": { request: "GET /assets/logo.png", storeAs: "download" },
    "I fetch the status page": { request: "GET /status", storeAs: "download" },
  },
  checks: {
    // The server sends an image: no payload can match it, so check the status and the type.
    "the logo is a PNG": {
      response: "download",
      status: 200,
      header: { "content-type": "image/png" },
    },
    // A text body is a string, so a `check` escape can read it.
    "the status page says ok": {
      response: "download",
      status: 200,
      check: (res) => {
        if (res.data !== "ok") throw new Error(`expected "ok", got ${String(res.data)}`);
      },
    },
  },
});
```

`matches: { ... }` or `contains: { ... }` against the logo fails with `the response body is 3 bytes of image/png, not JSON, so it cannot be compared with a payload`, and against an HTML page with `the response body is text (text/html), not JSON, so it cannot be compared with a JSON payload`. The `← 200 OK` line of the failure shows a binary body as its size and type. When the server sends JSON under the wrong type, say how to read it where the client is made (`parseAs: "json"` in the client's options, or `.parseAs("json")` on one request in a `call`): see [Reading the body: by Content-Type](../../reference/api/http-client.md#reading-the-body-by-content-type).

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
import { api } from "../node";

export const mapped = api.module("mapped", {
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

Pass the anchor node as the first argument (`defineHttpSteps(ordersNode, "orders", { ... })`) when escapes need your node's typed `app`, `env`, or custom parameter types. `.with(...)` on such a pack keeps them. Hand-written steps can also read mapped slots read-only through `cafeOrderSteps.state.order.get()` and `.has()`.

## 7. Multi-service OpenAPI routing and `.with({ http })`

Actions using `operation: "<operationId>"` inspect every `httpClient(...)` fixture (and `override(...)` of one) visible on the scenario's node — without touching unrelated `app` fixtures — and route to whichever attached OpenAPI `spec` defines that operation id:

- **1 matching client:** routes the request through that client and derives default `succeeds` from the operation's documented 2xx responses.
- **0 matches:** throws [`AM4320`](../../reference/technical/error-codes.md#am4320) with nearest `operationId` suggestions.
- **2+ matches:** throws [`AM4321`](../../reference/technical/error-codes.md#am4321) naming the conflicting clients.

Derived `app` fixtures opt in explicitly via `clients: ["http", "loyaltyApi"]` on `defineHttpSteps(...)` or `pack.with({ clients: ["http", "loyaltyApi"] })`. For a single client, re-target with `pack.with({ http: "loyaltyApi" })`; if that client has no attached `spec`, `defineHttpSteps` falls back to the operation's validated metadata from its own `spec`/`specs`.

`clients` works on an anchored pack too:

```ts
export const backOfficeSteps = defineHttpSteps(root, "back-office", {
  clients: ["backOffice"],
  responses: { refund: "Refund" },
  actions: { "the manager refunds the order": { request: "POST /refunds", storeAs: "refund" } },
});
```

### A client held by something else

A client often belongs to a class of your own rather than being a fixture. An anchored pack takes `http`, a function of the node's world that gives the client, so you need no fixture that only exposes it:

```ts title="src/packs/admin-steps.ts"
import { defineHttpSteps } from "@autometa/autometa/http/steps";
import { root } from "../suite"; // its fixtures include adminApi: () => new AdminApi()

export const adminSteps = defineHttpSteps(root, "admin", {
  http: (world) => world.app.adminApi.client,
  responses: { shop: "Shop" },
  actions: {
    "the manager opens the shop": { request: "POST /shops/current/open", storeAs: "shop" },
  },
  checks: { "the shop is open": { response: "shop", status: 200 } },
});
```

The function is read at each request, and may be async. It is typed from the anchor, so a fixture the node lacks does not compile. `http` also takes a fixture's name, or a client itself (`HTTP.create({ ... })`), and `.with({ http })` takes the same three on an anchored pack:

```ts
export const auditSteps = adminSteps.with({ name: "audit-admin", http: (world) => world.app.auditApi.client });
```

Give two such copies their own `name`: a function has no name to make one from. `http` and `clients` do not go together. A client your class made with `HTTP.create` records its calls for `ensure.http.last(...)` only with the [ledger plugin](../../reference/api/http-client.md#the-exchange-ledger) (`ledgerPlugin()`); a failed mapped check shows its exchange either way.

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

**By name.** When the specs are in the config's `openapi.specs`, a client and a pack name them instead of importing them: `httpClient({ baseUrl, spec: "cafe" })` on the fixture, and `defineHttpSteps("cafe-multi-service", { specs: ["cafe", "loyalty"], ... })` on the pack. A pack's `spec`, `specs` and `.with({ specs })` take a spec object or a name, and a client's spec is looked up the same way ([By name, from the config](../../reference/api/http-client.md#by-name-from-the-config)). The one difference is when the operations are checked. A spec object is in memory when the file loads, so an `operation:` that is not in it is [`AM4320`](../../reference/technical/error-codes.md#am4320) while the file loads. A named spec is a file, read when the first scenario needs it, so the same mistake is `AM4320` when that step first runs; a name the config does not have is [`AM4112`](../../reference/technical/error-codes.md#am4112) as the pack is defined. An `operation:` of a named spec is typed `string`.

To re-target an overridden `http` fixture in a subgroup or module, re-attach the same pack with `use: [orderSteps]`; a pack is bound to the node it is attached to.

Every mapped step is located at its own entry in your mapping file, not in `@autometa/http`. Anything that names a step's definition shows that place. For example, if a hand-written `When("the barista retrieves the submitted order", ...)` is added to the cafe's `mapped` module, `autometa steps` reports the clash with both locations:

```text
Ambiguous steps (1)
  src/groups/api/mapped/mapped.feature
    line 13  When the barista retrieves the submitted order
      AM2102: matches 2 definitions on one node; a run takes the first
      - When "the barista retrieves the submitted order"  [api/mapped, pack cafe-orders]  src/packs/cafe-http-steps.ts:103
      - When "the barista retrieves the submitted order"  [api/mapped]  src/groups/api/mapped/mapped.steps.ts:11
```

The line is that of the entry, `"the barista retrieves the submitted order": {` at line 103 of the cafe's pack. An entry that is not written as a literal key in the mapping file (built in code, or spread in from another file) is located at its `defineHttpSteps(...)` call instead.

## 8. Redacted failure output

When any mapped check fails, the error prints the mapping location, response phrase, expected/received diff, originating action step, method/URL, redacted request headers and body excerpt, response timing, and status — with all `.secret()` env values masked (`‹ENV_KEY›`) and the credential headers (`authorization`, `cookie`, `x-api-key` and the rest of [the list](../../reference/api/http-client.md#credential-headers)) masked by name (`Bearer ‹masked›`). A header or field that a `mask` names is hidden on both sides of the diff too: see [failed checks](./mask-secrets.md#6-failed-checks). Failing checks inside `assertions: { mode: "soft" }` nodes accumulate into the step's soft failure summary. A failed mapped check is an `EnsureError` from `@autometa/assertions`, the same class as any other failed assertion, so `instanceof EnsureError` and the reporters treat it like one.

For example, with the cafe's `"the cafe accepts the order"` check changed to `status: 200`, the response is a `201` and the step fails like this (from a standalone run of `examples/suite-tree-cafe`):

```text
✗ Scenario: Submitting and retrieving an order with mapped steps and outcome checks (89 ms)
  EnsureError: mapped in src/packs/cafe-http-steps.ts:110 → response 'Submit Cafe Order' must have status 200 (OK)
  ✓ When a barista submits an order for "latte" (src/groups/api/mapped/mapped.feature:4:5)
  ✗ Then the cafe accepts the order (src/groups/api/mapped/mapped.feature:7:5)
    expected status 200 (OK), received 201 (Created)

    'Submit Cafe Order', made by: a barista submits an order for "latte"
      → POST http://127.0.0.1:55522/orders (mapped in src/packs/cafe-http-steps.ts:77)
        api-key: ‹CAFE_API_KEY›
        {"drink":"latte","quantity":2,"size":"12oz","shots":3}
      ← 201 Created   35 ms
        {"id":"f1933b9a-7b0e-4068-88dc-fffb5dfe210f","drink":"latte","quantity":2,"size":"12oz","shots":3,"status":"queued","total":8,"path":"/orders","key":"‹CAFE_API_KEY›"}
```

`mapped in` names your mapping file (relative to the project root, with `/` on every platform) and the line of the entry: of the check in the first line, and of the action beside the request. A step's own location (in `autometa steps` and the report) is its entry's line too. An entry that is not written as a key in that file (a mapping built in code, or spread in from another file) is named by the line of the `defineHttpSteps(...)` call. The key is masked, as the `.secret()` env value it is.
