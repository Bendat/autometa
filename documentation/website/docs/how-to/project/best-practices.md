---
title: "Best Practices"
sidebar_label: "Practices"
description: "Guidelines for structuring tests and managing state in an Autometa suite."
slug: /how-to/project/best-practices
---

# Best Practices

To get the most out of Autometa, follow these guidelines for structuring your tests and managing state. The examples use the café project from [From scratch](../../guide/from-scratch.md).

## 1. Keep steps simple

Step definitions should be thin wrappers around your application logic. Avoid putting complex business logic directly in your steps.

**Bad:**

```ts
When("I calculate the total", ({ state }) => {
  let total = 0;
  for (const item of state.cart) {
    if (item.price > 100) {
      total += item.price * 0.9; // logic in step
    } else {
      total += item.price;
    }
  }
  state.total = total;
});
```

**Good:**

```ts
When("I calculate the total", ({ app, state }) => {
  state.total = app.cartService.calculateTotal(state.cart);
});
```

## 2. Keep scenario data in state slots

Avoid global variables and module-level `let`s. Declare what a scenario remembers as a **slot** on the node that owns it, and read and write it through the world. Every scenario gets its own slots, empty at the start, so scenarios are isolated and can run in parallel, and there is nothing to reset.

```ts title="src/groups/orders/node.ts"
import { slot } from "@autometa/autometa";
import { root } from "../../suite";

export const orders = root.group("orders", {
  state: {
    cart: slot<Array<{ price: number }>>(),
    total: slot<number>(),
  },
});
export const { Given, When, Then, Before } = orders;
```

```ts title="src/groups/orders/orders.steps.ts"
import { Before, Then } from "#groups/orders";

Before(({ state }) => {
  state.cart = [];                       // a default, set before the first step
});

Then("the total is {int}", (total: number, { state, ensure }) => {
  ensure(state.total).toBe(total);       // typed: a number, as declared
});
```

Assigning the wrong type is a compile error, and reading a slot nothing set is [AM2507](../../reference/technical/error-codes.md#am2507) with the steps that assign it named in the message. [Sharing state between steps](../../guide/suite-tree.md#sharing-state-between-steps) has the rest, including `state.has(name)` for a value that may be absent.

## 3. Build long-lived services as fixtures

A client, a repository or a fake is a **fixture**, declared on the node that owns it. A step reads it from `app` and does not build it. This keeps steps thin and makes mocking consistent, because a group can replace a fixture for itself and everything below it.

```ts title="src/groups/orders/node.ts"
export const orders = root.group("orders", {
  state: { cart: slot<Array<{ price: number }>>(), total: slot<number>() },
  fixtures() {
    return {
      cartService: ({ cleanup }) => {
        const service = new CartService();
        cleanup.add("close the cart service", () => service.close());
        return service;                  // built on the first read, once per scenario
      },
    };
  },
});
```

The value is built when a step first reads it, lives for the fixture's scope (scenario by default, or feature, worker or run), and is torn down when the scope ends. See [Fixtures](../../guide/suite-tree.md#fixtures).

## 4. State the test data once

Use `Builder` to create consistent and valid test data. The defaults are one complete, valid value, written once, and a scenario states only what differs. This avoids brittle tests that break when your data models change.

```ts
class OrderBuilder extends Builder.of<Order>({ customer: "Ada", status: "open", lines: [{ sku: "tea", qty: 1 }] }) {
  paid() {
    return this.with({ status: "paid" });
  }
}

const order = new OrderBuilder().paid().with({ customer: "Grace" }).build();
```

[Builder](../../reference/api/dto-builder.md) has `with`, `edit`, variants and tables.

## 5. Write declarative scenarios

Gherkin scenarios should describe *what* the system does, not *how* it does it. Use business language rather than technical details. Routes, selectors, URLs and HTTP verbs belong in the step code or the config, never in the step text.

**Bad:**
```gherkin
Given I click the button with ID "submit-btn"
Then the element ".success-message" should be visible
```

```gherkin
When I POST to "/orders" with a latte
Then the response status is 201
```

**Good:**
```gherkin
When I submit the form
Then I should see a success message
```

```gherkin
When the customer orders a latte
Then the order is accepted
```

## 6. Put each step on the node that owns it

A step on the root is seen by every feature, and a step on a module by that module's features only. Put a step as low in the tree as the features that use it, so each area has a small vocabulary of its own and [`autometa steps`](../checking/check-your-steps.md) can tell you when a feature uses a step it cannot see. Move a step up only when a second group needs it.

## 7. Check before you push

Run `pnpm exec autometa verify` after editing a feature or a step. It runs no scenario and starts no service, and it reports undefined, ambiguous and out-of-scope steps, with the line to open. See [Verify your project](../checking/verify-your-project.md).
