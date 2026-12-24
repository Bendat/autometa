---
title: "Hooks and tags"
sidebar_label: "12 Hooks and tags"
description: "Run code around scenarios with hooks, limit a hook with a tag, read the order hooks run in, and choose scenarios by tag."
slug: /guide/hooks-and-tags
---

# Hooks and tags

By the end of this chapter a hook gives every order a customer, another runs only for a regular's scenario, the suite checks that the café is up before it starts, and you choose scenarios by their tags.

## What a hook is

A **hook** is a function that runs at a point of a run instead of for a phrase. You declare it on a node, and it runs for the features of that node and of the nodes below it. Like a step, it receives a world.

## Give every order a customer

Most customers are walk-ins, and a scenario about them should not have to say so. A `Before` hook runs before each scenario and writes the group's slot. Add it to the orders steps, and import `Before` from `#groups/orders` beside the others:

```ts title="src/glue/orders/orders.steps.ts" file=examples/cafe-guide/src/glue/orders/orders.steps.ts region=orders-before
// Every scenario of the group starts with a customer: this hook seeds the slot, and a step may change it.
Before(({ state, log }) => {
  state.customer = "a walk-in customer";
  log(`serving ${state.customer}`);
});
```

```gherkin title="src/features/orders/customers.feature" file=examples/cafe-guide/src/features/orders/customers.feature region=orders-walk-in
Feature: Walk-ins and regulars

  Scenario: A walk-in customer orders a cortado
    When the customer orders 1 cortado
    Then the order is in the name of "a walk-in customer"
```

`Before` comes from the group's node, so it runs for the scenarios of `orders` and its modules, and for no others. A step that names a customer writes the slot after the hook did. What the hook logs is shown when its scenario does not pass.

## A hook for some scenarios

A regular has a name the café knows. A hook with `tags` runs only for the scenarios its tag expression matches, and `name` is what the output calls it.

```ts title="src/glue/orders/orders.steps.ts" file=examples/cafe-guide/src/glue/orders/orders.steps.ts region=orders-tagged-before
// A hook with `tags` runs only for the scenarios that match. It runs after the group's other `Before` hook, so it wins.
Before({ name: "Maya is a regular", tags: "@regular" }, ({ state, log }) => {
  state.customer = "Maya";
  log(`serving ${state.customer}, a regular`);
});
```

Add the regular's scenario to the same feature:

```gherkin title="src/features/orders/customers.feature" file=examples/cafe-guide/src/features/orders/customers.feature region=orders-tagged
@regular
Scenario: A regular's order carries their name
  When the customer orders 1 espresso
  Then the order is in the name of "Maya"
```

<details>
<summary><code>src/features/orders/customers.feature</code> and <code>src/glue/orders/orders.steps.ts</code>, whole</summary>

```gherkin title="src/features/orders/customers.feature" file=examples/cafe-guide/src/features/orders/customers.feature
Feature: Walk-ins and regulars

  Scenario: A walk-in customer orders a cortado
    When the customer orders 1 cortado
    Then the order is in the name of "a walk-in customer"

  @regular
  Scenario: A regular's order carries their name
    When the customer orders 1 espresso
    Then the order is in the name of "Maya"
```

```ts title="src/glue/orders/orders.steps.ts" file=examples/cafe-guide/src/glue/orders/orders.steps.ts
import { type OrderReply } from "../../suite";
import { Before, Given, Then, When } from "#groups/orders";

// Every scenario of the group starts with a customer: this hook seeds the slot, and a step may change it.
Before(({ state, log }) => {
  state.customer = "a walk-in customer";
  log(`serving ${state.customer}`);
});

// A hook with `tags` runs only for the scenarios that match. It runs after the group's other `Before` hook, so it wins.
Before({ name: "Maya is a regular", tags: "@regular" }, ({ state, log }) => {
  state.customer = "Maya";
  log(`serving ${state.customer}, a regular`);
});

Given("the customer is {word}", (name: string, { state }) => {
  state.customer = name;
});

When("the customer orders {int} {drink}", async (quantity: number, name, { http, state }) => {
  state.order = await http.route("orders").data({ drink: name, quantity, customer: state.customer }).returns<OrderReply>().post();
});

Then("the bill is {int}", (total: number, { state, ensure }) => {
  ensure(state.order.data.total).toBe(total);
});

Then("the order is in the name of {string}", (name: string, { state, ensure }) => {
  ensure(state.order.data.customer).toBe(name);
});
```

</details>

## Hooks for the whole suite

Hooks on the root run for every feature. These three go in a file of their own:

```ts title="src/steps/hooks.steps.ts" file=examples/cafe-guide/src/steps/hooks.steps.ts region=hook-before-all
// Once per worker, before its first scenario: is the café up?
BeforeAll({ name: "the café answers" }, async ({ http, ensure }) => {
  const health = await http.route("health").get();
  ensure(health).toHaveStatus(200);
});
```

```ts title="src/steps/hooks.steps.ts" file=examples/cafe-guide/src/steps/hooks.steps.ts region=hook-before
// Before every scenario of the suite, the root's first.
Before(({ scenario, log }) => {
  log(`starting "${scenario.name}"`);
});
```

```ts title="src/steps/hooks.steps.ts" file=examples/cafe-guide/src/steps/hooks.steps.ts region=hook-after
// After every scenario, whatever its outcome. `scenario.status` is its verdict.
After(({ scenario, log }) => {
  log(`${scenario.status}: "${scenario.name}"`);
});
```

The root exports them, so `src/suite.ts` gains three names:

```ts title="src/suite.ts" file=examples/cafe-guide/src/suite.ts region=exports
export const { Given, When, Then, Before, After, BeforeAll, tableOf, docStringOf } = root;
```

<details>
<summary><code>src/steps/hooks.steps.ts</code> and <code>src/suite.ts</code>, whole</summary>

```ts title="src/steps/hooks.steps.ts" file=examples/cafe-guide/src/steps/hooks.steps.ts
import { After, Before, BeforeAll } from "../suite";

// Once per worker, before its first scenario: is the café up?
BeforeAll({ name: "the café answers" }, async ({ http, ensure }) => {
  const health = await http.route("health").get();
  ensure(health).toHaveStatus(200);
});

// Before every scenario of the suite, the root's first.
Before(({ scenario, log }) => {
  log(`starting "${scenario.name}"`);
});

// After every scenario, whatever its outcome. `scenario.status` is its verdict.
After(({ scenario, log }) => {
  log(`${scenario.status}: "${scenario.name}"`);
});
```

```ts title="src/suite.ts" file=examples/cafe-guide/src/suite.ts
import { assertionChecks, defineEnv, defineMatcher, defineParameterType, defineSuite, e, httpChecks, httpClient, response, type HTTPResponse } from "@autometa/autometa";
import { startCafeApi } from "./cafe-api/server";
import { Tab } from "./lib/tab";
import { DRINKS, isDrink, type Drink } from "./menu";

/** `{drink}` in a step's text: one of the drinks the café sells, handed to the step as a `Drink`. */
const drink = defineParameterType({
  name: "drink",
  regexp: new RegExp(DRINKS.join("|")),
  transformer: (text: string): Drink => {
    if (!isDrink(text)) throw new Error(`"${text}" is not on the menu`);
    return text;
  },
});

/** `ensure(name).toBeOnTheMenu()`, and `is.toBeOnTheMenu()` inside an object or a list. */
const toBeOnTheMenu = defineMatcher({
  // What a failure calls the value, in place of `value`.
  subject: "the drink",
  check: (actual: string) => ({
    pass: isDrink(actual),
    message: (negated) => `"${actual}" is ${negated ? "" : "not "}on the menu (${DRINKS.join(", ")})`,
    actual,
  }),
});

/** `ensure(reply).toBeAQueuedOrderFor("latte")`: the café accepted the order, and it is waiting to be made. */
const toBeAQueuedOrderFor = defineMatcher({
  subject: "the order",
  check: (actual: HTTPResponse<OrderReply>, name: Drink) => {
    // The same checks as `toHaveStatus` and `toMatchObject`, so a failure reads as theirs do.
    const accepted = httpChecks.toHaveStatus(actual, 201);
    if (!accepted.pass) return accepted;
    return assertionChecks.toMatchObject(actual.data, { drink: name, status: "queued" });
  },
});

/**
 * What the café reads from its environment. The values come from `.env` (committed, with demo values), then
 * `.env.<profile>`, `.env.local` (never committed) and the process environment.
 */
const cafeEnv = defineEnv({
  CAFE_NAME: e.string().default("The Corner Cafe"),
  // Unset, the scenarios call the café the worker started (see the `cafe` fixture).
  CAFE_URL: e.url().optional(),
  LOYALTY_URL: e.url().optional(),
  // Sent with every call as the `api-key` header. A secret: it is masked wherever the client writes text.
  CAFE_API_KEY: e.string().secret().default("demo-cafe-key-0001"),
  // Optional at the root: only the loyalty group needs the key.
  CAFE_LOYALTY_KEY: e.string().secret().optional(),
});

/** What the café answers to `POST /orders`. */
export interface OrderReply {
  readonly id: string;
  readonly drink: Drink;
  readonly quantity: number;
  readonly customer: string;
  readonly status: string;
  readonly total: number;
}

/**
 * The root of the tree. Every group and module below it sees these steps, hooks, parameter types and matchers.
 * `defineSuite` returns the node, and the functions that declare on it.
 */
export const root = defineSuite({
  env: cafeEnv,
  parameterTypes: [drink],
  assertions: { matchers: { toBeOnTheMenu, toBeAQueuedOrderFor } },
  // What a scenario remembers, named the way the business names it: the answer to the order it placed.
  state: { order: response<HTTPResponse<OrderReply>>("Place Order") },
  fixtures({ fixture, layers }) {
    return layers(
      {
        // The café's API, started once per worker and stopped when the worker ends.
        cafe: fixture(
          async ({ env, cleanup }) => {
            const api = await startCafeApi({ apiKey: env.CAFE_API_KEY });
            cleanup.add("stop the café API", () => api.close());
            return api;
          },
          { scope: "worker" }
        ),
        // A new tab for each scenario: what the customer in it has put on it.
        tab: fixture(() => new Tab(), { scope: "scenario" }),
      },
      {
        // The HTTP client. Its base URL and header come from `env`, so the same suite runs against
        // a deployment. It takes the café's OpenAPI document by the name the config gives it
        // (`openapi.specs.cafe`), so each call is named by the operation it belongs to. It has the
        // worker's scope, so a hook that runs once per worker, like `BeforeAll`, reads it as a step does.
        http: httpClient(
          ({ env, app }) => ({
            baseUrl: env.CAFE_URL ?? app.cafe.url,
            headers: { "api-key": env.CAFE_API_KEY },
            spec: "cafe",
            capture: true,
          }),
          { scope: "worker" }
        ),
      }
    );
  },
});

export const { Given, When, Then, Before, After, BeforeAll, tableOf, docStringOf } = root;
```

</details>

 `BeforeAll` runs once for each worker, before its first scenario, and reads the same client as the steps. `After` runs whatever the outcome, and knows it as `scenario.status`.

There are hooks around a step, a `Rule:`, a feature and the whole run too. `BeforeRun` and `AfterRun` work on the standalone runtime only. [Lifecycle and scopes](../../concepts/lifecycle-and-scopes.md) lists them all.

## The order they run in

A failing scenario shows its hooks, so break one on purpose:

```gherkin title="src/features/orders/regular-bill.feature" file=examples/cafe-guide/integration/drafts/regular-bill.feature
Feature: A regular's bill, added up wrongly

  @regular
  Scenario: A regular is charged twice over
    When the customer orders 1 espresso
    Then the bill is 6
```

```bash
pnpm exec autometa run --standalone src/features/orders/regular-bill.feature
```

```text title="Output" output=run-regular-bill
Feature: A regular's bill, added up wrongly
  ✗ Scenario: A regular is charged twice over (5 ms)
    ✓ Before
        starting "A regular is charged twice over"
    ✓ Before
        serving a walk-in customer
    ✓ Before: Maya is a regular
        serving Maya, a regular
    ✓ When the customer orders 1 espresso
        attached POST /orders 201 (text/plain, 389 B)
    ✗ Then the bill is 6  src/features/orders/regular-bill.feature:6
        EnsureError: ensure(received).toBe(expected)
        Expected values to be strictly equal

        Expected: 6
        Received: 3

        src/glue/orders/orders.steps.ts:30:34
          28 |
          29 | Then("the bill is {int}", (total: number, { state, ensure }) => {
        > 30 |   ensure(state.order.data.total).toBe(total);
             |                                  ^
          31 | });
        2 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
    ✓ After
        failed: "A regular is charged twice over"
Environment: default | Total: 1 | Failed: 1 | Duration: 300 ms
```

The root's `Before` runs first, then the group's, in the order they are declared. `After` hooks run the other way round, so what was opened last is closed first. When one hook has to move, `order` says where: `Before({ order: 1 }, ...)` runs before the hooks that leave it at its default, `5`. Delete the draft when you have read it.

## Run it

`@regular` is a tag like any other, and `--tags` runs the scenarios an expression matches. It takes `and`, `or`, `not` and brackets.

```bash
pnpm exec autometa run --standalone -g orders --tags "@regular"
```

```text title="Output" output=run-tags
Feature: Walk-ins and regulars
  ✓ Scenario: A regular's order carries their name (5 ms)
Environment: default | Total: 1 | Passed: 1 | Not selected: 3 | Duration: 300 ms
```

The scenarios the expression leaves out are **not selected**: they are not listed, and the last line counts them. Add `--verbose` to see each one.

## Leave scenarios out

Most tags do nothing by themselves. `@skip` is the exception: a scenario, rule or feature that carries it is not run, and the report says it was skipped. Say the terrace closes for the winter:

```gherkin title="src/features/terrace-winter.feature" file=examples/cafe-guide/integration/drafts/terrace-winter.feature
Feature: The terrace in winter

  @skip
  Scenario: A customer orders outside
    When a customer orders a latte
    Then the café accepts the order

  Scenario: A customer orders inside
    When a customer orders a latte
    Then the café accepts the order
```

```bash
pnpm exec autometa run --standalone src/features/terrace-winter.feature
```

```text title="Output" output=run-skip
Feature: The terrace in winter
  ○ Scenario: A customer orders outside (skipped: skip-tag)
  ✓ Scenario: A customer orders inside (5 ms)
Environment: default | Total: 2 | Passed: 1 | Skipped: 1 | Duration: 300 ms
```

The skipped scenario stays in the report, so nobody forgets that it is switched off. `test.skipTag` in the config names another tag for this, or none. To leave a tag out of every run without listing it, use `test.exclude`: [Choose and exclude scenarios with tags](../../how-to/running/tag-filters.md) shows both. Delete `terrace-winter.feature` afterwards.

## What you have now

- A group hook that seeds a slot, and a tagged hook that changes it for some scenarios.
- Root hooks that check the café and log each scenario.
- A way to run part of the suite by tag.
- The files `src/features/orders/customers.feature` and `src/steps/hooks.steps.ts`, and two hooks in `src/glue/orders/orders.steps.ts`.

## Next

[HTTP steps without step code](./http-steps-without-step-code.md) adds a module whose steps are a mapping.
