---
title: "Assert with ensure"
sidebar_label: "9 Assert with ensure"
description: "Check values with ensure, match a list against matcher values with is, write a matcher of your own, and read a failure and its diff."
slug: /guide/assert-with-ensure
---

# Assert with ensure

By the end of this chapter the café has matchers of its own, `toBeOnTheMenu` and `toBeAQueuedOrderFor`, its scenarios use them through `ensure` and `is`, and you can read what a failed assertion prints.

## ensure

`ensure(value)` is how a step says what it expects. It is on every step's world, and it reads like a sentence: `ensure(menu.status).toBe(200)`, `ensure(menu.data).toHaveLength(3)`. When the expectation does not hold, the step fails with a message that shows what was expected and what was received. A step that makes several assertions stops at the first that fails, unless you ask `ensure` to collect them.

`ensure` has the usual matchers: equality (`toBe`, `toEqual`), size (`toHaveLength`), truthiness, strings, numbers, and `not` to flip any of them. You have used `toBe`, `toHaveLength` and `toHaveStatus` already, in chapters 3, 4, 7 and 8. [Assertions](../../reference/api/assertions.md) lists every matcher.

## A matcher of your own

The café knows what is on its menu, and the same question comes up in more than one step: is this a drink we sell? A matcher gives the question a name. `defineMatcher` makes one from a check that returns whether it passed.

```ts title="src/suite.ts" file=examples/cafe-guide/src/suite.ts region=matcher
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
```

`subject` is what a failure calls the value, in place of `value`. `message` says why, and receives `negated` for `ensure(x).not`. `actual` is what the failure shows as received.

Give it to the root with `assertions: { matchers: { toBeOnTheMenu } }` in `defineSuite`, and it is on `ensure` in every step of the tree: `ensure(name).toBeOnTheMenu()`. A matcher declared on a node is seen by that node and the nodes below it, the same rule as a step.

## A matcher for the business

A step that places an order asks two things of the answer: the café accepted it, and the order is waiting to be made. A domain matcher composes the checks behind the built-in matchers, `httpChecks` and `assertionChecks`, so it says one thing in the business's words and fails as `toHaveStatus` and `toMatchObject` do.

```ts title="src/suite.ts" file=examples/cafe-guide/src/suite.ts region=domain-matcher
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
```

[Compose a domain matcher](../../how-to/assertions/domain-matchers.md) has more of them.

<details>
<summary><code>src/suite.ts</code> at the end of this chapter</summary>

```ts title="src/suite.ts" file=examples/cafe-guide/integration/stages/matchers/src/suite.ts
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

export const { Given, When, Then, tableOf, docStringOf } = root;
```

</details>

## Use them in a step

```gherkin title="src/features/matching.feature" file=examples/cafe-guide/src/features/matching.feature
Feature: The menu matches what the café sells

  Scenario: Every drink on the menu is one the café sells
    Then every drink on the café's menu is one it sells

  Scenario: An order for a drink on the menu is queued
    When a customer orders a cortado
    Then a cortado is queued to be made
```

```ts title="src/steps/matching.steps.ts" file=examples/cafe-guide/src/steps/matching.steps.ts
import { Then } from "../suite";

// `pluck` takes the drink of each item, and `toSatisfyAll` asks the matcher of every one, however long the menu is.
Then("every drink on the café's menu is one it sells", async ({ http, ensure, is }) => {
  const menu = await http.route("menu").returns<{ drink: string; price: number }[]>().get();
  ensure(menu.data).pluck("drink").toSatisfyAll(is.toBeOnTheMenu());
});

// The domain matcher says the order in one line. `is` holds the matchers as values, for a field inside an object.
Then("a {drink} is queued to be made", (name, { state, ensure, is }) => {
  ensure(state.order).toBeAQueuedOrderFor(name);
  ensure(state.order.data).toMatchObject({ drink: is.toBeOnTheMenu(), total: is.any(Number) });
});
```

The first step takes the drink of every item on the menu with `pluck`, and `toSatisfyAll` puts the question to each, so a drink added to the menu is checked without a change. The second step asks its one business question, and then shows `is`: `is` holds the same matchers as values, for the expected side of a comparison. `toMatchObject` compares the fields it lists, and `is.toBeOnTheMenu()` there means "anything the café sells goes here".

## Run it

```bash
pnpm exec autometa run --standalone src/features/matching.feature
```

```text title="Output" output=run-matching
Feature: The menu matches what the café sells
  ✓ Scenario: Every drink on the menu is one the café sells (5 ms)
  ✓ Scenario: An order for a drink on the menu is queued (5 ms)
Environment: default | Total: 2 | Passed: 2 | Duration: 300 ms
```

## Read a failure

An assertion that fails is the most useful thing a suite prints, so it is worth reading once while nothing is wrong. Add a feature that asks for one drink too many.

```gherkin title="src/features/five-drinks.feature" file=examples/cafe-guide/integration/drafts/five-drinks.feature
Feature: The published menu, with a count that does not add up

  Scenario: The café publishes its menu
    Then the café's menu lists 4 drinks
```

```bash
pnpm exec autometa run --standalone src/features/five-drinks.feature
```

```text title="Output" output=run-five-drinks
Feature: The published menu, with a count that does not add up
  ✗ Scenario: The café publishes its menu (5 ms)
    ✗ Then the café's menu lists 4 drinks  src/features/five-drinks.feature:4
        attached GET /menu 200 (text/plain, 389 B)

        EnsureError: ensure(received).toHaveLength(expected)
        Length does not match expectation

        Expected: 4
        Received: 3

        src/steps/menu.steps.ts:40:21
          38 |   const menu = await http.route("menu").returns<{ drink: string; price: number }[]>().get();
          39 |   ensure(menu).toHaveStatus(200);
        > 40 |   ensure(menu.data).toHaveLength(count);
             |                     ^
          41 | });
        4 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
Environment: default | Total: 1 | Failed: 1 | Duration: 300 ms
```

From the top: the scenario and the step that failed, with the line of the feature it is on. The `attached` line is the call the step made, which the report holds in full (chapter 7). Then the assertion: which one failed, what it expected and what it received. Last, the line of your step that asked, with the lines around it and a caret under the call that failed. The frames of Autometa's own code are hidden, and the line says how many. Delete the feature when you have read it.

## What you have now

- `ensure` and its matchers, and what a failure prints.
- Two matchers of your own, declared once on the root, available as `ensure(...)` and as `is`.
- The files `src/features/matching.feature` and `src/steps/matching.steps.ts`.

The suite is a working one: features, steps in business language, a typed environment, fixtures, a client, state and matchers, all on the root. Part 3 gives it more areas to test, and the structure to hold them.

## Next

[Groups and modules](../part-3/groups-and-modules.md) starts part 3.
