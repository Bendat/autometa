---
title: "Compose a domain matcher"
sidebar_label: "Compose a domain matcher"
description: "Build your own matchers from assertionChecks and httpChecks, and keep the built-in messages and diffs."
slug: /how-to/assertions/domain-matchers
---

# Compose a domain matcher

A [matcher](./assertion-plugins.md#write-a-matcher) returns a verdict from its `check`. A domain matcher rarely needs to compare anything itself: the built-in matchers' comparisons are pure functions that return that same verdict, so a `check` can return one and fail with the built-in's message and diff.

- `assertionChecks`, from `@autometa/autometa`: one check for each built-in matcher that compares values.
- `httpChecks`, from `@autometa/autometa`: the checks behind `toHaveStatus`, `toHaveHeader`, `toBeCacheable` and `toHaveCorrelationId`.

## A verdict

| Member | What it is |
| --- | --- |
| `pass` | whether the value passes, before any `.not` |
| `message(negated)` | what the failure says, with its `Expected:`, `Received:` and diff |
| `actual` | what was received; `undefined` when the message says it all, as a table diff does |
| `expected` | what was expected, when there is something to report |

`return` a verdict as it is. To combine several, return the first that does not pass, and the last one otherwise. The matcher then passes when every part does, and `.not` passes when any part does not. When a `.not` check fails, the message is the last verdict's.

## A refusal: an HTTP status and a body

```ts title="src/matchers/refusal.ts" file=packages/autometa/src/__tests__/domain-matchers/refusal.ts
import { assertionChecks, defineMatcher, httpChecks, type HttpResponseLike } from "@autometa/autometa";

/** What the café answers when it refuses an order. */
export type Refusal = HttpResponseLike & { data: { code: string } };

/** `ensure(reply).toBeRefusedWith(409, "out_of_stock")`: the status, then the code in the body. */
export const toBeRefusedWith = defineMatcher({
  check: (actual: Refusal, status: number, code: string) => {
    const refused = httpChecks.toHaveStatus(actual, status);
    if (!refused.pass) return refused;
    return assertionChecks.toBe(actual.data.code, code);
  },
});
```

A reply with the wrong status fails as `toHaveStatus` does, and the body is not looked at:

```text
expect(received).toBeRefusedWith(409, 'out_of_stock')
Expected response status to be 409

Expected: '409'
Received: 201
```

With the right status and another code:

```text
expect(received).toBeRefusedWith(409, 'out_of_stock')
Expected values to be strictly equal

Expected: "out_of_stock"
Received: "closed"
```

Under `.not`, when both parts pass:

```text
expect(received).not.toBeRefusedWith(409, 'closed')
Expected values not to be strictly equal

Expected: "closed"
Received: "closed"
```

When the chain or the matcher names the subject, the first line says the name, written as a built-in writes its call:

```text
ensure(the second reply).toBeRefusedWith(409, 'out_of_stock')
```

That is `ensure(reply).as("the second reply")`, `{ label: "the second reply" }` or the matcher's [`subject`](#name-what-the-matcher-checks).

## A paid order: a record and a table

`assertionChecks.toMatchTable` compares the order's lines with the step's table, and fails with the same table diff as `ensure(lines).toMatchTable(table)`:

```ts title="src/matchers/paid-order.ts" file=packages/autometa/src/__tests__/domain-matchers/paid-order.ts
import { assertionChecks, defineMatcher, type ExpectedTable } from "@autometa/autometa";

export interface OrderLine {
  readonly drink: string;
  readonly quantity: number;
}

export interface Order {
  readonly id: string;
  readonly status: string;
  readonly lines: readonly OrderLine[];
}

/** `ensure(order).toBePaidFor(table)`: the order is paid, and its lines are the table's. */
export const toBePaidFor = defineMatcher({
  check: (actual: Order, lines: ExpectedTable<OrderLine>) => {
    const paid = assertionChecks.toMatchObject(actual, { status: "paid" });
    if (!paid.pass) return paid;
    return assertionChecks.toMatchTable(actual.lines, lines, { label: "lines" });
  },
});
```

An order that is not paid stops at the first part:

```text
expect(received).toBePaidFor([ { drink: 'Latte', quantity: 2 } ])
Object does not match the provided subset

Expected: {"status": "paid"}
Received: {"id": "o-1", "lines": [{"drink": "Latte", "quantity": 1}], "status": "open"}

- Expected
+ Received

  Object {
-   "status": "paid",
+   "id": "o-1",
+   "lines": Array [
+     Object {
+       "drink": "Latte",
+       "quantity": 1,
+     },
+   ],
+   "status": "open",
  }
```

A paid order with the wrong lines:

```text
expect(received).toBePaidFor([ { drink: 'Latte', quantity: 2 } ])

The rows do not match the table (in order).

Subject: lines (1 row). Compared: drink, quantity.

      | drink | quantity |
    - | Latte | 2        |      expected[0]
    + | Latte | 1        |      lines[0]

  lines[0].quantity: expected 2, received 1
```

## Compose another matcher

A matcher's definition exposes `check`, the function it was defined with, so one `check` can call another's and return its verdict, as with `assertionChecks`. The types are the ones you wrote: the arguments are checked, and an asynchronous `check` gives a promise.

Here `toBeInStock` asks a stock system, so its `check` is asynchronous, and `toBeMakeable` is built on it, which makes it asynchronous too:

```ts title="src/matchers/in-stock.ts" file=packages/autometa/src/__tests__/domain-matchers/in-stock.ts
import { defineMatcher } from "@autometa/autometa";

/** What the café's stock system answers, over the network or from a database. */
export interface Stock {
  countOf(drink: string): Promise<number>;
}

/** `await ensure("Latte").toBeInStock(stock)`: asynchronous, because its `check` returns a promise. */
export const toBeInStock = defineMatcher({
  check: async (drink: string, stock: Stock) => ({
    pass: (await stock.countOf(drink)) > 0,
    message: (negated) => `${drink} is ${negated ? "" : "not "}in stock`,
  }),
});

/** A matcher built on another: its verdict is the one `toBeInStock` gives for the line's drink. */
export const toBeMakeable = defineMatcher({
  check: (line: { readonly drink: string }, stock: Stock) => toBeInStock.check(line.drink, stock),
});
```

**Await an asynchronous matcher**, so that the step waits there and a failure is reported at that line:

```ts title="src/steps/orders.steps.ts" file=none reason="the calls a step makes; the matchers above are what the page checks"
Then("the order can be made", async ({ state, ensure }) => {
  await ensure(state.order.lines[0]).toBeMakeable(state.stock);
});
```

```text
expect(received).toBeMakeable({ countOf: [AsyncFunction: countOf] })
Mocha is not in stock

Received: { drink: 'Mocha' }
```

[Asynchronous matchers](./assertion-plugins.md#asynchronous-matchers) says what happens to one that is not awaited.

## Declare them

```ts title="src/suite.ts" file=packages/autometa/src/__tests__/domain-matchers/suite.ts region=suite
import { defineSuite } from "@autometa/autometa";

import { toBeInStock, toBeMakeable } from "./in-stock";
import { toBePaidFor } from "./paid-order";
import { toBeRefusedWith } from "./refusal";

export const root = defineSuite({
  assertions: { matchers: { toBeInStock, toBeMakeable, toBePaidFor, toBeRefusedWith } },
});
```

The steps of the node, and of the nodes below it, then read:

```ts title="src/steps/orders.steps.ts" file=none reason="the calls a step makes; the matchers above are what the page checks"
import { root } from "../suite";

const { Then, tableOf } = root;

Then("the order is refused as out of stock", ({ state, ensure }) => {
  ensure(state.reply).toBeRefusedWith(409, "out_of_stock");
});

Then("the order is paid for", { table: tableOf() }, ({ table, state, ensure }) => {
  ensure(state.order).toBePaidFor(table);
});
```

## On every element

A domain matcher is on the chain a callback is given, so it judges a list as it judges one value, in `each`, `toSatisfyAll` and `toSatisfyAny`, and after `map`, `pluck` and `prop`:

```ts title="src/steps/menu.steps.ts" file=none reason="calls of the toBeOnTheMenu matcher of the Cafe guide"
Then("everything listed is on the menu", ({ state, ensure }) => {
  ensure(state.menu.data).pluck("drink").toSatisfyAll((drink) => drink.toBeOnTheMenu());
  ensure(state.menu.data).each((item) => item.prop("drink").toBeOnTheMenu());
});
```

A matcher is offered only where the element fits its subject, as on any chain. The element's chain in `toSatisfyAll` and `toSatisfyAny` is hard and not negated, and an asynchronous matcher throws a `TypeError` there.

## A call a check cannot judge

Some calls have no answer either way: `toMatchTable` on something that is not an array, a column no row has, a date that is not a date. There the check throws the `EnsureError` the built-in matcher throws, so the matcher fails with and without `.not`, and the failure names the built-in (`ensure(received).toMatchTable(expected)`). `httpChecks.toHaveStatus` does the same for an expectation that is not a status.

The [assertions reference](../../reference/api/assertions.md#assertionchecks-the-comparisons-on-their-own) lists the checks.

## Name what the matcher checks

Without a name, a record says *value has outcome 'applied'*. Give the matcher a `subject`, the noun for what it checks: `defineMatcher({ subject: "the repair job", check })`. The record then says *the repair job has outcome 'applied'*, and the failure has `Received the repair job:` where its message shows the value. A chain that names its own subject, with [`ensure(job).as("the second job")`](see-what-a-step-asserted.md#name-a-row) or `{ label }`, wins over the matcher's noun.
