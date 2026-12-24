---
title: "Groups and modules"
sidebar_label: "10 Groups and modules"
description: "Give an area of the suite a group of its own, found from its folder, and add a module to it."
slug: /guide/groups-and-modules
---

# Groups and modules

By the end of this chapter the suite has an area of its own for orders, with its own steps and state, found from its folder, and a module inside it for takeaway orders.

## Why the suite needs areas

Everything so far sits on the root, where every feature sees every step. As a suite grows, the words of one area should not turn up in another, and an area needs an environment and clients of its own. A **group** is a node under the root for one area, and a **module** is a node under a group. A node sees its own steps, state and fixtures and those of every node above it.

A group is an area of the system, not a kind of test. To test the same areas in more than one way, see [Run several kinds of test from one project](../../how-to/running/test-kinds.md).

## Features, glue and lib

Three folders under `src` hold a group between them:

- `features/` is the specification: a folder for each group, and inside it a folder for each module. It reads as an index of what the café does.
- `glue/` mirrors it: each node, and its steps.
- `lib/` holds the classes the glue calls. It has no Gherkin words and declares no nodes, so you can use what is in it without a suite.

This is what the chapter adds to them, beside the `lib/` class chapter 6 made:

```text title="The folders, with the group" output=tree-groups
src/features/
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
└── orders/
    ├── takeaway/
    │   ├── node.ts
    │   └── takeaway.steps.ts
    ├── node.ts
    └── orders.steps.ts
src/lib/
└── tab.ts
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

<details>
<summary><code>autometa.config.ts</code> at the end of this chapter</summary>

```ts title="autometa.config.ts" file=examples/cafe-guide/integration/stages/groups/autometa.config.ts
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

```ts title="src/glue/orders/node.ts" file=examples/cafe-guide/src/glue/orders/node.ts
import { slot } from "@autometa/autometa";
import { root } from "../../suite";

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

```ts title="src/glue/orders/orders.steps.ts" file=examples/cafe-guide/integration/stages/groups/src/glue/orders/orders.steps.ts
import { type OrderReply } from "../../suite";
import { Given, Then, When } from "#groups/orders";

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

```ts title="src/glue/orders/takeaway/node.ts" file=examples/cafe-guide/src/glue/orders/takeaway/node.ts
import { orders } from "../node";

/** `orders/takeaway`: a module of the `orders` group. It sees what the group sees, and what it declares is its own. */
export const takeaway = orders.module("takeaway", {});
export const { Then } = takeaway;
```

```ts title="src/glue/orders/takeaway/takeaway.steps.ts" file=examples/cafe-guide/src/glue/orders/takeaway/takeaway.steps.ts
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

## Run it

Ask what the folders declared:

```bash
pnpm exec autometa list --groups --modules
```

```text title="Output" output=list-groups
Profile: default

Groups:
  orders  2 features, 2 scenarios

Modules:
  orders/takeaway  1 feature, 1 scenario

Outside any group: 11 features, 15 scenarios
```

Then run the group. `-g` selects a group with its modules, and `-m takeaway` would select the one module.

```bash
pnpm exec autometa run --standalone -g orders
```

```text title="Output" output=run-groups
Feature: Orders for a customer
  ✓ Scenario: A customer orders two lattes (5 ms)
Feature: Takeaway orders
  ✓ Scenario: A takeaway cup names the customer and the drink (5 ms)
Environment: default | Total: 2 | Passed: 2 | Duration: 300 ms
```

## What you have now

- A `features/` folder that reads as an index of the café, with `glue/` mirroring it and `lib/` behind it.
- A group and a module, found from their folders.
- The files under `src/features/orders/` and `src/glue/orders/`, the alias in `package.json`, and `modules` in the config.

## Next

[A second service](./a-second-service.md) gives the loyalty area a group of its own.
