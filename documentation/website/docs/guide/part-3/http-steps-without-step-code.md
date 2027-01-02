---
title: "HTTP steps without step code"
sidebar_label: "13 HTTP steps without step code"
description: "Map business phrases to API operations and checks, set a scenario up with Given, and keep a personal field out of the output."
slug: /guide/http-steps-without-step-code
---

# HTTP steps without step code

By the end of this chapter the café has a counter module with no step functions: a mapping names the operation each phrase calls and what each check expects, and a customer's name is hidden in the requests and responses Autometa writes out.

## The feature stays in the café's words

Many steps do the same two things: call one operation of the API, or check what came back. Start with the feature, which names neither a route nor a status:

```gherkin title="src/features/orders/counter/counter.feature" file=examples/cafe-guide/src/features/orders/counter/counter.feature
Feature: Orders at the counter

  Scenario: An order is taken at the counter
    When a barista takes an order at the counter:
      | drink | latte |
      | name  | Maya  |
      | cups  | 2     |
    Then the café takes the order
    And the order is made out to "Maya"

  Scenario: A sold-out drink is refused
    When a barista takes an order for "decaf"
    Then the café refuses the order because "Inventory depleted for decaf"

  Scenario: An order is looked up at the counter
    Given the café has taken an order for "cortado"
    When the barista looks the order up
    Then the order is still waiting
```

A suite that wants the route in the text has [technical HTTP steps](../../how-to/http-and-apis/technical-http-steps.md) for that. Keep one style in a feature, so this one is all phrases a barista would use.

## Say what each phrase calls

A **mapping** is a list of phrases and what each one does. `defineHttpSteps` makes one, in one file. The four blocks from here to the end of the checks are that file, in order: each carries on where the one before it stops.

It starts with the names of the responses it keeps and the words its tables use, then opens `actions`:

```ts title="src/glue/orders/counter/counter.pack.ts" file=examples/cafe-guide/src/glue/orders/counter/counter.pack.ts region=counter-head
import { defineHttpSteps } from "@autometa/autometa/http/steps";

/**
 * What a barista does, written as a mapping and not as code: each phrase names an operation of the café's OpenAPI document
 * or checks what came back. The responses have names of their own, so they never collide with the root's "Place Order".
 */
export const counterPhrases = defineHttpSteps("counter", {
  responses: { order: "Counter Order", found: "Looked-up Order" },
  // The words a table uses, and the field of the request each one fills. A word that is not listed is the field's own name.
  fields: { name: "customer", cups: "quantity" },
  actions: {
```

A phrase that sends a request is an **action**:

```ts title="src/glue/orders/counter/counter.pack.ts" file=examples/cafe-guide/src/glue/orders/counter/counter.pack.ts region=counter-take
"a barista takes an order at the counter:": {
  operation: "submitOrder",
  table: { types: { cups: "int" } },
  storeAs: "order",
},
"a barista takes an order for {string}": {
  args: ["drink"],
  operation: "submitOrder",
  body: { drink: "#(drink)" },
  storeAs: "order",
},
```

`operation` is the `operationId` of an operation in [`openapi.json`](https://github.com/Bendat/autometa/blob/main/examples/cafe-guide/openapi.json), which the client has had since chapter 7 as `spec: "cafe"`. The method and the path come from the document. `storeAs` keeps the response under one of the names in `responses`.

The table under the first phrase fills the request body, a field to a row. `fields` turns `name` into `customer` and `cups` into `quantity`, and `types` says `cups` is a number. In the second phrase, `{string}` arrives as `drink`, and the body uses it as `#(drink)`.

## Set a scenario up with Given

Looking an order up needs an order to look for. The phrase that makes one follows `Given`, and the next one reads the id from the response it kept. These are the last two actions, so the block closes `actions`:

```ts title="src/glue/orders/counter/counter.pack.ts" file=examples/cafe-guide/src/glue/orders/counter/counter.pack.ts region=counter-lookup-actions
  "the café has taken an order for {string}": {
    args: ["drink"],
    keyword: "Given",
    operation: "submitOrder",
    body: { drink: "#(drink)" },
    storeAs: "order",
  },
  "the barista looks the order up": {
    operation: "getOrderById",
    path: { orderId: "#(order.data.id)" },
    storeAs: "found",
  },
},
```

A `Given` sets the scenario up, so its request has to succeed. When the café refuses it, the step fails there and shows the request and the response, instead of a later check failing for want of data. An action that says `mustSucceed: false` is for setup that is meant to be refused.

## Say what each phrase expects

A phrase that looks at a response is a **check**. It names the response, the status and what the body holds. The checks go beside `actions`, and the mapping ends with them:

```ts title="src/glue/orders/counter/counter.pack.ts" file=examples/cafe-guide/src/glue/orders/counter/counter.pack.ts region=counter-checks
  checks: {
    "the café takes the order": {
      response: "order",
      status: 201,
      contains: { id: "#uuid", drink: "#toBeOnTheMenu", status: "queued" },
    },
    "the order is made out to {string}": {
      args: ["name"],
      response: "order",
      contains: { customer: "#(name)" },
    },
    "the café refuses the order because {string}": {
      args: ["reason"],
      response: "order",
      status: 409,
      contains: { error: "OUT_OF_STOCK", reason: "#(reason)" },
    },
    "the order is still waiting": {
      response: "found",
      status: 200,
      contains: { status: "queued" },
    },
  },
});
```

`contains` compares the fields it lists and leaves the others alone. `#uuid` accepts any UUID, `#toBeOnTheMenu` is the matcher you wrote in chapter 9, and `#(name)` is what the phrase matched.

<details>
<summary><code>src/glue/orders/counter/counter.pack.ts</code>, whole</summary>

```ts title="src/glue/orders/counter/counter.pack.ts" file=examples/cafe-guide/src/glue/orders/counter/counter.pack.ts
import { defineHttpSteps } from "@autometa/autometa/http/steps";

/**
 * What a barista does, written as a mapping and not as code: each phrase names an operation of the café's OpenAPI document
 * or checks what came back. The responses have names of their own, so they never collide with the root's "Place Order".
 */
export const counterPhrases = defineHttpSteps("counter", {
  responses: { order: "Counter Order", found: "Looked-up Order" },
  // The words a table uses, and the field of the request each one fills. A word that is not listed is the field's own name.
  fields: { name: "customer", cups: "quantity" },
  actions: {
    "a barista takes an order at the counter:": {
      operation: "submitOrder",
      table: { types: { cups: "int" } },
      storeAs: "order",
    },
    "a barista takes an order for {string}": {
      args: ["drink"],
      operation: "submitOrder",
      body: { drink: "#(drink)" },
      storeAs: "order",
    },
    "the café has taken an order for {string}": {
      args: ["drink"],
      keyword: "Given",
      operation: "submitOrder",
      body: { drink: "#(drink)" },
      storeAs: "order",
    },
    "the barista looks the order up": {
      operation: "getOrderById",
      path: { orderId: "#(order.data.id)" },
      storeAs: "found",
    },
  },
  checks: {
    "the café takes the order": {
      response: "order",
      status: 201,
      contains: { id: "#uuid", drink: "#toBeOnTheMenu", status: "queued" },
    },
    "the order is made out to {string}": {
      args: ["name"],
      response: "order",
      contains: { customer: "#(name)" },
    },
    "the café refuses the order because {string}": {
      args: ["reason"],
      response: "order",
      status: 409,
      contains: { error: "OUT_OF_STOCK", reason: "#(reason)" },
    },
    "the order is still waiting": {
      response: "found",
      status: 200,
      contains: { status: "queued" },
    },
  },
});
```

</details>

## Attach the mapping

`use` gives a node the phrases of a mapping. The module needs no steps file.

```ts title="src/glue/orders/counter/node.ts" file=examples/cafe-guide/src/glue/orders/counter/node.ts
import { orders } from "../node";
import { counterPhrases } from "./counter.pack";

/** `orders/counter`: a module with no step code. Its steps are the phrases of the mapping beside it. */
export const counter = orders.module("counter", {
  use: [counterPhrases],
});
```

## Keep a customer's name out of the output

The key is masked because the environment says it is a secret. A customer's name is in no variable, and it still has no place in a CI log. Name the field in the config, beside `modules`:

```ts title="autometa.config.ts" file=examples/cafe-guide/autometa.config.ts region=config-mask
// A customer's name is personal: wherever Autometa writes a request, a response or a failed check, it is hidden.
reporting: { mask: { fields: ["**.customer"] } },
```

<details>
<summary><code>autometa.config.ts</code> at the end of this chapter</summary>

```ts title="autometa.config.ts" file=examples/cafe-guide/integration/stages/mapped-steps/autometa.config.ts
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: {
      features: ["src/features"],
      steps: ["src/suite.ts", "src/steps/**/*.ts", "src/glue/**/node.ts", "src/glue/**/*.steps.ts"],
    },
    modules: {
      stepScoping: "scoped",
      // Each folder of src/features is a group, and each folder inside one is a module: orders, with counter and takeaway,
      // and loyalty. A feature that sits directly in src/features is the root's.
      discover: "src/features",
    },
    // A customer's name is personal: wherever Autometa writes a request, a response or a failed check, it is hidden.
    reporting: { mask: { fields: ["**.customer"] } },
    // The café's OpenAPI document, by the name a client asks for it with (`spec: "cafe"`).
    openapi: { specs: { cafe: { source: "openapi.json" } } },
  },
  // `-e ci` reads `.env.ci` on top of `.env`.
  environments: {
    ci: {},
  },
});
```

</details>

`**.customer` is the field `customer` at any depth of a body. See what a failure says now, with a feature that expects the wrong name:

```gherkin title="src/features/orders/counter/wrong-name.feature" file=examples/cafe-guide/integration/drafts/wrong-name.feature
Feature: An order made out to the wrong name

  Scenario: The order is made out to someone else
    When a barista takes an order at the counter:
      | drink | latte |
      | name  | Maya  |
    Then the order is made out to "Sam"
```

```bash
pnpm exec autometa run --standalone src/features/orders/counter/wrong-name.feature
```

```text title="Output" output=run-wrong-name
Feature: An order made out to the wrong name
  ✗ Scenario: The order is made out to someone else (5 ms)
    ✓ Before
        starting "The order is made out to someone else"
    ✓ Before
        serving a walk-in customer
    ✓ When a barista takes an order at the counter:
        attached POST /orders 201 (text/plain, 389 B)
    ✗ Then the order is made out to "Sam"  src/features/orders/counter/wrong-name.feature:7
        attached HTTP check failed: Counter Order (text/plain, 389 B)

        EnsureError: mapped in src/glue/orders/counter/counter.pack.ts:49 → response 'Counter Order' body must contain expected values
        contains(expected)
        Expected the received value to contain the expected values

        a masked field differs: $.customer

        'Counter Order', made by: a barista takes an order at the counter:
          → POST http://127.0.0.1:41873/orders (mapped in src/glue/orders/counter/counter.pack.ts:15)
            api-key: ‹CAFE_API_KEY›
            {"drink":"latte","customer":"‹masked›"}
          ← 201 Created   5 ms
            {"id":"7f3c1a2e-9b4d-4c6a-8e21-5d0f6a9c1b34","drink":"latte","quantity":1,"customer":"‹masked›","status":"queued","total":4}

        Matcher: check

        Step definition src/glue/orders/counter/counter.pack.ts:49
          47 |       contains: { id: "#uuid", drink: "#toBeOnTheMenu", status: "queued" },
          48 |     },
        > 49 |     "the order is made out to {string}": {
             |     ^
          50 |       args: ["name"],
        10 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
    ✓ After
        failed: "The order is made out to someone else"
Environment: default | Total: 1 | Failed: 1 | Duration: 300 ms
```

The failure says which field differs, and quotes neither the name that was expected nor the one that arrived. The request and the response show `‹masked›`. The step's own text still says "Sam", because that is what the feature says. [Mask secrets in HTTP output](../../how-to/http-and-apis/mask-secrets.md) covers headers, query parameters and more. Delete the draft when you have read it.

## Run it

```bash
pnpm exec autometa run --standalone src/features/orders/counter/counter.feature
```

```text title="Output" output=run-counter
Feature: Orders at the counter
  ✓ Scenario: An order is taken at the counter (5 ms)
  ✓ Scenario: A sold-out drink is refused (5 ms)
  ✓ Scenario: An order is looked up at the counter (5 ms)
Environment: default | Total: 3 | Passed: 3 | Duration: 300 ms
```

## What you have now

- A module whose phrases are a mapping onto the café's operations.
- A `Given` that fails on the spot when its setup is refused.
- A personal field masked in requests, responses and failed checks.
- The files `src/features/orders/counter/counter.feature`, `src/glue/orders/counter/node.ts` and `counter.pack.ts`, and `reporting.mask` in the config.

[Map business phrases to HTTP calls](../../how-to/http-and-apis/mapped-http-steps.md) covers what else a mapping can say.

## Next

[Check before you run](./check-before-you-run.md) finds what is wrong with a suite without running it.
