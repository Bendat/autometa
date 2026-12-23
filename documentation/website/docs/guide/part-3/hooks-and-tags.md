---
title: "Hooks and tags"
sidebar_label: "11 Hooks and tags"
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

## Hooks for the whole suite

Hooks on the root run for every feature. These three go in a file of their own:

```ts title="src/steps/hooks.steps.ts" file=examples/cafe-guide/src/steps/hooks.steps.ts region=hook-before-all
// Once per worker, before its first scenario: is the café up?
BeforeAll({ name: "the café answers" }, async ({ http, ensure }) => {
  const health = await http.route("health").get();
  ensure(health.status).toBe(200);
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

The file imports `Before`, `After` and `BeforeAll` from `../suite`. `BeforeAll` runs once for each worker, before its first scenario, and reads the same client as the steps. `After` runs whatever the outcome, and knows it as `scenario.status`.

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
        6 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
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
Feature: Orders for a customer
  ○ Scenario: A customer orders two lattes (skipped: tag-filter)
Feature: Takeaway orders
  ○ Scenario: A takeaway cup names the customer and the drink (skipped: tag-filter)
Feature: Walk-ins and regulars
  ○ Scenario: A walk-in customer orders a cortado (skipped: tag-filter)
  ✓ Scenario: A regular's order carries their name (5 ms)
Environment: default | Total: 4 | Passed: 1 | Skipped: 3 | Duration: 300 ms
```

The scenarios the expression leaves out are listed as skipped, and the last line counts them.

## Leave scenarios out

A tag's name does nothing by itself, and that includes `@skip`. A scenario tagged `@skip` runs unless your expression leaves it out. Say the terrace closes for the winter:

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
pnpm exec autometa run --standalone --tags "not @skip" src/features/terrace-winter.feature
```

```text title="Output" output=run-skip
Feature: The terrace in winter
  ○ Scenario: A customer orders outside (skipped: skip-tag)
  ✓ Scenario: A customer orders inside (5 ms)
Environment: default | Total: 2 | Passed: 1 | Skipped: 1 | Duration: 300 ms
```

To leave a tag out of every run without typing it, put the expression in the config. [Choose and exclude scenarios with tags](../../how-to/running/tag-filters.md) shows how. Delete `terrace-winter.feature` afterwards.

## What you have now

- A group hook that seeds a slot, and a tagged hook that changes it for some scenarios.
- Root hooks that check the café and log each scenario.
- A way to run part of the suite by tag.
- The files `src/features/orders/customers.feature` and `src/steps/hooks.steps.ts`, and two hooks in `src/glue/orders/orders.steps.ts`.

## Next

[HTTP steps without step code](./http-steps-without-step-code.md) adds a module whose steps are a mapping.
