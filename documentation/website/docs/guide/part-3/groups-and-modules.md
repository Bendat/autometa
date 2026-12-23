---
title: "Groups and modules"
sidebar_label: "10 Groups and modules"
description: "Give each area of the suite a group of its own, found from its folder, add a module, and point one group at a second service."
slug: /guide/groups-and-modules
---

# Groups and modules

By the end of this chapter the suite has two more areas, orders and loyalty, each with its own steps and state and found from its folder, and the loyalty area calls a second service with a key of its own.

## Why the suite needs areas

Everything so far sits on the root, where every feature sees every step. As a suite grows, the words of one area should not turn up in another, and an area needs an environment and clients of its own. A **group** is a node under the root for one area, and a **module** is a node under a group. A node sees its own steps, state and fixtures and those of every node above it.

A group is an area of the system, not a kind of test. To test the same areas in more than one way, see [Run several kinds of test from one project](../../how-to/running/test-kinds.md).

## Features, glue and lib

Three folders under `src` hold a group between them:

- `features/` is the specification: a folder for each group, and inside it a folder for each module. It reads as an index of what the café does.
- `glue/` mirrors it: each node, and its steps.
- `lib/` holds the classes the glue calls. It has no Gherkin words and declares no nodes, so you can use what is in it without a suite.

This is what the chapter adds to them:

```text title="The folders, with the two groups" output=tree-groups
src/features/
├── loyalty/
│   └── loyalty.feature
├── orders/
│   ├── takeaway/
│   │   └── takeaway.feature
│   └── orders.feature
├── board.feature
├── collecting.feature
├── environment.feature
├── matching.feature
├── menu.feature
├── opening.feature
├── ordering.feature
├── payment.feature
├── published-menu.feature
└── tabs.feature
src/glue/
├── loyalty/
│   ├── loyalty.steps.ts
│   └── node.ts
└── orders/
    ├── takeaway/
    │   ├── node.ts
    │   └── takeaway.steps.ts
    ├── node.ts
    └── orders.steps.ts
src/lib/
└── loyalty/
    └── loyalty-cards.ts
```

The root stays where you put it: `src/suite.ts`, `src/steps/`, and the feature files that sit directly in `src/features/`.

## Let the folders declare the groups

The config has to load the node and step files under `glue/`, so add the two `glue` patterns to `roots.steps`:

```ts title="autometa.config.ts" file=examples/cafe-guide/autometa.config.ts region=config-roots
roots: {
  features: ["src/features"],
  steps: ["src/suite.ts", "src/steps/**/*.ts", "src/glue/**/node.ts", "src/glue/**/*.steps.ts"],
},
```

Then add `modules`, beside `roots`:

```ts title="autometa.config.ts" file=examples/cafe-guide/autometa.config.ts region=config-groups
modules: {
  stepScoping: "scoped",
  // Each folder of src/features is a group, and each folder inside one is a module: orders, with counter and takeaway,
  // and loyalty. A feature that sits directly in src/features is the root's.
  discover: "src/features",
},
```

`discover` reads the folders, so a new area is a new folder and the config does not change. Each folder of `src/features` that holds a feature is a group, and each folder inside one is a module. `stepScoping: "scoped"` gives a feature the steps of the root, of its group and of its module, and never those of a neighbour.

A step file imports its node through an alias, so that it does not count `../` segments. Add it to `package.json`:

```json title="package.json" file=examples/cafe-guide/integration/drafts/imports.json
{
  "imports": {
    "#groups/*": "./src/glue/*/node.ts"
  }
}
```

## The orders group

A group is declared on the root, by the name of its folder. That name is how a feature in `src/features/orders/` finds this node.

```ts title="src/glue/orders/node.ts" file=examples/cafe-guide/src/glue/orders/node.ts region=orders-node
/**
 * The `orders` group: the folder `orders` under `src/features`, which `modules.discover` in the config finds. It sees
 * everything the root declares, and adds a slot of its own: `customer`, seen by every module below the group.
 */
export const orders = root.group("orders", {
  state: { customer: slot<string>() },
});
export const { Given, When, Then, Before } = orders;
```

The node declares what is the group's own, here a slot for the customer, and exports the functions its step files use. It imports `root` from `../../suite` and `slot` from `@autometa/autometa`.

```ts title="src/glue/orders/orders.steps.ts" file=examples/cafe-guide/src/glue/orders/orders.steps.ts region=orders-steps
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

The steps use `state.customer`, the group's slot, beside `state.order`, `{drink}` and `http`, which the root declares. A group does not declare them again. The file imports `OrderReply` from `../../suite`, and `Given`, `When` and `Then` from `#groups/orders`.

```gherkin title="src/features/orders/orders.feature" file=examples/cafe-guide/src/features/orders/orders.feature
Feature: Orders for a customer

  Scenario: A customer orders two lattes
    Given the customer is Sam
    When the customer orders 2 latte
    Then the bill is 8
    And the order is in the name of "Sam"
```

## A module

Takeaway orders are one part of what the orders area does, with a phrase no other part needs. A module is declared on its group, and its folder sits inside the group's.

```ts title="src/glue/orders/takeaway/node.ts" file=examples/cafe-guide/src/glue/orders/takeaway/node.ts region=takeaway-node
import { orders } from "../node";

/** `orders/takeaway`: a module of the `orders` group. It sees what the group sees, and what it declares is its own. */
export const takeaway = orders.module("takeaway", {});
export const { Then } = takeaway;
```

```ts title="src/glue/orders/takeaway/takeaway.steps.ts" file=examples/cafe-guide/src/glue/orders/takeaway/takeaway.steps.ts region=takeaway-steps
import { Then } from "#groups/orders/takeaway";

Then("the cup reads {string}", (label: string, { state, ensure }) => {
  ensure(`${state.order.data.customer}: ${state.order.data.drink}`).toBe(label);
});
```

```gherkin title="src/features/orders/takeaway/takeaway.feature" file=examples/cafe-guide/src/features/orders/takeaway/takeaway.feature
Feature: Takeaway orders

  Scenario: A takeaway cup names the customer and the drink
    Given the customer is Maya
    When the customer orders 1 latte
    Then the cup reads "Maya: latte"
```

The scenario uses the group's two phrases and the module's one. A feature in `orders/` itself cannot use "the cup reads": the phrase belongs to the module below it.

## A group for a second service

The loyalty service is a different service, at its own address, behind its own key. Its group says so, and nothing outside the group changes.

```ts title="src/glue/loyalty/node.ts" file=examples/cafe-guide/src/glue/loyalty/node.ts region=loyalty-node
/**
 * The `loyalty` group talks to the loyalty service and needs its key. The root declares the key optional; here it becomes
 * required. When a profile has no key, `requires` keeps every scenario of the group from running, and each is reported as
 * pending with the reason.
 */
export const loyalty = root.group("loyalty", {
  env: (parent) => ({ CAFE_LOYALTY_KEY: parent.CAFE_LOYALTY_KEY.required() }),
  requires: ["CAFE_LOYALTY_KEY"],
  state: { card: slot<LoyaltyCard>() },
  fixtures({ fixture, layers, override }) {
    return layers(
      {
        // Every call in the group goes to the loyalty service. The client is derived from the root's, so it records and masks
        // as that one does. The café's `api-key` belongs to the café's address and is not sent to this one, so the loyalty key
        // is given here, with the address it belongs to. The café's OpenAPI document does not describe this service.
        http: override(({ http, env, app }) =>
          http
            .with({ baseUrl: env.LOYALTY_URL ?? app.cafe.loyaltyUrl, headers: { "x-loyalty-key": env.CAFE_LOYALTY_KEY } })
            .withSpec(null)
        ),
      },
      { cards: fixture(({ http }) => new LoyaltyCards(http)) }
    );
  },
});
export const { Given, When, Then } = loyalty;
```

The node imports `LoyaltyCards` and its `LoyaltyCard` type from `../../lib/loyalty/loyalty-cards`, a class shown below. The root declared `CAFE_LOYALTY_KEY` as optional. The group makes it required, and `requires` keeps the group's scenarios from running on a machine that has no key.

`override` replaces a fixture the node inherits, so `http` in this group is the loyalty client, derived from the root's with `with`. A client's credentials belong to its base URL. The loyalty service is at another origin (here, another port), so the café's `api-key` is not sent to it. Its own key is given in the same `with` as its address, and is sent. [Credentials and other origins](../../reference/api/http-client.md#credentials-and-other-origins) says what counts as a credential, and how to send one elsewhere on purpose.

The second layer adds `cards`, which reads the group's `http`. What it builds is an ordinary class, in `lib/`:

```ts title="src/lib/loyalty/loyalty-cards.ts" file=examples/cafe-guide/src/lib/loyalty/loyalty-cards.ts region=loyalty-cards
import type { HTTP } from "@autometa/autometa";

/** What the loyalty service answers to `GET /cards/<holder>`. */
export interface LoyaltyCard {
  readonly holder: string;
  readonly stamps: number;
}

/** The loyalty service's cards. It is given its client, so it says nothing about where the service is or who may call it. */
export class LoyaltyCards {
  constructor(private readonly http: HTTP) {}

  async cardOf(holder: string): Promise<LoyaltyCard> {
    return (await this.http.route("cards", holder).returns<LoyaltyCard>().get()).data;
  }
}
```

The class is given its client, and the node does the wiring. The steps say what they want from it and what they expect.

```ts title="src/glue/loyalty/loyalty.steps.ts" file=examples/cafe-guide/src/glue/loyalty/loyalty.steps.ts region=loyalty-steps
import { Then, When } from "#groups/loyalty";

When("I look up the card of {word}", async (holder: string, { app, state }) => {
  state.card = await app.cards.cardOf(holder);
});

Then("the card shows {int} stamps for {word}", (stamps: number, holder: string, { state, ensure }) => {
  ensure(state.card).toEqual({ holder, stamps });
});
```

```gherkin title="src/features/loyalty/loyalty.feature" file=examples/cafe-guide/src/features/loyalty/loyalty.feature
Feature: Loyalty cards

  Scenario: A customer's card shows her stamps
    When I look up the card of Maya
    Then the card shows 4 stamps for Maya
```

This is what the report holds for the call the scenario makes. The loyalty key is there, masked, and the café's is not:

```text title="The call, as the report shows it" output=capture-loyalty
GET http://127.0.0.1:41873/cards/Maya
> x-loyalty-key: ‹CAFE_LOYALTY_KEY›

200 OK (5 ms)
< connection: keep-alive
< content-type: application/json
< date: Mon, 14 Dec 2026 12:00:00 GMT
< keep-alive: timeout=5
< transfer-encoding: chunked

{"holder":"Maya","stamps":4}
```

## Run it

Ask what the folders declared:

```bash
pnpm exec autometa list --groups --modules
```

```text title="Output" output=list-groups
Profile: default

Groups:
  loyalty  1 feature, 1 scenario
  orders  2 features, 2 scenarios

Modules:
  orders/takeaway  1 feature, 1 scenario

Outside any group: 11 features, 14 scenarios
```

Then run the two groups. `-g` selects a group with its modules, and `-m takeaway` would select the one module.

```bash
pnpm exec autometa run --standalone -g orders -g loyalty
```

```text title="Output" output=run-groups
Feature: Loyalty cards
  ✓ Scenario: A customer's card shows her stamps (5 ms)
Feature: Orders for a customer
  ✓ Scenario: A customer orders two lattes (5 ms)
Feature: Takeaway orders
  ✓ Scenario: A takeaway cup names the customer and the drink (5 ms)
Environment: default | Total: 3 | Passed: 3 | Duration: 300 ms
```

## What you have now

- A `features/` folder that reads as an index of the café, with `glue/` mirroring it and `lib/` behind it.
- Two groups and a module, found from their folders.
- A group with its own client, its own key and a required variable.
- The files under `src/features/orders/`, `src/features/loyalty/`, `src/glue/` and `src/lib/`, the alias in `package.json`, and `modules` in the config.

## Next

[Hooks and tags](./hooks-and-tags.md) runs code around scenarios, and chooses which scenarios run.
