---
title: "From scratch: build an Autometa test suite"
sidebar_label: "From scratch"
description: "Build a small Autometa suite from an empty folder: a root, a group, a module and a feature for each."
slug: /guide/from-scratch
---

import Tabs from "@theme/Tabs";
import TabItem from "@theme/TabItem";

# From scratch: build an Autometa test suite

This guide builds the smallest project that has `.feature` files and step definitions, then adds a group and a module to it and runs it. A project is a **suite tree**: a root, groups under it and modules under a group. For complete, runnable references, see [`examples/suite-tree-cafe`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe), the finished project of [Write a project as a suite tree](./suite-tree.md), and the other guides in this section.

The code below is a small café: a till that prices drinks. Every snippet here was run on all four hosts (the standalone runtime, Vitest, Jest and Playwright), so you can type it in and expect it to pass.

## 1) Pick a project shape (flat vs groups)

Autometa supports a single "flat" suite, where everything hangs off the root, and a **groups** shape, where each app, API or area of your product gets a group (and, inside it, modules). You can start flat and add groups later: nothing you wrote for the root changes.

<Tabs groupId="project-shape" defaultValue="flat" values={[{label: "Flat", value: "flat"},{label: "Groups", value: "groups"}]}>

<TabItem value="flat">

### Flat (one root)

Good when you have one system under test and want the simplest mental model. Every feature runs on the root and sees every step.

```text title="Suggested layout"
package.json
autometa.config.ts
src/
  suite.ts               the root: defineSuite, its steps and hooks
  till.ts                the code under test (here, a stand-in)
  features/
    ordering.feature
```

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    // "vitest" | "jest" | "playwright"
    runner: "vitest",
    roots: {
      features: ["src/features"],
      steps: ["src/suite.ts"],
    },
  },
});
```

</TabItem>

<TabItem value="groups">

### Groups (a group per app, modules inside it)

Good for monorepos (Nx or Nest workspaces, several APIs or apps) and for any project where one area has a vocabulary of its own. A group's steps, hooks, state and fixtures are seen by the group and its modules, and by no other group.

```text title="Suggested layout"
package.json
autometa.config.ts
src/
  suite.ts                       the root
  till.ts
  features/
    ordering.feature             a feature of the root
  groups/
    counter/
      node.ts                    group "counter"
      counter.steps.ts
      receipts/
        node.ts                  module "counter/receipts"
        receipts.steps.ts
        receipts.feature         a feature of the module: placed by its folder
```

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["src/features", "src/groups"],
      // The root, then every node file, then every step file.
      steps: ["src/suite.ts", "src/groups/**/node.ts", "src/groups/**/*.steps.ts"],
    },
    modules: {
      // A feature sees the steps of its own node, its group and the root, and no others.
      stepScoping: "scoped",
      groups: {
        counter: { root: "src/groups/counter", modules: ["receipts"] },
      },
    },
  },
});
```

A group in `modules.groups` may list no modules (`modules: []`, or leave `modules` out) when its features sit directly under it, as long as `roots` lists the project's features and steps, as it does here. A group or module that the tree declares and the config does not is [AM2504](../reference/technical/error-codes.md#am2504). See [Monorepos](../how-to/project/monorepos.md) for the model in full, including how to run one group or module with `autometa run -g/-m`.

The folders can declare the groups instead of the config: `modules: { discover: "src/groups" }` makes each folder of `src/groups` a group and each folder inside one a module, as `modules.groups` above does for `counter` and `receipts`. [Let the folders declare the groups](../how-to/project/monorepos.md#let-the-folders-declare-the-groups) shows it.

</TabItem>

</Tabs>

## 2) Make the root

Everything starts from `defineSuite`, which returns the root node. You destructure the step and hook functions from it once, and import them wherever steps are written.

```json title="package.json"
{
  "name": "cafe",
  "private": true,
  "type": "module",
  "imports": { "#groups/*": "./src/groups/*/node.ts" }
}
```

The `imports` entry is only for the groups shape: it lets a step file say `import { Given } from "#groups/counter"` instead of counting `../`. A flat project does not need it. It works under Node, Vitest, Jest and Playwright; TypeScript follows it with `"moduleResolution": "Bundler"` (or `node16` or `nodenext`).

```ts title="src/till.ts"
const PRICES: Readonly<Record<string, number>> = { espresso: 3, latte: 4, cortado: 4 };

export const priceOf = (drink: string): number => PRICES[drink] ?? 0;
```

```ts title="src/suite.ts"
import { defineParameterType, defineSuite, slot } from "@autometa/autometa";
import { priceOf } from "./till";

// {drink} in a step's text matches one of these words, and the step receives it as a string.
const drink = defineParameterType({
  name: "drink",
  regexp: /espresso|latte|cortado/,
  transformer: (text: string) => text,
});

export const root = defineSuite({
  parameterTypes: [drink],
  // What a scenario remembers: a slot is a typed place for one value, empty at the start of every scenario.
  state: { total: slot<number>() },
});
export const { Given, When, Then } = root;

When("the customer orders {int} {drink}", (quantity: number, name: string, { state }) => {
  state.total = quantity * priceOf(name);
});

Then("the bill is {int}", (bill: number, { state, ensure }) => {
  ensure(state.total).toBe(bill);
});
```

```gherkin title="src/features/ordering.feature"
Feature: Ordering at the till

  Scenario: A customer orders two lattes
    When the customer orders 2 latte
    Then the bill is 8

  Scenario: A customer orders an espresso
    When the customer orders 1 espresso
    Then the bill is 3
```

Two things to notice:

- A handler gets the step's parameters first and **the world last**. `{int}` becomes `quantity`, `{drink}` becomes `name`, and the world, with `state` and `ensure` in it, is the last argument. A `function` handler also has the world as `this`.
- `state.total = ...` and `state.total` are typed: assigning a string to a `slot<number>()` is a compile error. See [Sharing state between steps](./suite-tree.md#sharing-state-between-steps).

The scenarios say what the café does, in business language. The step code, not the feature, knows about the till.

## 3) Add a group and a module

This part is for the groups shape. A group is a node under the root, and a module is a node under a group. Each has a `node.ts` that declares it, and step files next to it.

```ts title="src/groups/counter/node.ts"
import { slot } from "@autometa/autometa";
import { root } from "../../suite";

export const counter = root.group("counter", {
  state: { customer: slot<string>() },
});
export const { Given, Before } = counter;
```

```ts title="src/groups/counter/counter.steps.ts"
import { Before, Given } from "#groups/counter";

Before(({ state }) => {
  state.customer = "a walk-in customer";
});

Given("the customer is {word}", (name: string, { state }) => {
  state.customer = name;
});
```

```ts title="src/groups/counter/receipts/node.ts"
import { counter } from "../node";

export const receipts = counter.module("receipts", {});
export const { Then } = receipts;
```

```ts title="src/groups/counter/receipts/receipts.steps.ts"
import { Then } from "#groups/counter/receipts";

Then("the receipt is for {string}", (expected: string, { state, ensure }) => {
  ensure(state.customer).toBe(expected);
});
```

```gherkin title="src/groups/counter/receipts/receipts.feature"
Feature: Receipts

  Scenario: A named customer
    Given the customer is Maya
    When the customer orders 2 latte
    Then the receipt is for "Maya"
    And the bill is 8

  Scenario: A walk-in customer
    When the customer orders 1 espresso
    Then the receipt is for "a walk-in customer"
```

A feature is **placed by its folder**: `receipts.feature` sits in `src/groups/counter/receipts/`, so it runs on the node `counter/receipts`. That node sees its own steps, the group's (`the customer is {word}`, and the `Before` hook) and the root's (`the customer orders {int} {drink}`). It does not see a sibling module's. A feature that has to live somewhere else can name its node with a tag on the `Feature` line: `@scope(counter:receipts)`.

## 4) Run the suite

Check the project first. This runs no scenario:

```bash
pnpm exec autometa verify
```

Then run it. The same project runs on any host, and the tabs in [Installation](./installation.md) and [Runners & loaders](../how-to/running/runners.md) show each host's setup.

```bash
pnpm exec autometa run --standalone   # the built-in runtime: nothing else to install
pnpm exec vitest run                  # with the autometa() plugin in vitest.config.ts
pnpm exec jest                        # with @autometa/jest-transformer for .feature files
```

With the groups shape, the standalone runtime prints:

```text
Feature: Ordering at the till
  ✓ Scenario: A customer orders two lattes (5 ms)
  ✓ Scenario: A customer orders an espresso (0.83 ms)
  ✓ Scenario: A named customer (2 ms)
  ✓ Scenario: A walk-in customer (0.61 ms)
Environment: default | Total: 4 | Passed: 4 | Duration: 11 ms
```

## Where to go next

- [Write a project as a suite tree](./suite-tree.md): fixtures, environment variables, the HTTP client and step packs, one small project at a time.
- [Authoring steps, hooks and the world](./authoring.md): everything a step receives, tags, tables and doc strings.
- [Verify your project](../how-to/checking/verify-your-project.md): the checks to run before you push.
