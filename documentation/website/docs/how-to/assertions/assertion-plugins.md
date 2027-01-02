---
title: "Assertion Plugins"
sidebar_label: "Write a matcher or a facet"
description: "Extend ensure with your own matchers and facets."
slug: /how-to/assertions/assertion-plugins
---

# Assertion Plugins

The `ensure(...)` a step receives is the assertion library of `@autometa/assertions`, extended with your own matchers and facets. This lets you write domain-specific assertions that are readable and reusable, and declare them on the node of the [suite tree](../../guide/suite-tree.md) that owns them.

## Why use them?

- **Readability**: `ensure(name).toBeOnTheMenu()` says more than `expect(MENU.includes(name)).toBe(true)`.
- **Reusability**: encapsulate a complex check in one place, and use it in every step below.
- **Scope**: a matcher or facet declared on a group is available to that group and its modules, and to nobody else.

There is one `ensure`. The one on the world is the library's, with every built-in matcher, plus the matchers of the node and the nodes above it, and it follows the node's [assertion mode](#soft-assertions):

```ts
Then("the bill is sensible", ({ state, ensure, is }) => {
  ensure(state.total).toBeGreaterThan(0);                 // built in
  ensure(state.total).not.toBe(13);                       // .not works on every matcher
  ensure(state.items).toHaveLength({ min: 1, max: 20 });  // so do the collection, string and date matchers
  ensure(state.bill).toMatchObject({ currency: "EUR", total: is.closeTo(4.5, 2) });
  ensure(state.total).toBeBetween(1, 10);                 // a matcher the node declared (below)
});
```

The [assertions reference](../../reference/api/assertions.md) lists every built-in matcher; what is on this page is what a node adds.

## A matcher or a facet?

Both are declared on a node, under `assertions`: `matchers` takes what `defineMatcher` makes, and `facets` what `defineFacet` makes.

| | Matcher (`defineMatcher`) | Facet (`defineFacet`) |
| --- | --- | --- |
| Use it for | one verdict about one value: "this order is paid for" | a family of checks under a name, or a check that reads what it needs from the world: `ensure.till.isClosed(...)` |
| Called as | `ensure(value).<name>(...)`, and `is.<name>(...)` inside `toEqual` | `ensure.<facet>.<method>(...)` |
| `.not` | the engine negates the verdict | the facet's own `ensure` is already negated under `ensure.not.<facet>` |
| Narrows the subject's type | yes, when it declares what it proves ([`Narrowing`](../../reference/api/suite-tree-api.md#narrowing-what-a-matcher-proves)) | **no**: a chain made by the facet's `ensure` proves nothing about its subject |

Start with a matcher. To build one out of the built-in comparisons, see [Compose a domain matcher](./domain-matchers.md).

## Write a matcher

A matcher is a function that says whether a value passes. The first parameter is the value under test, and the rest are the arguments the call passes. It returns `{ pass: boolean }`, or a promise of it:

```ts title="src/suite.ts"
import { defineMatcher, defineSuite } from "@autometa/autometa";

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

The types follow the matcher: `toBeOnTheMenu` appears where the subject is a `string`, and `ensure(5).toBeOnTheMenu()` does not compile. `WorldOf<typeof node>["ensure"]` lists the matchers of the node in autocomplete, beside the built-in ones. A failure says what it compared:

```text
expect(received).toBeBetween(1, 10)
Expected value to pass toBeBetween(1, 10)

Received: 30
```

A node's matcher is a method of every chain, so `.not`, `ensure.soft(...)` and `ensure.all(...)` carry it like a built-in one:

```ts
Then("the order is not on the menu", ({ ensure }) => {
  ensure("cappuccino").not.toBeOnTheMenu();                // passes: it is not
  ensure.soft("mocha").not.toBeOnTheMenu();                // collected with the step's other soft checks
});

Then("the prices are sensible", ({ ensure }) => {
  ensure.all(() => {
    ensure(4).toBeBetween(1, 10);
    ensure(40).toBeBetween(1, 10);                         // fails, and so does the next
    ensure(400).toBeBetween(1, 10);
  });                                                      // one error: "2 assertions failed", each with its own text
});
```

A node's matcher is on every view of the chain too, so it behaves as a built-in does under `each`, `resolves`, `ensure.eventually` and the navigation methods:

```ts
Then("the numbers are sensible", async ({ ensure }) => {
  ensure([2, 4, 6]).each((n) => n.toBeEven());                        // each element
  ensure([{ n: 2 }, { n: 4 }]).pluck("n").toSatisfyAll((n) => n.toBeEven());
  await ensure(fetchCount()).resolves.toBeEven();                       // the resolved value
  await ensure(fetchCount()).resolves.not.toBeEven();
  await ensure.eventually(() => queueLength(), { timeout: "5s" }).toBeEven();   // on every attempt
});
```

A matcher can take the name of a built-in matcher (a project's own `toBeUUID`, or a `toEqual` that ignores case): on that node, the node's is the one that runs, for the chain, for `is` and under every view above. `rejects` has one matcher, `toThrow`, as before.

```ts
const toEqual = defineMatcher({
  check: (actual: string, expected: string) => ({ pass: actual.toLowerCase() === expected.toLowerCase() }),
});
// declared on the node: assertions: { matchers: { toEqual } }
await ensure(Promise.resolve("Latte")).resolves.toEqual("latte");   // passes
```

A matcher whose `check` is asynchronous (`toBeSoon` above) is waited for: see [Asynchronous matchers](#asynchronous-matchers). A matcher cannot be named like a member of the chain the engine uses itself (`not`, `value`, `tap`, `map`, `each`, `pluck`, `prop`, `rejects`, `resolves`, `then`, and its internals, such as `fail` and `state`; the engine derives the list from the chain, and the error prints it), or a facet like a member of `ensure` (`soft`, `all`, `eventually`, `not`, `always`, `world`, `http`): [AM2502](../../reference/technical/error-codes.md#am2502) when the node is declared. Taking such a name would silently change what the chain does (a matcher called `fail` would replace how a failure is raised), so it is refused. The built-in matchers (`toBe`, `toEqual`, ...) are not reserved: replacing one is allowed.

### Asynchronous matchers

A `check` may return a promise: a database lookup, a call to a service, an AI judge. **Await it.**

```ts
const toBeStored = defineMatcher({
  check: async (orderId: string) => ({ pass: (await orders.find(orderId)) !== undefined }),
});

Then("the order is stored", async ({ state, ensure }) => {
  await ensure(state.orderId).toBeStored();   // waits here, and fails at this line
  ensure(state.orderId).toStartWith("o-");    // runs only when the order was found
});
```

- The chain can be chained on as ever, and **`await` it at whichever link is last**: `await ensure(id).toBeStored().toStartWith("o-")` waits for `toBeStored`, and fails with it. Every link after an asynchronous matcher can be awaited, and the types say so. A chain with only synchronous matchers cannot, and needs no `await`.
- The verdicts are reported in the order of the chain: with more than one asynchronous matcher, the first that failed. A synchronous matcher does not wait for the ones before it: `await ensure(id).toBeStored().toStartWith("x")` throws `toStartWith`'s failure at once. Where the order matters, `await` the asynchronous matcher on a line of its own.
- The types know from `check`'s return type. A `check` typed as `MatcherVerdict | Promise<MatcherVerdict>`, and a definition annotated `MatcherDef<S>`, say neither, and one typed `any` or `never` counts as synchronous. Their chains can still be awaited.
- Inside `ensure.all`, `ensure.soft(...)` and a soft node, the `await` waits but does not throw: the failure is listed with the others, once. As with a synchronous matcher, a hard chain (`ensure(x)` in a block or a soft node) ends at its failed check.
- A narrowing matcher cannot be asynchronous.

A call that is not awaited returns at once, and the verdict belongs to where the chain's failures go, so it is not lost:

- **Inside `ensure.all`**, the block waits for it and lists a late failure with the others. A block with an `async` callback does this as it always did. A block with a synchronous callback that started an asynchronous matcher returns a promise, so `await` it (a step that does not fails with [AM5001](../../reference/technical/error-codes.md#am5001)):

  ```ts
  Then("the prices are sensible", async ({ ensure }) => {
    await ensure.all(() => {
      ensure(30).toBeSoon();      // fails after a tick
      ensure(1).toBe(2);          // fails now
    });                           // "2 assertions failed", both listed
  });
  ```

- **Outside a block**, the step waits for the verdict before it ends and fails with it. With `ensure.soft(...)`, and in a soft node, the failure is collected with the step's other failures, in the order the calls were made, so a synchronous and an asynchronous failure are listed together:

  ```ts
  Then("the order is checked", ({ ensure }) => {
    ensure.soft(30).toBeSoon();     // asynchronous, fails after a tick
    ensure.soft(3).toBeEven();      // synchronous, fails now
  });                               // "2 assertions failed": toBeSoon first, then toBeEven
  ```
- **Under `resolves` and `ensure.eventually`**, the call waits for it, so `await ensure(promise).resolves.toBeSoon()` rejects when the verdict is a failure.
- **Not inside `toSatisfyAll` and `toSatisfyAny`.** Those need each element's verdict before they check the next, so an asynchronous matcher in their callback throws a `TypeError` that says so, instead of every element reading as a pass. Use a synchronous matcher there (`each` is fine: it does not combine verdicts).

### Say why it failed

A check that only answers `{ pass }` can only name itself when it fails. Return a `message` and the failure says why:

```ts
const MENU = ["espresso", "latte", "cortado"];

const toBeOnTheMenu = defineMatcher({
  check: (actual: string) => ({
    pass: MENU.includes(actual),
    message: (negated) =>
      negated
        ? `${actual} is on the menu (${MENU.join(", ")})`
        : `${actual} is not on the menu (${MENU.join(", ")})`,
  }),
});
```

```text
expect(received).toBeOnTheMenu()
cappuccino is not on the menu (espresso, latte, cortado)

Received: 'cappuccino'
```

- `message` is a string, or a function of whether the check was negated (`ensure(x).not.<matcher>()`). The function form is for a message that says something different when the matcher was meant to fail. `message` is only read when the check fails.
- It replaces the generic `Expected value to pass ...` line. The received value and the matcher's name stay.
- To compare values, do not write the message yourself: return a built-in's verdict from [`assertionChecks`](./domain-matchers.md), with its diff.
- An asynchronous `check` can return one too.
- As a value inside `toEqual` or `toMatchObject`, a matcher that fails keeps the diff and shows its message beside it:

  ```text
  - Expected
  + Received

    Object {
  -   "drink": is.toBeOnTheMenu() [cappuccino is not on the menu (espresso, latte, cortado)],
  +   "drink": "cappuccino",
      "extras": 0,
    }
  ```

- A `message` that is neither text nor a function is [AM2502](../../reference/technical/error-codes.md#am2502).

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

An asynchronous matcher cannot sit inside `toEqual`, which is synchronous: use `ensure(value).toBeOpenAt()` ([AM2502](../../reference/technical/error-codes.md#am2502) says so when you try).

### Say what was received and expected

By default a failure prints the whole subject after `Received:`. When the subject is large, or holds something that should not be printed (an HTTP response carries its request's headers), return `actual` and, if you have one, `expected` from the check. A failure shows those instead:

```ts
type Reply = { status: number; request: { headers: Record<string, string> } };

const toHaveStatus = defineMatcher({
  check: (actual: Reply, expected: number) => ({
    pass: actual.status === expected,
    actual: actual.status,
    expected,
  }),
});
```

```text
expect(received).toHaveStatus(200)
Expected value to pass toHaveStatus(200)

Expected: 200
Received: 500
```

The reply, with its `authorization` header, is not in the failure. `actual` and `expected` are only read when the check fails, and a check that returns neither prints the subject as before.

A matcher can also say what it proves, so the chain's subject is narrowed after it passes: see [`Narrowing`](../../reference/api/suite-tree-api.md#narrowing-what-a-matcher-proves).

## Declare matchers where they belong

A group or a module lists its own matchers, and sees the ones above it:

```ts title="src/groups/billing/node.ts"
import { defineMatcher } from "@autometa/autometa";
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

By default the first failed assertion ends the step. Two things make it collect instead.

**`ensure.soft(value)`** is one check that is collected, and **`ensure.all(() => { ... })`** is a block in which every check is. Both are on the world's `ensure`, with the node's matchers on them:

```ts
Then("the order is correct", ({ state, ensure }) => {
  ensure.soft(state.order.status).toBe("ready");          // fails, collected
  ensure.soft(state.order.items).toHaveLength(2);         // fails, collected
  ensure(state.order.id).toBe("o-1");                     // hard: the step ends here, and the two above are listed with it
});
```

**A node declared with `mode: "soft"`** makes the `ensure` of its steps and hooks collect: the step does not stop at the first failure, and fails at its end with all of them.

```ts title="src/groups/reports/node.ts"
export const reports = root.group("reports", {
  assertions: { mode: "soft" },
});
```

```text
2 assertions failed

1) toBe
   ensure(received).toBe(expected)
   Expected values to be strictly equal

   Expected: 3
   Received: 2

2) toEqual
   ensure(received).toEqual(expected)
   Expected values to be deeply equal

   Expected: {"a": 2}
   Received: {"a": 1}
   ...
```

- The mode is inherited by the node's groups and modules, and a group can say `mode: "hard"` to go back.
- A block the step opens itself is the innermost scope while it runs, in a soft node as anywhere: it throws its own `EnsureAggregateError` at its end, which the step may catch. The step's other failures are still collected for the step:

  ```ts
  Then("the till is checked", ({ ensure }) => {
    ensure(takings).toBeGreaterThan(0);               // collected for the step
    try {
      ensure.all(() => {
        ensure(open).toBe(false);                     // collected by the block
        ensure(floatCount).toBe(3);
      });
    } catch (error) {
      log.warn(String(error));                        // "2 assertions failed": the block's own
    }
  });                                                 // the step fails at its end only with the first check, if it failed
  ```
- A step that throws an error of its own after some failures was collected fails with the failures and the error, the error last. Nothing is lost.
- It covers the node's own `ensure`, and `ensure.soft`. The `ensure` you import (below) stays hard: a `try` around it still catches its failure.
- A soft chain has no `.value` in the library, because a failed check does not narrow the subject. A soft node's `ensure(x)` is a hard chain whose failure is collected: it has `.value`, a failed check ends that chain, and `.value` of a chain whose check failed throws the failure, so the step stops where it needed a value it does not have.
- The error is the library's `EnsureAggregateError` however the failures were collected (`ensure.soft`, `ensure.all` or a soft node). It has `failures`, one for each, with its `matcher`, `message` and the original `error`.

## Facets: a namespace of assertions

A **facet** is a set of related assertions, available as `ensure.<name>` and, negated, as `ensure.not.<name>`. Use one when a family of checks belongs together (an HTTP response, a database row) and does not start from a single value. You make it with `defineFacet`, which takes a function of the facet's context and returns the object of methods:

```ts title="src/groups/counter/till.ts"
import { defineFacet } from "@autometa/autometa";

// Written on the context's `ensure`, so `ensure.not.till.isClosed(...)` needs no code of its own.
export const till = defineFacet(({ ensure }) => ({
  isClosed(till: { open: boolean }): void {
    ensure(till.open).toBe(false);
  },
}));
```

```ts title="src/groups/counter/node.ts"
export const counter = root.group("counter", {
  assertions: { facets: { till } },
});
```

```ts
Then("the till is closed", ({ ensure }) => {
  ensure.till.isClosed({ open: false });          // passes: `ensure(false).toBe(false)`
});

Then("the till is not closed", ({ ensure }) => {
  ensure.not.till.isClosed({ open: true });       // passes: the facet's `ensure` is `ensure(x).not` under `not`
});
```

The context's `ensure` is this world's own, so a failure in a [soft node](#soft-assertions) is collected with the step's others, under `ensure.not.<facet>` as well. It is the only thing a facet needs to negate, so write a method once and use it both ways. The facet name is declared once: a node below cannot replace an inherited facet, and `not`, `soft`, `all`, `eventually`, `always`, `world` and `http` are not available as names.

A plain object is not a facet: `assertions: { facets: { till: { isClosed() {} } } }` is [AM2502](../../reference/technical/error-codes.md#am2502), and the message says to wrap it in `defineFacet`.

### A check that `ensure` cannot say

When a method checks something by hand, `isNot` says which polarity it was read through:

```ts
export const lists = defineFacet(({ isNot }) => ({
  isEmpty(list: readonly unknown[]): void {
    const empty = list.length === 0;
    if (empty === isNot) {
      throw new Error(`expected the list ${isNot ? "not " : ""}to be empty`);
    }
  },
}));

ensure.lists.isEmpty([]);          // passes
ensure.not.lists.isEmpty([1]);     // passes
```

A precondition that has to hold in both polarities (a body that has to exist before its content is compared) uses `ensure.always(...)`, which is the same chain with no negation:

```ts
export const json = defineFacet(({ ensure }) => ({
  contains(body: unknown, expected: Record<string, unknown>): void {
    const received = ensure.always(body, { label: "response body" }).toBeDefined().value;   // fails either way
    ensure(received).toMatchObject(expected);                                               // inverted under `not`
  },
}));
```

That is also why `received` comes from `ensure.always`: the facet's own `ensure(body)` is negated under `ensure.not.json`, so its chain proves nothing about the body, and `ensure(body).toBeDefined().value` is still typed as possibly `undefined`. A method can return its chain (`at: (path: string) => ensure(read(path))`), and a step can go on from it both ways (`ensure.not.json.at("total").toBe(0)`); that chain does not narrow either.

### A facet that needs the world

The world's built-ins (`log`, `attach`, `unique`, `run`, ...) and its [matchers](./domain-matchers.md) are [on the facet's context](../../reference/api/suite-tree-api.md#definefacet), so the need names only what the suite adds.

A facet reads what the running step's world holds through `world` in its context, typed by what you annotate the context with. Write only what the facet needs:

```ts title="src/support/response-facet.ts"
import { defineFacet, type FacetContext } from "@autometa/autometa";
import type { ApiClient } from "./api-client";

export const response = defineFacet(({ ensure, world }: FacetContext<{ app: { client: ApiClient } }>) => ({
  hasStatus(code: number): void {
    ensure(world.app.client.lastResponse?.status).toBe(code);
  },
}));
```

```ts title="src/suite.ts"
export const root = defineSuite({
  assertions: { facets: { response } },
  fixtures({ fixture }) {
    return { client: fixture(() => new ApiClient()) };
  },
});
```

```ts
Then("the response is {int}", (code, { ensure }) => ensure.response.hasStatus(code));
Then("the response is not {int}", (code, { ensure }) => ensure.not.response.hasStatus(code));
```

`world` is the world `ensure` belongs to, so it is the step's in a step and the hook's in a hook, and a facet declared on the root and used in a module reads that module's world. The node you declare the facet on is checked against what it needs, as a [step pack's](../../reference/api/suite-tree-api.md#step-packs) need is: on a node whose world has no `app.client`, `ensure.response` is a compile error that says `facet response needs app.client, which this node does not provide`. The annotation takes the place of the suite's own world type on purpose: a facet declared for the root cannot name `WorldOf<typeof root>`, since that type depends on the facet. With no annotation `world` is `{}`.

The factory runs the first time a step reads the facet (and again for `ensure.not.<facet>`), once for each world, not before. [`defineFacet`](../../reference/api/suite-tree-api.md#definefacet) lists the whole context.

## The `ensure` you import

`@autometa/autometa` also exports `ensure` and `is` from `@autometa/assertions`, for code that is not a step or a hook: a helper, a page object, a fixture's own function. It is the same engine as the world's: the world's `ensure` is that one **plus the node's matchers and the node's mode**. Everything above works on both, and a failure is the same `EnsureError` with the same text, so `error instanceof EnsureError` holds for either.

```ts
import { ensure } from "@autometa/autometa";

// src/support/till.ts: not a step, so there is no world to take `ensure` from
export function expectClosed(till: { open: boolean; takings: number }): void {
  ensure(till.open).toBe(false);
  ensure(till.takings).toBeGreaterThanOrEqual(0);
}
```

What the imported one does not know is the node: `ensure(name).toBeOnTheMenu()` is a compile error on it, and the mode of the node a step is in does not change it. A step that wants either takes `ensure` from the world.

The [assertions reference](../../reference/api/assertions.md) lists every matcher of the library.
