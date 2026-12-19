---
title: "Share values between steps: state"
sidebar_label: "8 Share values between steps: state"
description: "Declare a slot on the root, write it in one step and read it in the next, and see what happens when a scenario reads a slot nobody set."
slug: /guide/share-values-with-state
---

# Share values between steps: state

By the end of this chapter a step that places an order keeps the café's answer, later steps check it and collect the order by its id, and you know what a scenario sees in a slot nobody has written.

## Why steps need to share a value

A scenario is a story told in steps, and the later steps talk about what the earlier ones did. "A customer orders a latte", then "the café accepts the order", then "the order is for a latte": the second and third are about the answer the first received. A module-level variable would carry the answer across, and would also carry it into the next scenario. Autometa has a place for it that does neither.

A **slot** is a typed place for a value, declared on the node that owns it. Each scenario gets its own slots, empty at the start, so nothing leaks from one scenario to the next and there is nothing to reset.

## Declare a slot

`response<T>(phrase)` declares a slot that holds the whole response of a call. The phrase is the name the business gives the call, and it appears in error messages. A slot for any other value is `slot<T>()`.

```ts title="src/suite.ts" file=examples/cafe-guide/src/suite.ts region=state
// What a scenario remembers, named the way the business names it: the answer to the order it placed.
state: { order: response<HTTPResponse<OrderReply>>("Place Order") },
```

Put it in `defineSuite`, beside `env` and `parameterTypes`, and import `response` and `HTTPResponse` from `@autometa/autometa`. `HTTPResponse<OrderReply>` is the type of a response whose body is an `OrderReply`, which chapter 6 declared.

## Write it and read it

A step receives `state` in its world. Assigning to a slot writes it, and naming it reads it. The type is the slot's, so anything but an `HTTPResponse<OrderReply>` is a compile error.

The step that places an order is the one from chapter 6, with one more line.

```ts title="src/steps/ordering.steps.ts" file=examples/cafe-guide/src/steps/ordering.steps.ts region=order-when
When("a customer orders a {drink}", async (name, { http, state }) => {
  const response = await http.route("orders").data({ drink: name }).returns<OrderReply>().post();
  state.order = response;
});
```

The steps that check it read the slot back, and say nothing about a request:

```ts title="src/steps/ordering.steps.ts" file=examples/cafe-guide/src/steps/ordering.steps.ts region=order-then
Then("the café accepts the order", ({ state, ensure }) => {
  ensure(state.order.status).toBe(201);
});

Then("the order is for a {drink}", (name, { state, ensure }) => {
  ensure(state.order.data.drink).toBe(name);
  ensure(state.order.data.drink).toBeOnTheMenu();
});
```

```gherkin title="src/features/ordering.feature" file=examples/cafe-guide/src/features/ordering.feature
Feature: Ordering a drink

  Scenario: A customer orders a latte
    When a customer orders a latte
    Then the café accepts the order
    And the order is for a latte
```

`state.order.status` is the status of the response, and `state.order.data` is the order the café described. The assertion on the drink uses the matcher from chapter 7. Write the whole of `src/steps/ordering.steps.ts` as the example has it, importing `OrderReply`, `Then` and `When` from `../suite`.

## Hand a value on again

A step can read a slot, call the café with what it finds, and write the slot again. Collecting an order needs the id the café gave it, which only the response knows.

```gherkin title="src/features/collecting.feature" file=examples/cafe-guide/src/features/collecting.feature
Feature: Collecting an order

  Scenario: A customer collects what they ordered
    When a customer orders a cortado
    And the customer collects the order
    Then the order is waiting to be made
    And the order is for a cortado

  Scenario: Each scenario starts with nothing ordered
    Then nothing has been ordered yet
```

```ts title="src/steps/ordering.steps.ts" file=examples/cafe-guide/src/steps/ordering.steps.ts region=order-collect
// A later step reads what an earlier one stored: the order's id comes from the response the first step kept.
When("the customer collects the order", async ({ http, state }) => {
  const found = await http.route("orders", state.order.data.id).returns<OrderReply>().get();
  state.order = found;
});

Then("the order is waiting to be made", ({ state, ensure }) => {
  ensure(state.order.data.status).toBe("queued");
});
```

The second `When` reads `state.order.data.id` from the first, fetches the order by it, and replaces the slot with what it found. The scenario never mentions an id: it is a value for the steps to pass between themselves.

## Every scenario starts empty

The second scenario of `collecting.feature` runs straight after the first, and sees nothing of it.

```ts title="src/steps/ordering.steps.ts" file=examples/cafe-guide/src/steps/ordering.steps.ts region=order-fresh
// Each scenario starts with empty slots: what an earlier scenario ordered is not here.
Then("nothing has been ordered yet", ({ state, ensure }) => {
  ensure(state.has("order")).toBe(false);
});
```

`state.has("order")` asks whether a slot has been written, without reading it. Use it for a value that may legitimately be absent, such as a tip.

## Run it

```bash
pnpm exec autometa run --standalone src/features/ordering.feature
```

```text title="Output" output=run-ordering
Feature: Ordering a drink
  ✓ Scenario: A customer orders a latte (5 ms)
Environment: default | Total: 1 | Passed: 1 | Duration: 300 ms
```

Then the feature that collects, with the scenario that starts empty:

```bash
pnpm exec autometa run --standalone src/features/collecting.feature
```

```text title="Output" output=run-collecting
Feature: Collecting an order
  ✓ Scenario: A customer collects what they ordered (5 ms)
  ✓ Scenario: Each scenario starts with nothing ordered (5 ms)
Environment: default | Total: 2 | Passed: 2 | Duration: 300 ms
```

## Reading a slot nobody set

A step that reads a slot before any step wrote it has a bug in the scenario, and Autometa says so rather than handing the step `undefined`. Write a scenario that collects an order nobody placed.

```gherkin title="src/features/collect-first.feature" file=examples/cafe-guide/integration/drafts/collect-first.feature
Feature: Collecting an order nobody placed

  Scenario: A customer collects before ordering
    When the customer collects the order
```

```bash
pnpm exec autometa run --standalone src/features/collect-first.feature
```

```text title="Output" output=run-unset-slot
Feature: Collecting an order nobody placed
  ✗ Scenario: A customer collects before ordering (5 ms)
    ✗ When the customer collects the order  src/features/collect-first.feature:4
        SuiteTreeError: AM2507: State slot "order" ("Place Order") of "root" was read before anything set it in this scenario. Assigned by: "a customer orders a {drink}" (src/steps/ordering.steps.ts:4); "the customer collects the order" (src/steps/ordering.steps.ts:27); "a customer orders a {drink} and pays with a voucher" (src/steps/payment.steps.ts:5). If it is legitimately absent, check state.has("order") first.

        src/steps/ordering.steps.ts:28:50
          26 | // A later step reads what an earlier one stored: the order's id comes from the response the first step kept.
          27 | When("the customer collects the order", async ({ http, state }) => {
        > 28 |   const found = await http.route("orders", state.order.data.id).returns<OrderReply>().get();
             |                                                  ^
          29 |   state.order = found;
        5 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
Environment: default | Total: 1 | Failed: 1 | Duration: 300 ms
```

[AM2507](../../reference/technical/error-codes.md#am2507) names the slot, its phrase, the node it belongs to, and every step in the project that writes it, so you know where to look. Delete the draft when you have read it.

## What you have now

- A slot on the root that holds the answer to an order, and steps that write and read it.
- A scenario that collects an order by the id an earlier step received.
- A fresh set of slots for each scenario, and an error that names the slot when a step reads an empty one.

## Next

[Fixtures and scopes](./fixtures-and-scopes.md) looks at what builds the café and the tab, and when each is built and thrown away.
