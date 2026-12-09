---
sidebar_position: 8
---

# Assertion Plugins

The `ensure(...)` a step receives can be extended with your own matchers and facets. This lets you write domain-specific assertions that are readable and reusable, and declare them on the node of the [suite tree](suite-tree) that owns them.

## Why use them?

- **Readability**: `ensure(name).toBeOnTheMenu()` says more than `expect(MENU.includes(name)).toBe(true)`.
- **Reusability**: encapsulate a complex check in one place, and use it in every step below.
- **Scope**: a matcher or facet declared on a group is available to that group and its modules, and to nobody else.

What `ensure` has out of the box is small on purpose: `toBe` (`Object.is`) and `toEqual` (deep equality). Everything else on the chain is a matcher a node declared.

## Write a matcher

A matcher is a function that says whether a value passes. The first parameter is the value under test, and the rest are the arguments the call passes. It returns `{ pass: boolean }`, or a promise of it:

```ts title="src/suite.ts"
import { defineMatcher, defineSuite } from "@autometa/core";

const MENU = ["espresso", "latte", "cortado"] as const;

const toBeOnTheMenu = defineMatcher({
  check: (actual: string) => ({ pass: (MENU as readonly string[]).includes(actual) }),
});

const toBeBetween = defineMatcher({
  check: (actual: number, low: number, high: number) => ({ pass: actual >= low && actual <= high }),
});

export const root = defineSuite({
  assertions: { matchers: { toBeOnTheMenu, toBeBetween } },
});
export const { Then } = root;
```

## Use it

Declared on a node, a matcher is on the `ensure` chain of every step and hook of that node and the nodes below it:

```ts
Then("{word} is on the menu", (name: string, { ensure }) => {
  ensure(name).toBeOnTheMenu();
});

Then("the price of a latte is sensible", ({ ensure }) => {
  ensure(4).toBeBetween(1, 10);
});
```

The types follow the matcher: `toBeOnTheMenu` appears where the subject is a `string`, and `ensure(5).toBeOnTheMenu()` does not compile. A failure says what it compared: `expected 30 to pass toBeBetween(1, 10)`.

### As a value inside `toEqual`: `is`

`is.<matcher>(...)` stands for any value that passes the matcher, on the expected side of `toEqual`. It keeps a check on the shape of an object while a part of it changes on every run:

```ts
Then("the order was served", ({ ensure, is }) => {
  ensure({ served: "latte", extras: 0 }).toEqual({ served: is.toBeOnTheMenu(), extras: 0 });
});
```

### An asynchronous matcher

`check` can return a promise. The step waits for the verdict before it ends, so you do not `await` the assertion:

```ts
const toBeOpenAt = defineMatcher({
  check: async (hour: number) => ({ pass: (await fetchOpeningHours()).includes(hour) }),
});
```

An asynchronous matcher cannot sit inside `toEqual`, which is synchronous: use `ensure(value).toBeOpenAt()` ([AM2502](../reference/error-codes.md#am2502) says so when you try).

## Declare matchers where they belong

A group or a module lists its own matchers, and sees the ones above it:

```ts title="src/groups/billing/node.ts"
import { defineMatcher } from "@autometa/core";
import { root } from "../../suite";

const toBeAWholeAmount = defineMatcher({
  check: (actual: number) => ({ pass: Number.isInteger(actual) }),
});

export const billing = root.group("billing", {
  assertions: { matchers: { toBeAWholeAmount } },
});
```

Steps of `billing` and its modules have `ensure(x).toBeAWholeAmount()` and, from the root, `toBeOnTheMenu()`. A step of another group has neither of `billing`'s.

## Soft assertions

By default the first failed assertion ends the step. A node declared with `mode: "soft"` collects the failures of a step and fails it at the end with all of them:

```ts title="src/groups/reports/node.ts"
export const reports = root.group("reports", {
  assertions: { mode: "soft" },
});
```

```text
2 assertions failed:
  expected 2 to be 3
  expected {"a":1} to equal {"a":2}
```

## Facets: a namespace of assertions

A **facet** is an object of related assertions, available as `ensure.<name>`. Use one when a family of checks belongs together (an HTTP response, a database row) and does not start from a single value. A facet is a plain object: its methods take what they check as arguments, and throw to fail.

```ts title="src/groups/counter/node.ts"
const till = {
  isClosed(till: { open: boolean }): void {
    if (till.open) {
      throw new Error("expected the till to be closed");
    }
  },
};

export const counter = root.group("counter", {
  assertions: { facets: { till } },
});
```

```ts
Then("the till is closed", ({ ensure }) => {
  ensure.till.isClosed({ open: false });
});
```

A facet name is declared once. A node below cannot replace an inherited facet, and picking another name is the fix.

## The full `ensure` outside the world

The `ensure` on the world is the one above. `@autometa/core` also exports the standalone assertion library of `@autometa/assertions`, with collection, string, date and HTTP matchers, soft blocks and `eventually`. It does not know your node's matchers, and you import it by name:

```ts
import { ensure as rich } from "@autometa/core";

Then("the bill stays under {int}", (limit: number, { state }) => {
  rich(state.total).toBeLessThan(limit);
});
```

The [assertions reference](../reference/assertions.md) lists every matcher of that library.
