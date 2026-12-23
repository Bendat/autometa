---
title: "Monorepos: groups, modules and isolated worlds"
sidebar_label: "Structure a project with groups and modules"
description: "Lay out a project with several apps or APIs as groups and modules with isolated worlds."
slug: /how-to/project/monorepos
---

# Monorepos: groups, modules and isolated worlds

A suite tree is built for projects with more than one thing under test. It lets you:

- Keep a shared baseline at the root: common steps, hooks, parameter types and matchers.
- Give each "thing under test" (an app, an API, a bounded context) a **group** with its own state, fixtures, environment variables and steps, isolated from the other groups.
- Split a group into **modules** for areas that need a vocabulary of their own.
- Run only a subset via the CLI (`-g/--group` and `-m/--module`).
- List the groups and modules for CI with [`autometa list`](../../reference/technical/cli.md#autometa-list), so a pipeline builds one job per group straight from the config.
- Check that every step resolves in the group it is used in, and find steps defined in the wrong place, with [`autometa steps`](../../reference/technical/cli.md#autometa-steps) ([guide](../checking/check-your-steps.md)).

A group or a module is a node of the tree, and the tree has the same shape as your folders. The finished project of [Write a project as a suite tree](../../guide/suite-tree.md) is [`examples/suite-tree-cafe`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe): a root, a group `api` with five modules, and a group `loyalty` with one.

## 1) Choose your layout

### Monolithic (one root)

- Everything hangs off the root: one set of steps, one `state`, one set of fixtures.
- Simplest setup; good for one API or app.

### App-based (a group per app or API)

- One group per app: `root.group("shop")`, `root.group("backoffice")`.
- Each group declares its own state, fixtures, environment variables and matchers. A group sees the root's, and no other group's.
- Great for Nx and Nest monorepos where each app is a separate API.

### Use-case based (modules within a group)

- Keep one group per app, then split features and steps into modules like `orders` and `reports`.
- With `modules.stepScoping: "scoped"` a feature only "sees" the steps of the root, its group and its own module, so each module has an isolated vocabulary.
- Great when one app has many bounded contexts.

## 2) Isolate state and fixtures with `group(...)`

Start with a root that holds what everyone shares. Here the root declares two state slots and the steps and hooks every group inherits:

```ts title="src/suite.ts"
import { defineSuite, slot } from "@autometa/autometa";

export const root = defineSuite({
  // What ran in this scenario, in order. Every scenario starts with it empty.
  state: { lifecycle: slot<string[]>(), session: slot<string>() },
});
export const { Given, Then, Before, After, state } = root;

/** Adds to what ran in this scenario. The node's handles find the running scenario, so any hook can call it. */
export const record = (entry: string): void => {
  const lifecycle = state.lifecycle;
  lifecycle.set([...(lifecycle.has() ? lifecycle.get() : []), entry]);
};

Before(() => {
  record("root:before");
});

After(({ log }) => {
  log("root:after");
});

Given("I am signed in as {string}", (user: string, { state }) => {
  state.session = `generic-session-for-${user}`;
});

Then("the hooks so far were {string}", (expected: string, { state, ensure }) => {
  ensure(state.lifecycle.join(", ")).toBe(expected);
});
```

Create one node per group (app), and one per module. A group declares what is its own, and a node file exports the functions its step files use:

```ts title="src/groups/shop/node.ts"
import { slot } from "@autometa/autometa";
import { root } from "../../suite";

export const shop = root.group("shop", {
  state: { cart: slot<string[]>() },
});
export const { Given, When, Then, Before, After } = shop;
```

```ts title="src/groups/shop/checkout/node.ts"
import { shop } from "../node";

export const checkout = shop.module("checkout", {});
export const { Then } = checkout;
```

The config lists every node and step file, and says where each group's folder is. [The guide](../../guide/part-1/install-and-run.md) shows the parts of a config:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["src/features", "src/groups"], // features of the root, and the groups' own
      steps: ["src/suite.ts", "src/groups/**/node.ts", "src/groups/**/*.steps.ts"],
    },
    modules: {
      stepScoping: "scoped",
      groups: {
        shop: { root: "src/groups/shop", modules: ["checkout"] },
        backoffice: { root: "src/groups/backoffice", modules: ["reports"] },
      },
    },
  },
});
```

A feature is **placed by its folder**: `src/groups/shop/checkout/checkout.feature` runs on the node `shop/checkout`. The tree loads every node file, and each feature runs with the steps, hooks, state and fixtures of its own node and the nodes above it.

### Shared steps and hooks are inherited

A node sees its own steps and hooks and those of every node above it, so what you register on the root is available to every group and module, with no installer function. The `shop` group below inherits the root's steps and hooks, overrides one step, and adds its own:

```ts title="src/groups/shop/shop.steps.ts"
import { record } from "../../suite";
import { After, Before, Given, Then, When } from "#groups/shop";

// Default order, the same as the root's hook: the root's runs first.
Before(({ state }) => {
  record("shop:before");
  state.cart = [];
});

After(({ log }) => {
  log("shop:after");
});

// Same text as the root's step: in shop features this one wins.
Given("I am signed in as {string}", (user: string, { state }) => {
  state.session = `shop-session-for-${user}`;
});

When("I add {string} to my cart", (item: string, { state }) => {
  state.cart = [...state.cart, item];
});

Then("I am using a shop session for {string}", (user: string, { state, ensure }) => {
  ensure(state.session).toBe(`shop-session-for-${user}`);
});
```

```ts title="src/groups/backoffice/backoffice.steps.ts"
import { record } from "../../suite";
import { After, Before, Then } from "#groups/backoffice";

// order 1 is lower than the root hook's default 5, so this runs BEFORE the root's Before hook.
Before({ order: 1 }, () => {
  record("backoffice:before");
});

After(({ log }) => {
  log("backoffice:after");
});

Then("I am using the generic session for {string}", (user: string, { state, ensure }) => {
  ensure(state.session).toBe(`generic-session-for-${user}`);
});
```

The features use the root's steps and each group's own:

```gherkin title="src/groups/shop/checkout/checkout.feature"
Feature: Checkout

  Scenario: Shop sign-in overrides the root step
    Given I am signed in as "ada"
    When I add "flat white" to my cart
    Then I am using a shop session for "ada"
    And the hooks so far were "root:before, shop:before"
```

```gherkin title="src/groups/backoffice/reports/reports.feature"
Feature: Reports

  Scenario: Backoffice uses the inherited root step
    Given I am signed in as "grace"
    Then I am using the generic session for "grace"
    And the hooks so far were "backoffice:before, root:before"
```

What each node sees:

| | Root | `shop` group and `shop/checkout` | `backoffice` group and `backoffice/reports` |
| --- | --- | --- | --- |
| `Given I am signed in as {string}` | root definition | **shop definition** (overrides the root one) | root definition (inherited) |
| `Then the hooks so far were {string}` | yes | yes (inherited) | yes (inherited) |
| `When I add {string} to my cart` | no | yes | no: [AM2103](../../reference/technical/error-codes.md#am2103) |
| `Then I am using a shop session for {string}` | no | yes | no |
| `Then I am using the generic session for {string}` | no | no | yes |
| `Before` hooks that run, in order | `root:before` | `root:before`, `shop:before` | `backoffice:before`, `root:before` |
| `After` hooks that run, in order | root | shop, then root | backoffice, then root |

Reading the hook order:

- **Equal `order`: the root first, for `Before`.** The shop hook and the root hook both have the default order `5`, so the inherited root hook runs first.
- **Explicit `order` wins over inheritance.** The backoffice `Before` sets `order: 1`, so it runs before the root hook. `Before` hooks run lowest order first.
- **`After` hooks end in the reverse.** With equal `order`, a group's `After` hook runs before the root's. `After` hooks run highest order first, so `After({ order: 10 }, ...)` runs before a hook with a lower order, and a group's `After` hook with `order: 1` runs after the root's, whose order is `5`.
- **Each hook runs once per scenario**, wherever it is declared.

Overriding:

- **Steps** are overridden by writing the same expression text on a node below. The nearest node's definition is matched first, so the first match is the group's. Other groups keep the root's definition.
- **Hooks** cannot be replaced by a group: an inherited hook always runs. Use `order` to place a group's hooks around it, or give the root hook `tags` so it only runs where it is wanted.
- **Group-local steps stay in their group.** Using a `shop` step in a `backoffice` feature fails that step with [AM2103](../../reference/technical/error-codes.md#am2103), which names the definition, its node and its file and line. `autometa steps` reports it before anything runs, in the same words:

  ```text
  AM2103: "When I add "tea" to my cart" (src/groups/backoffice/reports/orders.feature:6) is defined, but not where a feature on "backoffice/reports" can see it:
    - When "I add {string} to my cart" on "shop" (src/groups/shop/cart.steps.ts:8)
  Move the definition up to a node this feature's node is under, or put the feature under the node that defines it.
  ```

  A step that no definition matches anywhere fails with [AM2101](../../reference/technical/error-codes.md#am2101) instead.

### Group fixtures, environment and matchers

A group isolates more than steps. What a group declares, its modules below it see and its siblings do not:

- **Fixtures.** A group adds a fixture of its own (`fixtures() { return { loyaltyApi: ... } }`), or replaces one it inherits with `override`, so a group can talk to another service while the rest of the project keeps the root's client. See [A group with another base URL](../../guide/suite-tree.md#a-group-with-another-base-url).
- **Environment.** A group refines the root's variables or adds its own, and can require a variable the root leaves optional. A node that `requires` a variable the profile does not set has its scenarios left pending, with the reason, instead of failing in the middle. See [Refine a key in a group](../../guide/suite-tree.md#refine-a-key-in-a-group).
- **Matchers and parameter types.** A matcher or a parameter type declared on a group is visible on that group and below, and a name cannot be declared again below it, so the vocabulary stays unambiguous. See [Your own matchers](../assertions/assertion-plugins.md).
- **State.** A group's slots are seen by its modules. Two sibling groups may use one slot name for different slots.

Each scenario still gets a fresh state, and the fixtures built for it, in the root and in every group.

## 3) Add modules for targeted runs (and scoped steps)

A module is declared with `group.module(name, {})`, and listed under its group in `modules.groups`. That is all `-g` and `-m` need to find a group's or a module's features:

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    roots: {
      features: ["src/features", "src/groups"],
      steps: ["src/suite.ts", "src/groups/**/node.ts", "src/groups/**/*.steps.ts"],
    },
    modules: {
      stepScoping: "scoped",
      groups: {
        backoffice: { root: "src/groups/backoffice", modules: ["reports", "orders"] },
      },
    },
  },
});
```

With this shape, Autometa can:

- Run, check or list one group or module from the CLI (`-g/-m`).
- Scope step visibility by file location when `stepScoping: "scoped"`.

`modules.relativeRoots` is optional. Add it only if you want `-g/-m` to expand fixed folder patterns under each selected module (for example `relativeRoots: { features: ["**/*.feature"], steps: ["**/*.steps.ts"] }`) instead of using the features the tree places on each node.

A group or module the tree declares and `modules.groups` does not list is [AM2504](../../reference/technical/error-codes.md#am2504). A module can hold submodules, to any depth the config declares (see [the suite tree API](../../reference/api/suite-tree-api.md)).

### Let the folders declare the groups

When every group is a folder under `src/groups` and every module a folder under its group, the config repeats what the folders already say. `modules.discover` reads them instead:

```text title="Folders"
src/groups/
  backoffice/
    node.ts
    reports/
      node.ts
      reports.feature
    orders/
      node.ts
      orders.feature
      cancellations/
        node.ts
        cancellations.feature
  shop/
    node.ts
    shop.feature
```

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    roots: {
      features: ["src/features", "src/groups"],
      steps: ["src/suite.ts", "src/groups/**/node.ts", "src/groups/**/*.steps.ts"],
    },
    modules: {
      stepScoping: "scoped",
      discover: "src/groups",
    },
  },
});
```

This declares the groups `backoffice` (with the modules `orders`, with its submodule `cancellations`, and `reports`) and `shop`. Add a folder with a feature or a `node.ts` in it, and it is a group or a module on the next run, with no config change. A group the tree declares in a folder that `discover` does not cover is still [AM2504](../../reference/technical/error-codes.md#am2504).

A folder is a group or a module only when a feature or a step file (`node.ts`, `*.steps.ts`) is somewhere under it, so a `payloads` folder of JSON or a folder of helpers is not one. Folders that start with `.` or `_` are skipped.

Write a group under `modules.groups` as well when it needs something the folders do not say. A written group with the same name, or the same root, wins over the discovered one:

```ts title="autometa.config.ts"
modules: {
  stepScoping: "scoped",
  discover: "src/groups",
  groups: {
    // Keep the module discovery of `backoffice`, and add one the folders do not show yet.
    backoffice: { root: "src/groups/backoffice", modules: ["audits"] },
    // `shop` has no modules, even if folders appear in it.
    shop: { root: "src/groups/shop", modules: [] },
  },
},
```

[Configuration](../../reference/technical/configuration.md#discover-groups-and-modules-from-folders) states which folders count and how written modules merge with discovered ones. To check what was found, run `pnpm exec autometa list --groups --modules`: it prints the groups and modules the config resolves to, discovered or written, with their features and scenarios.

### Give groups and modules display titles

A group is named by its folder, and `pos-orders` on a report reads like a slug. A **title** changes what people see and leaves the name alone: `-g`, `-m`, tags and the run history still use `pos-orders`.

Title a group you write under `modules.groups` with `title`, and a module you write as an object with `title`. A discovered group, or a module written as a bare name, is titled under `modules.titles`, keyed by id:

```ts title="autometa.config.ts"
modules: {
  discover: "src/groups",
  titles: {
    "pos-orders": "POS Orders",          // a discovered group
    "pos-orders/receipts": "Receipts",       // a discovered module
  },
  groups: {
    loyalty: { root: "src/groups/loyalty", title: "Loyalty points", modules: [{ name: "tiers", title: "Tiers" }] },
  },
},
```

The report's tree and pages show `POS Orders`. `autometa list` shows `POS Orders (pos-orders)`, so the name you pass to `-g` is still on screen, and `autometa steps` names the node the same way. A key in `modules.titles` that names no group or module is [AM1026](../../reference/technical/error-codes.md#am1026). The rules and every field are in [Display titles for groups and modules](../../reference/technical/configuration.md#display-titles-for-groups-and-modules).

## 4) What the config and the tree must agree on

The tree and the config describe the same nodes. The tree says what each node declares. The config says which files to import, and where each group's folder is.

- Each `node.ts` and each `*.steps.ts` must be matched by `roots.steps`, or its steps never register.
- Each group's `root` folder and its `modules` must be the ones the tree declares.

## 5) Scoping hoisted features into a module

A feature file in `src/features`, with no tag, is a feature of the root. If a feature file lives outside the folder of the node it should run on (“hoisted”), you can still place it by tag:

```gherkin
@scope(backoffice:reports)
Feature: ...
```

That matches the tag parser used by the CLI (`@scope:<...>`, `@scope=<...>`, or `@scope(<...>)`).

### Hoisted feature scoping modes

By default, hoisted features **must** declare scope via `@scope(...)`. You can configure this:

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    modules: {
      hoistedFeatures: {
        // "tag" (default): hoisted features need @scope(...)
        // "directory": infer group/module from the feature's directory under roots.features
        scope: "tag",
        // When true (default), error if inference doesn't match a declared group/module
        strict: true,
      },
    },
  },
});
```

Note: `@scope(<group>)` assigns the feature to a group, but it does **not** intentionally “downgrade” a feature that already lives under a module directory (path-based module inference still applies).

## 6) CLI workflow

See `Reference → CLI` for full syntax, but the common monorepo flows are:

```bash
# Run everything in a group (often "an app")
autometa run -g backoffice

# Run one module in a group
autometa run -g backoffice -m reports

# A module by its id, group and module
autometa run -m backoffice:reports

# The same filters check a part of the project without running it
autometa steps -g backoffice
autometa verify -g backoffice -m reports
```

`-g` and `-m` work from `modules.groups` alone; `modules.relativeRoots` is not needed. If you also pass explicit feature patterns, note that `-g/-m` affects module and step loading but does not automatically rewrite your patterns.

To build one CI job per group from the config, `autometa list` prints each group and module with the number of features and scenarios, and the command to run it:

```text
$ autometa list
Profile: default

Groups:
  backoffice  1 feature, 1 scenario
  shop  1 feature, 1 scenario

Modules:
  backoffice/reports  1 feature, 1 scenario
  shop/checkout  1 feature, 1 scenario
```
