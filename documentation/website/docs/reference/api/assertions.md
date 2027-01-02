---
title: "Assertions Reference"
sidebar_label: "ensure and matchers"
description: "The ensure function, its matchers, soft and eventual assertions, and how to extend them."
slug: /reference/api/assertions
---

# Assertions Reference

The `ensure` function provides a fluent API for assertions. It is designed to be readable, extensible, and context-aware.

Beyond the matchers below: [collection](#collection-matchers-that-explain-themselves), [string](#string-matchers) and [date](#date-and-time-matchers) matchers say which element or value failed and why, [`is.*` matcher values](#matcher-values-is) stand in for values that change on every run, [`ensure.soft`](#soft-assertions-ensuresoft) collects failures instead of stopping the step, [`ensure.all`](#collecting-a-whole-block-ensureall) collects a whole block, and [`resolves`, `rejects` and `ensure.eventually`](#async-assertions-resolves-rejects-and-ensureeventually) check promises and wait for things that are not ready yet.

## In the suite tree: the world's `ensure`

A step or hook of a [suite tree](../../guide/suite-tree.md) receives `ensure` and `is` on its world, and they are this library's, not a smaller copy: the same chain, `.not`, `ensure.soft`, `ensure.all`, `ensure.eventually`, `resolves`, `rejects`, the same `EnsureError` and the same failure text. What the world's adds is what the node declares:

- **the node's matchers**, from `defineMatcher`, on every chain (`.not`, `ensure.soft(...)` and `ensure.all(...)` too) and as values on `is`, typed from the node: `WorldOf<typeof node>["ensure"]` lists them beside the built-in ones. See [Assertion plugins](../../how-to/assertions/assertion-plugins.md);
- **the node's facets**, as `ensure.<facet>`;
- **the node's mode**: `assertions: { mode: "soft" }` makes the world's `ensure` collect, and the step or hook fails at its end with the `EnsureAggregateError` of [`ensure.all`](#collecting-a-whole-block-ensureall).

```ts
Then("the till balances", ({ state, ensure, is }) => {
  ensure(state.takings).toBeGreaterThan(0);                  // the library's matcher
  ensure(state.refunds).not.toHaveLength(3);                 // .not, as everywhere
  ensure(state.receipt).toMatchObject({ total: is.closeTo(4.5, 2) });
  ensure(state.drink).toBeOnTheMenu();                       // the node's matcher
});
```

The `ensure` and `is` that `@autometa/autometa` exports (also from `@autometa/autometa/assert`) are the same engine without the node: import them in code that is not a step or a hook (a helper, a page object, a fixture factory), or wherever the node's matchers and mode are not wanted. The samples on this page import `ensure` that way, so they are the library's matchers alone; destructure `ensure` from the world instead and they work the same, with the node's added. Everything on this page applies to both.

### Adding matchers: `extendEnsure`

A host that owns matchers of its own (this is how the suite tree adds a node's) gets an `ensure` that has them with `extendEnsure`. The matchers are on every chain it makes, `.not`, `ensure.soft`, `ensure.all`, `each`, `map`, `pluck`, `prop`, `resolves` and `ensure.eventually` included, and a matcher with a built-in's name replaces it in all of them.

```ts
import { EnsureError, extendEnsure } from "@autometa/assertions";

const ensure = extendEnsure({
  matchers: {
    // (subject, { isNot, label }, ...args): fail by throwing, and honour isNot yourself
    toBeEven(subject: number, { isNot }) {
      if ((subject % 2 === 0) === isNot) {
        throw new EnsureError({ matcher: "toBeEven", message: `${subject} is ${isNot ? "" : "not "}even`, actual: subject });
      }
    },
    // asynchronous: the verdict arrives later (see below)
    async toBeSoon(subject: number) {
      await settle();
      if (subject >= 10) throw new EnsureError({ matcher: "toBeSoon", message: `${subject} is not soon` });
    },
  },
});

(ensure(4) as any).toBeEven();
await (ensure(Promise.resolve(3)).resolves as any).not.toBeEven();
await (ensure.eventually(() => next(), { attempts: 5 }) as any).toBeEven();
```

The context also has `annotate(notes)`, for a package whose matcher hands its check to another library: it sets what the call's assertion record says (`name`, `label`, `args`, `mode: "polled"`, `attempts`, `delegate: "playwright"`), at once or before the verdict is in.

The chain types are not extended: a host that wants typed matchers adds them to the chain types itself, as the suite tree does for a node.

**Names.** A matcher cannot be named like a member the engine uses itself: `not`, `value`, `tap`, `map`, `each`, `pluck`, `prop`, `rejects`, `resolves`, `then` (which would make a chain a promise), and the chain's internals (`fail`, `state`, ...). `extendEnsure` throws a `MatcherDefinitionError` ([AM5002](../technical/error-codes.md#am5002)) when it is called, rather than let a matcher called `fail` quietly replace how a failure is raised. The list is read from the chain, so it cannot drift: `reservedMatcherNames()` returns it and `isReservedMatcherName(name)` asks. The built-in matchers (`toBe`, `toEqual`, ...) are not reserved, so a host may replace one.

```ts
extendEnsure({ matchers: { fail: () => undefined } });
// MatcherDefinitionError: AM5002: the matcher "fail" cannot be added to ensure: the name belongs to the chain ...
extendEnsure({ matchers: { toEqual: (subject, context, expected) => { /* a case-insensitive toEqual */ } } }); // fine
```

**A hard chain that is collected.** `ensure.soft(subject)` has no `.value`. A host whose own `ensure` collects (a suite-tree soft node's) uses `ensure.soft.readable(subject)`: a hard chain whose failure is collected as `ensure.soft` collects it. A failed check ends the chain: what is chained after it does not run, and `.value` of it throws the failure (listed once). `.value` after checks that passed is the subject, also on the chains `.not`, a matcher, `resolves` and `rejects` give back.

```ts
ensure.all(() => {
  ensure.soft.readable("abc").toContain("x").toContain("y"); // reports toContain("x") only
  ensure.soft.readable(undefined as string | undefined).toBeDefined().value.length; // throws the toBeDefined failure
});
```

The chain's promises are the engine's own (an un-awaited `resolves` still fails the step with AM5001).

The call of an asynchronous matcher returns a chain that can be awaited, as can every chain made from it (`.not`, `as`, `prop`, a later matcher): the `await` waits for the verdicts before it, gives the chain back, and rejects there with the first that failed (where failures are collected, it lists the failure and does not throw). The verdict handed to `track` then resolves, so an awaited failure is reported once. An asynchronous matcher's verdict belongs to the `ensure.all` block the chain was made in, which waits for it before it reports (and so returns a promise, even for a synchronous callback: `await` it; a step that does not fails with `AM5001`). Outside a block the verdict goes to the extension's `track(verdict)` function; with none, the call throws a `TypeError` that says to use a block. In the callback of `toSatisfyAll` and `toSatisfyAny`, which need each element's verdict at once, an asynchronous matcher throws a `TypeError`. `insideAll()` says whether a block is running, for a host that collects in a scope of its own.

## Core Assertions

### Equality

```ts
ensure(value).toBe(expected);
ensure(value).toEqual(expected); // Deep equality
ensure(value).toStrictEqual(expected); // Strict deep equality
```

`toEqual` compares what the values hold: a property that is `undefined` equals a missing one, a hole in an array
equals `undefined`, and a class instance equals a plain object with the same fields. `toStrictEqual` tells all three
apart, at any depth, as Jest's does. It compares the constructor of each pair of objects, so an instance equals only
an instance of the same class. A [matcher value](#matcher-values-is) decides for itself.

```ts
class Order {
  drink = "Latte";
}

ensure(new Order()).toEqual({ drink: "Latte" });
ensure(new Order()).not.toStrictEqual({ drink: "Latte" });
ensure(new Order()).toStrictEqual(new Order());
ensure({ order: new Order() }).toStrictEqual({ order: is.any(Order) });
ensure({ drink: "Latte" }).not.toStrictEqual({ drink: "Latte", note: undefined });
```

### Truthiness

```ts
ensure(value).toBeTruthy();
ensure(value).toBeFalsy();
ensure(value).toBeDefined();
ensure(value).toBeUndefined();
ensure(value).toBeNull();
```

### Types

```ts
ensure(value).toBeTypeOf("string");
ensure(value).toBeInstanceOf(MyClass);
```

### Collections

```ts
ensure(array).toHaveLength(3);
ensure(array).toHaveLength({ min: 1, max: 3 });
ensure(array).toContainEqual(item);
ensure(array).toBeArrayContaining([1, 2]);
ensure(object).toBeObjectContaining({ id: 1 });
```

Matchers that name the element at fault, such as `toSatisfyAll`, `toContainExactly`, `toBeSorted` and
`toHaveUniqueItems`, are in [Collection matchers that explain themselves](#collection-matchers-that-explain-themselves).

### Objects and properties

#### `toMatchObject(expected)`

A recursive partial match: only the keys in `expected` are compared, and nested objects are matched as subsets
too. Arrays are matched element by element (same length, each element a subset).

```ts
// response body: { ticket: "T-1001", status: "queued", items: [{ name: "Flat White", milk: "oat" }],
//                  history: [{ status: "queued" }], total: 3.2, createdAt: "..." }
ensure(response.data).toMatchObject({
  status: "queued",
  items: [{ name: "Flat White", milk: "oat" }],
  history: [{ status: "queued" }],
}); // passes: ticket, total and createdAt are ignored

ensure(rows).toMatchObject([{ id: 1 }, { id: 2 }]); // arrays: same length, each element a subset
```

When it fails, the message shows the expected subset, the received value and a diff:

```ts
const order = {
  ticket: "T-1001",
  status: "queued",
  items: [{ name: "Flat White", milk: "oat" }],
  history: [{ status: "queued" }],
};

ensure(order, { label: "order body" }).toMatchObject({ status: "ready" });
```

```text
EnsureError: ensure(received).toMatchObject(expected)
Object does not match the provided subset

Expected: {"status": "ready"}
Received: {"history": [{"status": "queued"}], "items": [{"milk": "oat", "name": "Flat White"}], "status": "queued", "ticket": "T-1001"}

- Expected
+ Received

  Object {
-   "status": "ready",
+   "history": Array [
+     Object {
+       "status": "queued",
+     },
+   ],
+   "items": Array [
+     Object {
+       "milk": "oat",
+       "name": "Flat White",
+     },
+   ],
+   "status": "queued",
+   "ticket": "T-1001",
  }

Received order body: {
  history: [ { status: 'queued' } ],
  items: [ { milk: 'oat', name: 'Flat White' } ],
  status: 'queued',
  ticket: 'T-1001'
}
```

An array with a different length fails the same way (`ensure([{ id: 1 }, { id: 2 }]).toMatchObject([{ id: 1 }])`).

`toMatchObject` uses the same comparison as `toBeObjectContaining`; the difference is that it accepts an array as the
expected value and reports failures under its own name, which makes ported `expect(...).toMatchObject(...)` calls a
drop-in replacement.

#### `toHaveProperty(path, value?)`

Checks that a property exists at a path: a dot / bracket string (`"items[0].name"`) or an array of keys (for keys that
contain dots). With a second argument, the value at that path must also deep-equal it.

```ts
ensure(response.data).toHaveProperty("ticket"); // exists
ensure(response.data).toHaveProperty("items[0].milk", "oat"); // exists and deep-equals
ensure(response.data).toHaveProperty(["history", 0, "status"], "queued"); // key array, no parsing
ensure(response.data).toHaveProperty(["meta", "x.y"], 1); // a key that contains a dot
ensure(response.data).not.toHaveProperty("pickupCode"); // does not exist
```

The value is checked only when the second argument is passed, so `toHaveProperty("a", undefined)` asserts that `a`
exists and is `undefined`.

A wrong value shows the value that was found at the path (`ensure(order).toHaveProperty("items[0].milk", "almond")`,
with `order` from the `toMatchObject` example above):

```text
EnsureError: ensure(received).toHaveProperty(expected)
Property "items[0].milk" does not have the expected value

Expected: "almond"

Received (at "items[0].milk"): "oat"

Received: 'oat'
```

A missing path shows the whole object (`ensure(order).toHaveProperty("items[0].syrup")`):

```text
EnsureError: ensure(received).toHaveProperty(expected)
Expected property "items[0].syrup" to exist

Received object: {"history": [{"status": "queued"}], "items": [{"milk": "oat", "name": "Flat White"}], "status": "queued", "ticket": "T-1001"}

Received: {
  history: [ { status: 'queued' } ],
  items: [ { milk: 'oat', name: 'Flat White' } ],
  status: 'queued',
  ticket: 'T-1001'
}
```

And `.not.toHaveProperty("ticket")` fails with `Expected property "ticket" not to exist`, followed by
`Received (at "ticket"): "T-1001"`.

### Strings

```ts
ensure(message).toMatch(/not found/i); // RegExp test
ensure(message).toMatch("not found"); // substring
ensure(message).toContain("found"); // substring
ensure(["a", "b"]).toContain("a"); // strict element containment (use toContainEqual for deep equality)
ensure(message).toContain("FOUND", { ignoreCase: true });
```

Prefix, suffix, case, whitespace, line and format checks (`toStartWith`, `toEqualIgnoringCase`, `toMatchLines`,
`toBeUUID`, ...) are in [String matchers](#string-matchers), and date checks (`toBeWithin`, `toBeBefore`, ...) are in
[Date and time matchers](#date-and-time-matchers).

### Errors

#### `toThrow(expected?)`

Pass a function. It is called, and must throw. The optional argument narrows what counts:

```ts
ensure(() => parse("")).toThrow(); // anything thrown
ensure(() => parse("")).toThrow("empty input"); // message contains
ensure(() => parse("")).toThrow(/empty/); // message matches
ensure(() => parse("")).toThrow(ParseError); // instanceof, narrows the chain value
ensure(() => parse("")).toThrow(new ParseError("empty input")); // message equals
```

The chain continues with the thrown error, typed by the class you passed:

```ts
const error = ensure(() => parse("")).toThrow(ParseError).value; // ParseError
ensure(() => requireUser(undefined)).toThrow(TypeError).prop("message").toMatch(/no user/);
```

A guard in a step, and the failure when the function returns normally:

```ts
function requireResponse(last: HTTPResponse | undefined) {
  if (!last) {
    throw new Error("No HTTP response recorded for the current scenario.");
  }
  return last;
}

Then("there is no response yet", ({ state }) => {
  ensure(() => requireResponse(state.has("last") ? state.last : undefined)).toThrow("No HTTP response recorded");
});
```

If the function returns instead, for example `ensure(() => 42).toThrow()`:

```text
EnsureError: ensure(received).toThrow(expected)
Expected function to throw, but it returned normally

Returned: 42

Received: 42
```

When something is thrown but does not match, for example `ensure(() => requireResponse(undefined)).toThrow(TypeError)`,
the message names the expectation and the thrown error (followed by its stack, trimmed here). A string or RegExp
expectation that does not match is reported the same way, with `Expected: "timed out"`:

```text
EnsureError: ensure(received).toThrow(expected)
The thrown error did not match the expectation

Expected: "instance of TypeError"

Thrown: [Error: No HTTP response recorded for the current scenario.]

Received: Error: No HTTP response recorded for the current scenario.
    at requireResponse (...)
```

#### `rejects.toThrow(expected?)`

Pass a promise, or a function returning one. It must reject, and the rejection reason is checked the same way as
`toThrow`:

```ts
await ensure(fetchUser("missing")).rejects.toThrow(NotFoundError);
await ensure(() => fetchUser("missing")).rejects.toThrow("not found");

// The chain continues with the rejection reason.
const rejection = await ensure(http.route("orders", "no-such-ticket").get()).rejects.toThrow(HTTPError);
rejection.toHaveProperty("response.status", 404);
```

When the promise resolves instead (`await ensure(Promise.resolve({ status: 200 })).rejects.toThrow(Error)`):

```text
EnsureError: ensure(received).rejects.toThrow(expected)
Expected promise to reject, but it resolved

Expected: "instance of Error"

Resolved with: {"status": 200}

Received: { status: 200 }
```

`rejects` is async: always `await` it (see [forgotten awaits](#forgotten-awaits-are-caught)).

`.not` composes as you would expect: `ensure(fn).not.toThrow()` asserts the function returns, and
`await ensure(promise).not.rejects.toThrow()` asserts the promise resolves. Passing a value that is not a function (or
not a promise for `rejects`) is a usage error and always fails. If a function passed to `rejects` throws synchronously,
that counts as a rejection.

All of these matchers support `{ label }` and `.not`. A failed matcher throws
an `EnsureError` (from `@autometa/assertions`) whose `matcher` property is the matcher name (`"toMatchObject"`,
`"toHaveProperty"`, `"toThrow"`, `"rejects.toThrow"`, ...).

### Typing notes

`toBe` accepts the widened primitive of the received type, so comparing a literal union against a plain value from a
step argument does not need a cast or an explicit `ensure<string>(...)`:

```ts
type OrderStatus = "queued" | "brewing" | "ready";

Then("the order status is {string}", (status: string, { state }) => {
  const order: { status: OrderStatus } = state.order;
  ensure(order.status).toBe(status); // compiles: status is a string
  ensure(order.status).not.toBe("ready"); // exact literals keep compiling
});

Then("the last response status is {int}", (code: number, { state }) => {
  ensure(state.last.status).toBe(code); // status: a numeric literal union (StatusCode)
});
```

Widening stays within the same primitive, and object types are not widened:

```ts
ensure(order.status).toBe(404); // compile error: a number can never equal an OrderStatus
ensure(response.status).toBe("201"); // compile error: a string can never equal a status code
ensure({ id: order.id }).toBe({ id: 1 }); // compile error: id is a string
```

At runtime `toBe` is still strict (`Object.is`) equality, and a failure looks like:

```text
EnsureError: ensure(received).toBe(expected)
Expected values to be strictly equal

Expected: "ready"
Received: "queued"

```

`toEqual` and `toStrictEqual` accept any expected value, so they never needed a cast. To have the compiler check an
expected shape that contains matcher values, see [Checking matcher values against the type](#checking-matcher-values-against-the-type).

`toBeDefined()` narrows the chain (and `.value`) to `NonNullable<T>`, and `toBeTruthy()` narrows away
`null`, `undefined`, `false`, `0` and `""`:

```ts
const user = ensure(maybeUser).toBeDefined().value; // User
```

### Array helpers

For common “assert each row / each field” patterns, `ensure` provides a small set of array/object helpers:

```ts
ensure(items)
  .pluck("item", { label: "Inventory item should be a string." })
  .each((item) => item.toBeTypeOf("string"));

ensure(items)
  .map((row) => row.quantity)
  .each((quantity) => quantity.toBeTypeOf("number"));
```

To run your own check without changing the current value, use `tap(...)`:

```ts
ensure(items)
  .pluck("item")
  .tap((values) => assertInventoryItems(values))   // your own function; the chain's value is unchanged
  .each((item) => item.toBeTypeOf("string"));
```

Notes:

- `each(...)` propagates the current label and appends `(index N)` automatically.
- `tap(...)` is non-transforming: it executes your callback and returns the same chain value.
- If your value is already typed (e.g. `InventoryRow[]`), `ensure(items).toBeInstanceOf(Array)` preserves that typing (it won’t collapse element types to `unknown`).
- The `EnsureChain` passed to `each(...)` callbacks is the base chain (a node's facets live on the world's `ensure.<facet>`, not on per-element chains).

### Table matchers

`toMatchTable`, `toMatchTableInAnyOrder` and `toContainTableRows` compare an array of objects with the table a step
received (or with rows built in code). Only the table's columns are compared, and a failure prints the rows as a
`-` / `+` table, then each wrong cell by path.

```ts
When("the open orders are listed", ({ table }) => {
  ensure(orders, { label: "orders" }).toMatchTable(table!);        // exactly these rows, in order
  ensure(orders).toMatchTableInAnyOrder(table!);                    // exactly these rows, any order
  ensure(orders).toContainTableRows(table!);                        // these rows appear; extras are fine
});

// Rows built in code compare by value, so a cell may be a matcher value.
ensure(orders).toMatchTable([{ drink: "Latte", ticket: is.stringMatching(/^TCK-\d+$/) }]);
```

```text
      | drink      | size | shots |
      | Flat White | M    | 2     |
    - | Latte      | L    | 1     |      table row 2
    + | Latte      | L    | 3     |      orders[1]

  orders[1].shots: expected 1, received 3
```

A feature table's cells are text (the number `2` matches the cell `"2"`), and the subject must be an array. How headers
match fields, the closest-row hint, and the failure output of all three matchers are in
[Data tables](./data-tables.md#comparing-a-table-with-real-data-the-table-matchers).

### Collection matchers that explain themselves

A check such as `expect(items.some(...)).toBe(true)` fails with `expected true, received false` and nothing else, and
an assertion inside a `for` loop stops at the first bad element. These matchers keep the context: the failure names the
element by index, says why it failed, and for the callback forms shows the inner assertion's own message. They accept
an array as the subject. Anything else fails, with or without `.not`, because `.not.toBeSorted()` on `undefined` would
otherwise pass for the wrong reason.

#### `toSatisfyAll(check)` and `toSatisfyAny(check)`

In a suite tree the callback's chain also has [the node's domain matchers](../../how-to/assertions/domain-matchers.md#on-every-element).

`check` is a matcher value (`is.*`) or a function that gets each element's chain and its index. The function passes by
not throwing: write the assertions you would have written in a loop. Returning `false` fails the element too, so a
plain predicate works as well (`(item) => item.value.total > 0`).

```ts
const orders = [
  { id: 1, total: 5.5, status: "paid" },
  { id: 2, total: -1, status: "paid" },
  { id: 3, total: 0, status: "open" },
];

// Every element passes, with the assertions you would have put in a loop.
ensure(orders).toSatisfyAll((order) => order.prop("total").toBeGreaterThan(-5));

// A matcher value works too, with the type checked against the element.
ensure(["Ada", "Grace"]).toSatisfyAll(is.any(String));
ensure(orders).toSatisfyAll(is.objectContaining({ status: is.any(String) }));

// At least one element passes.
ensure(orders).toSatisfyAny((order) => order.prop("status").toBe("open"));
ensure([1, "a"]).toSatisfyAny(is.any(String)); // is some element a string?
```

`toSatisfyAll` lists every element that failed, up to ten, and says how many more there are:

```ts
ensure(orders, { label: "orders" }).toSatisfyAll((order) => order.prop("total").toBeGreaterThan(0));
```

```text
ensure(received).toSatisfyAll(expected)
2 of 3 elements did not satisfy the callback.

orders[1]: {"id": 2, "status": "paid", "total": -1}
    toBeGreaterThan: Expected value to be greater than 0
    Expected: 0
    Received: -1

orders[2]: {"id": 3, "status": "open", "total": 0}
    toBeGreaterThan: Expected value to be greater than 0
    Expected: 0
    Received: 0

Received orders: [
  { id: 1, status: 'paid', total: 5.5 },
  { id: 2, status: 'paid', total: -1 },
  { id: 3, status: 'open', total: 0 }
]
```

With a matcher value the reason is the matcher's own name:

```ts
ensure(["Ada", 7, "Grace"], { label: "names" }).toSatisfyAll(is.any(String));
```

```text
1 of 3 elements did not satisfy Any<String>.

names[1]: 7
    does not match Any<String>
```

`toSatisfyAny` fails only when no element passes, and then it says why each one did not:

```ts
ensure(orders, { label: "orders" }).toSatisfyAny((order) => order.prop("status").toBe("shipped"));
```

```text
None of the 3 elements satisfied the callback.

orders[0]: {"id": 1, "status": "paid", "total": 5.5}
    toBe: Expected values to be strictly equal
    Expected: "shipped"
    Received: "paid"
    ...
```

Notes:

- A hole in a sparse array is an `undefined` element for every collection matcher: `ensure(new Array(1)).toContainExactly([])` fails, and `toBeSorted` reports the hole as a value it cannot compare.
- An empty array satisfies `toSatisfyAll` (there is nothing to fail) and never satisfies `toSatisfyAny`; the failure says "the array is empty".
- `.not.toSatisfyAll(check)` passes when at least one element fails. `.not.toSatisfyAny(check)` passes when none passes, and its failure names the elements that did.
- The chain a callback gets is always a hard chain, even inside `ensure.soft` and `ensure.all`, because the matcher needs to know whether the element failed. A plain `ensure(...)` written inside the callback is hard too. Soft chains inside the callback are not supported.
- The callback must be synchronous. One that returns a promise is a `TypeError`, so a forgotten `await` cannot pass silently. An error that is not an assertion failure (a `TypeError` in your code) is rethrown as it is.
- `toSatisfyAny` accepts any matcher value, whatever the element type, because asking "is some element a string?" of a `Array<string | number>` is the point. `toSatisfyAll` checks the matcher against the element type, as `toEqual` does.

#### `toContainExactly(items)`

The array holds exactly these items: no more, no fewer, any order. Duplicates count one for one. Items may be matcher
values, and each is paired with a distinct element, so `[is.any(String), "a"]` matches `["a", "b"]`.

```ts
ensure(["latte", "mocha", "espresso"]).toContainExactly(["espresso", "latte", "mocha"]);
ensure([1, 1, 2]).toContainExactly([2, 1, 1]);
ensure(users).toContainExactly([is.objectContaining({ role: "admin" }), { id: 2, role: "guest" }]);
```

The failure lists what is missing and what is unexpected, with the index of each unexpected element:

```ts
ensure(["latte", "mocha", "espresso"], { label: "menu" }).toContainExactly(["espresso", "latte", "tea"]);
```

```text
ensure(received).toContainExactly(expected)
The array does not contain exactly the expected items (order ignored): expected 3 items, received 3 items.

Expected: ["espresso", "latte", "tea"]
Received: ["latte", "mocha", "espresso"]

Missing from received (expected, but not found):
  - "tea"

Unexpected in received (found, but not expected):
  + [1] "mocha"
```

`.not.toContainExactly(items)` passes unless the array holds exactly those items. To check that some items are present
and extras are fine, use `toBeArrayContaining`.

#### `toContainInOrder(items)`

The items appear in this order. They need not be next to each other: other elements may sit between them (the items
are a subsequence of the array). Items may be matcher values.

```ts
ensure(["created", "paid", "packed", "shipped"]).toContainInOrder(["created", "packed", "shipped"]);
ensure(events).toContainInOrder([is.objectContaining({ type: "paid" }), is.objectContaining({ type: "shipped" })]);
```

The failure names the first expected item that is missing or out of place:

```ts
ensure(["created", "paid", "shipped"], { label: "events" }).toContainInOrder(["paid", "created"]);
```

```text
The array does not contain the expected items in order. Expected item 1 "created" comes after item 0 (at index 1), but it is only at index 0, before it.

Expected: ["paid", "created"]
Received: ["created", "paid", "shipped"]
```

When an item is not in the array at all, the message says so and where the earlier items were found
(`Expected item 1 "z" is not in the array. Item 0 was found, at index 0.`).

#### `toBeSorted({ by, order })`

Ascending by default; `order: "desc"` for descending. Equal neighbours are fine, and an empty or one-element array is
sorted. By default the elements are compared; with `by` (a property name, or a function) their keys are. Numbers,
bigints, strings and valid `Date`s can be compared. Strings compare by UTF-16 code unit, as `Array.prototype.sort` does.

```ts
ensure([1, 2, 2, 5]).toBeSorted();
ensure([5, 2, 2, 1]).toBeSorted({ order: "desc" });
ensure(items).toBeSorted({ by: "price" });
ensure(items).toBeSorted({ by: (item) => item.createdAt, order: "desc" }); // Dates, or ISO strings (compared as text)
```

`by` is typed against the element, so `by: "cost"` on an array of `{ price: number }` does not compile. The failure
shows the first pair that is out of order, and the keys when `by` was used:

```ts
ensure([{ price: 3 }, { price: 5 }, { price: 4 }], { label: "items" }).toBeSorted({ by: "price" });
```

```text
The array is not sorted ascending by `price`. The first pair out of order is items[1] and items[2]:

  items[1]: {"price": 5}  (`price`: 5)
  items[2]: {"price": 4}  (`price`: 4)
```

A key that cannot be compared (`undefined`, `NaN`, an object, or a number next to a string) is reported by index and
fails with or without `.not`: `Cannot compare received[1]: undefined is not a number, bigint, string or valid Date.`

#### `toHaveUniqueItems({ by })`

No two items are deeply equal, or, with `by`, no two items have equal keys (also compared deeply).

```ts
ensure([1, 2, 3]).toHaveUniqueItems();
ensure(rows).toHaveUniqueItems({ by: "id" });
ensure(rows).toHaveUniqueItems({ by: (row) => row.email.toLowerCase() });
```

```ts
ensure([{ id: "a1" }, { id: "b2" }, { id: "a1" }], { label: "rows" }).toHaveUniqueItems({ by: "id" });
```

```text
1 item repeats an earlier item (by `id`).

  rows[2] repeats rows[0], both have `id` "a1"
```

Without `by` the line reads `rows[2] repeats rows[0]: <the item>`. Each repeated item is listed, up to ten.

#### `toHaveLength(n | { min, max })` and `toBeEmpty()`

`toHaveLength` also takes a range. Give `min`, `max` or both; both ends are inclusive. It works on arrays and strings,
as `toHaveLength(n)` always has.

```ts
ensure(results).toHaveLength(3);                // exactly 3
ensure(results).toHaveLength({ min: 1 });       // at least one
ensure(results).toHaveLength({ min: 1, max: 3 }); // one to three
ensure(code).toHaveLength({ max: 8 });          // a string of at most 8 characters
```

```text
Length is 2 above the maximum: expected between 1 and 3 items, received 5

Expected: {"max": 3, "min": 1}
Received: 5
```

A range without `min` or `max`, a negative or fractional bound, or `min` above `max` fails with a message about the
range, so a typo in the test cannot read as a passing check.

`toBeEmpty()` accepts a string with no characters, an array, `Map`, `Set` or other iterable with no entries, or a
plain object with no own enumerable properties. Symbol keys count as properties too: an object with an enumerable
symbol key is not empty, and a non-enumerable one is ignored. A `length` property on an object is just a property. The
failure says how much there is (`but it has 3 items`, `2 characters`, `1 property`, `1 property` for a symbol key).
`ensure(errors).not.toBeEmpty()` is the way to say "at least one".

```ts
ensure(errors).toBeEmpty();
ensure("").toBeEmpty();
ensure(new Set()).toBeEmpty();
ensure(response.data).not.toBeEmpty();

// an object with an enumerable symbol key has one property, so it is not empty
const tag = Symbol("tag");
ensure({ [tag]: "draft" }).not.toBeEmpty();
ensure({ [tag]: "draft" }).toBeEmpty(); // fails: but it has 1 property
```

#### Keep going after a failing element

`each()` already walks every element. In hard mode it stops at the first failure; in `ensure.soft` and `ensure.all` it
carries on and reports each failing element with its index in the label:

```ts
ensure.all(() => {
  ensure.soft(rows, { label: "row" }).each((row) => row.prop("email").toBeEmail());
});
// 2 assertions failed
//  1) toBeEmail [row (index 1)]
//  2) toBeEmail [row (index 3)]
```

Use `toSatisfyAll` when you want one failure that lists every bad element; use soft `each` when you want one failure per element.

### String matchers

#### Text checks

```ts
ensure(message).toContain("shipped", { ignoreCase: true }); // "Order SHIPPED" passes
ensure(message).toStartWith("Order #");
ensure(filename).toEndWith(".csv");
ensure(status).toEqualIgnoringCase("Completed");
ensure(html).toEqualIgnoringWhitespace("<p>Hello</p>");
ensure(log).toMatchLines(["Starting", /^Listening on \d+$/, is.stringContaining("Ready")]);
```

These remove the hand-written `toLowerCase()` comparisons. Each takes a string subject: a subject of another type fails
with `Expected value to be a string`, with or without `.not`.

- **`toContain(text, { ignoreCase })`.** Substring containment, optionally without regard to case. `ignoreCase` applies to strings; for an array subject it is an error, not ignored.
- **`toStartWith(prefix)` and `toEndWith(suffix)`.** The failure shows what the string does start or end with.
- **`toEqualIgnoringCase(expected)`.** Equal once both are lower-cased.
- **`toEqualIgnoringWhitespace(expected)`.** Every run of whitespace (spaces, tabs, line breaks) counts as one space and the ends are trimmed. `"a  b"` equals `"a\nb"`, but `"ab"` does not equal `"a b"`.
- **`toMatchLines([...])`.** The string has exactly these lines, in order. A line is the exact text, a `RegExp` or a matcher value. One trailing line break is ignored, and `\r\n` counts as a line break.

```ts
ensure("Order #12 shipped", { label: "message" }).toStartWith("Shipment");
```

```text
Expected string to start with the prefix

Expected: "Shipment"
Received: "Order #12 shipped"

It starts with "Order #1".
```

```ts
ensure("Starting\nListening on 8080\nReady\n", { label: "log" })
  .toMatchLines(["Starting", /^Stopped/, "Ready", "Done"]);
```

```text
The string does not have the expected lines: expected 4 lines, received 3 lines, and 2 differ.

  line 2
    - expected: /^Stopped/
    + received: "Listening on 8080"
  line 4
    - expected: "Done"
    + received: (no line)
```

`.not` works on all of them: `ensure(name).not.toStartWith("test-")`, `ensure(a).not.toEqualIgnoringCase(b)`.

#### Format checks

```ts
ensure(body).toBeJSON();
ensure(order.id).toBeUUID();
ensure(user.email).toBeEmail();
ensure(link.href).toBeURL();
```

Each says which part of the string is wrong, then shows what a valid one looks like:

```ts
ensure("ada@example").toBeEmail();
```

```text
Expected string to be an email address

Received: "ada@example"

The domain has no dot. An email address is a local part, an @ and a domain with at least one dot, like ada@example.com.
```

- **`toBeJSON()`.** The string parses with `JSON.parse`. The failure carries the parser's message: `It does not parse: Expected double-quoted property name in JSON at position 9 (line 1 column 10).`
- **`toBeUUID()`.** An RFC 9562 UUID: 8-4-4-4-12 hex digits in any letter case, version 1 to 8, variant 8, 9, a or b. The nil UUID (all zeros) and the max UUID (all `f`) are accepted. A string with the layout but a bad version digit (such as `11111111-1111-1111-1111-111111111111`) is reported as such.
- **`toBeEmail()`.** `local@domain.tld`, using the characters a browser's email input accepts, and requiring a dot in the domain.
- **`toBeURL()`.** An absolute URL that `new URL` parses and that has a host (`https://example.com/a?b=1`, `http://localhost:3000`), or a `file:` URL. `example.com/path` is not absolute and `mailto:ada@example.com` has no host.

### Date and time matchers

These take a `Date`, an ISO 8601 string (`2026-01-31`, `2026-01-31T10:00:00Z`, `2026-01-31T10:00:00.250+01:00`) or epoch
milliseconds, for the subject and for the expected values alike, so a `Date` field and an API's ISO string compare
without conversion. A string without an offset is read the way `Date.parse` reads it: a date alone as UTC, a date and
time as local time. Put the offset (`Z`) in test data to keep it independent of the machine. A value that is not a
date, such as `"yesterday"`, an invalid `Date`, or a day that does not exist (`"2026-02-30"`, `"2026-01-01T24:00:00Z"`), fails
with or without `.not` and says what it could not read. Month, day (leap years included), hour, minute and second
are range-checked, so `"2026-02-30"` is never read as 2 March.

```ts
ensure(order.createdAt).toBeWithin(new Date(), { seconds: 5 });
ensure(order.createdAt).toBeBefore(order.shippedAt);
ensure(job.finishedAt).toBeAfter(job.startedAt);
ensure(event.at).toBeBetween(windowStart, windowEnd);
ensure(order.createdAt).toBeSameDay("2026-01-01T10:00:00Z", "Europe/Dublin");
```

- **`toBeWithin(expected, { ms | seconds | minutes })`.** No further from `expected` than the tolerance, inclusive. Give exactly one unit; two, none or a negative number is an error (and does not compile). It replaces the `toBeDateWithTolerance` helper that production suites copy around.
- **`toBeBefore(expected)` and `toBeAfter(expected)`.** Strict: the same instant fails.
- **`toBeBetween(start, end)`.** At or after `start` and at or before `end`. A `start` after `end` is an error.
- **`toBeSameDay(expected, timeZone?)`.** Both fall on the same calendar day in `timeZone`, an IANA name such as `Europe/Dublin` or `Asia/Tokyo`. The default is UTC, so the result does not depend on the machine the test runs on. An unknown time zone is an error.

The failure states the gap, as people say it, and prints both instants in UTC:

```ts
ensure("2026-01-01T12:02:18Z").toBeWithin("2026-01-01T12:00:00Z", { seconds: 5 });
```

```text
Expected the received date to be within 5s of the expected date, but it is 2m 13s later than allowed.

Expected: "2026-01-01T12:00:00.000Z"
Received: "2026-01-01T12:02:18.000Z"

Difference: 2m 18s (received is later); allowed: 5s.
```

```ts
ensure("2026-01-01T12:00:03Z").toBeBefore("2026-01-01T12:00:00Z");
// Expected the received date to be before the expected date, but it is 3s later.

ensure("2026-01-01T12:00:03Z").toBeBetween("2026-01-01T12:00:05Z", "2026-01-01T12:10:00Z");
// Expected the received date to be between the start and the end (both inclusive), but it is 2s before the start.

ensure("2026-01-03T10:00:00Z").toBeSameDay("2026-01-01T10:00:00Z");
// Expected the received date to be on the same day as the expected date in UTC, but it is 2 days later.
// Received falls on 2026-01-03 and expected on 2026-01-01 in UTC.
```

Durations print as `2m 13s`, `1h 2m 3s` or `850ms`. `.not` says how far apart the dates are when it fails
(`not to be within 5s of the expected date, but it is 2s later`).

### Using the new matchers with `.not`, soft, `all`, `resolves` and `eventually`

Every matcher above is a chain method like the rest, so everything that wraps the chain wraps these too:

```ts
// .not
ensure(names).not.toHaveUniqueItems();
ensure(createdAt).not.toBeWithin(deadline, { minutes: 1 });

// ensure.soft and ensure.all collect every failure and report them together
ensure.all(() => {
  ensure(names, { label: "names" }).toBeSorted();
  ensure(greeting, { label: "greeting" }).toStartWith("Hello");
});

// resolves checks the awaited value
await ensure(api.listOrders()).resolves.toBeSorted({ by: "createdAt", order: "desc" });

// eventually retries until the matcher passes
await ensure
  .eventually(() => api.listOrders(), { timeout: "30s", interval: "500ms" })
  .toSatisfyAll(is.objectContaining({ status: "shipped" }));
```

```text
2 assertions failed

1) toBeSorted [names]
   ensure(received).toBeSorted(expected)
   The array is not sorted ascending. The first pair out of order is names[0] and names[1]:

     names[0]: "b"
     names[1]: "a"
   ...

2) toStartWith [greeting]
   ...
```

On a soft chain, a failed matcher does not narrow the subject and there is no `.value`, as for every matcher. On a hard
chain the string matchers narrow an `unknown` subject to `string` and the collection matchers narrow it to an array,
so `ensure(body).toBeUUID().value` is a `string`. Under `.not` the chain keeps the type it had.

## Matcher Values (`is.*`)

Some fields change on every run: ids, tickets, timestamps, totals with rounding. A matcher value stands in for the
exact value and says what the field has to look like instead. `is` has Jest's matcher names and meanings, so a Jest
`expect.objectContaining(...)` becomes `is.objectContaining(...)`.

```ts
import { is } from "@autometa/assertions"; // also exported from "@autometa/autometa/assert"
```

Matcher values work in every equality matcher (`toEqual`, `toStrictEqual`, `toMatchObject`, `toContainEqual`) and as
the value of `toHaveProperty(path, value)`, at any depth: inside objects, inside arrays, inside other matcher values.

```ts
Then("the order is queued", ({ state }) => {
  ensure(state.order, { label: "order" }).toMatchObject({
    id: is.stringMatching(/^[0-9a-f-]{36}$/),
    ticket: is.stringMatching(/^TCK-\d+$/),
    status: "queued",
    total: is.closeTo(4.5, 2),
    loyaltyEmail: null,
    items: is.arrayContaining([
      is.objectContaining({ name: "Flat White", milk: is.stringMatching(/^(oat|soy)$/) }),
    ]),
    history: [{ status: "queued", at: is.stringContaining("T") }],
  });
});
```

### The matcher values

| Matcher value                       | Matches                                                                                  |
| ----------------------------------- | ---------------------------------------------------------------------------------------- |
| `is.any(Ctor)`                      | any value of that type: `String`, `Number`, `Boolean`, `BigInt`, `Symbol`, `Function`, `Object`, `Array` or a class |
| `is.anything()`                     | any value except `null` and `undefined`                                                  |
| `is.objectContaining(sample)`       | an object with at least these properties, each equal to (or matching) the sample's value |
| `is.arrayContaining(items)`         | an array containing every item, in any order, with other items allowed                   |
| `is.stringContaining(text)`         | a string that includes `text`                                                            |
| `is.stringMatching(pattern)`        | a string that matches the `RegExp` (a string pattern is turned into a `RegExp`)          |
| `is.closeTo(n, digits = 2)`         | a number within `10 ** -digits / 2` of `n`                                               |
| `is.ignored()`                      | any value, or an absent property key on an object                                        |
| `is.present()`                      | any object property whose key exists (including `null` or `undefined`)                   |
| `is.absent()`                       | a property key that does not exist on the received object                                |
| `is.optional(matcher?)`             | an absent property, `undefined`, or a value equal to / matching `matcher`                |
| `is.nullable(matcher)`              | `null`, or a value equal to / matching `matcher`                                         |
| `is.arrayOf(matcher?, { length? })` | an array whose items all match `matcher` and whose length matches `length` (exact or `{ min?, max? }`) |
| `is.schema(stdSchema)`              | any value validated without issues by a synchronous Standard Schema v1 schema            |
| `is.toBeUUID()`                     | an RFC 9562 UUID string                                                                  |
| `is.toBeEmail()`                    | an email address string                                                                  |
| `is.toBeURL()`                      | an absolute URL string                                                                   |
| `is.toBeJSON()`                     | a string that parses as valid JSON                                                       |
| `is.not.objectContaining(sample)`   | anything `is.objectContaining(sample)` rejects                                           |
| `is.not.arrayContaining(items)`     | anything `is.arrayContaining(items)` rejects                                             |
| `is.not.stringContaining(text)`     | anything `is.stringContaining(text)` rejects                                             |
| `is.not.stringMatching(pattern)`    | anything `is.stringMatching(pattern)` rejects                                            |
| `is.not.closeTo(n, digits = 2)`     | a number `is.closeTo(n, digits)` rejects (a non-number never matches, as in Jest)        |
| `is.not.arrayOf(...)`, `is.not.schema(...)`, `is.not.toBeUUID()`, `is.not.toBeEmail()`, `is.not.toBeURL()`, `is.not.toBeJSON()` | inverses of the array, schema, and string-format matchers |

Examples of each:

```ts
// is.any(Ctor): the type matters, the value does not
ensure(body).toEqual({ id: is.any(String), total: is.any(Number), items: is.any(Array) });
ensure(body).toMatchObject({ createdAt: is.any(Date), handler: is.any(Function) });
ensure(body).toMatchObject({ barista: is.any(Barista) }); // instanceof, for your own classes

// is.anything(): present, whatever it is
ensure(body).toMatchObject({ ticket: is.anything() });
ensure({ ticket: null }).not.toMatchObject({ ticket: is.anything() }); // null is not "anything"

// is.objectContaining(sample): a subset of an object, at any depth
ensure(order).toEqual({
  id: "o-1",
  customer: is.objectContaining({ name: "Sam" }), // the customer may have more fields
  status: "queued",
});
ensure(order).toEqual(is.objectContaining({ status: "queued" })); // the matcher value can be the whole expectation

// is.arrayContaining(items): every item present, in any order
ensure(order.tags).toEqual(is.arrayContaining(["rush", "oat"]));
ensure(order.items).toEqual(is.arrayContaining([is.objectContaining({ name: "Mocha" })]));

// is.stringContaining / is.stringMatching
ensure(response).toMatchObject({
  message: is.stringContaining("queued"),
  ticket: is.stringMatching(/^TCK-\d+$/),
  traceId: is.stringMatching("^[0-9a-f]{16}$"), // a string pattern becomes a RegExp
});

// is.closeTo(n, digits): floating point totals
ensure({ total: 0.1 + 0.2 }).toEqual({ total: is.closeTo(0.3) }); // within 0.005
ensure({ total: 4.753 }).toEqual({ total: is.closeTo(4.75, 1) }); // within 0.05

// is.not.*: the inverses
ensure(order).toMatchObject({
  ticket: is.not.stringMatching(/^TEST-/),
  items: is.not.arrayContaining([is.objectContaining({ name: "Decaf" })]),
  customer: is.not.objectContaining({ banned: true }),
  total: is.not.closeTo(0),
});
```

Matcher values are plain data, so a failed run prints them readably (see below), and you can keep them in a shared
constant to reuse across steps:

```ts
const queuedOrder = {
  status: "queued",
  ticket: is.stringMatching(/^TCK-\d+$/),
  total: is.any(Number),
};

ensure(created).toMatchObject(queuedOrder);
ensure(fetched).toMatchObject(queuedOrder);
```

### Coming from Jest

The names and meanings are the same. Replace `expect.` with `is.`, and `expect.not.` with `is.not.`.

| Jest                                    | Autometa                              |
| --------------------------------------- | ------------------------------------- |
| `expect.any(String)`                    | `is.any(String)`                      |
| `expect.anything()`                     | `is.anything()`                       |
| `expect.objectContaining({ id: 1 })`    | `is.objectContaining({ id: 1 })`      |
| `expect.arrayContaining(["a"])`         | `is.arrayContaining(["a"])`           |
| `expect.stringContaining("x")`          | `is.stringContaining("x")`            |
| `expect.stringMatching(/x/)`            | `is.stringMatching(/x/)`              |
| `expect.closeTo(1.5, 2)`                | `is.closeTo(1.5, 2)`                  |
| `expect.not.objectContaining({ id: 1 })`| `is.not.objectContaining({ id: 1 })`  |
| `expect(a).toEqual(expect.objectContaining({ id: 1 }))` | `ensure(a).toEqual(is.objectContaining({ id: 1 }))` |

Before:

```ts
expect(order).toEqual({
  id: expect.any(String),
  items: expect.arrayContaining([expect.objectContaining({ name: "Mocha" })]),
});
```

After:

```ts
ensure(order).toEqual({
  id: is.any(String),
  items: is.arrayContaining([is.objectContaining({ name: "Mocha" })]),
});
```

Matcher values are Jest asymmetric matchers underneath (the same protocol), so they print the way Jest prints them and
their rules match Jest's. As in Jest, `toBe` and `toContain` compare by identity and do not honour matcher values; use
`toEqual` or `toContainEqual` (`ensure(list).toContainEqual(is.objectContaining({ id: 1 }))`).

### How a mismatch prints

The matcher value shows in the expected side, and fields that matched their matcher are left out of the diff, so the
`-` / `+` lines are the fields that actually differ:

```ts
ensure(order, { label: "order" }).toMatchObject({
  ticket: is.stringMatching(/^ORD-/),
  total: is.closeTo(4.5, 2),
  status: "queued",
  items: is.arrayContaining([is.objectContaining({ name: "Mocha" })]),
});
```

```text
EnsureError: ensure(received).toMatchObject(expected)
Object does not match the provided subset

Expected: {"items": ArrayContaining [ObjectContaining {"name": "Mocha"}], "status": "queued", "ticket": StringMatching /^ORD-/, "total": NumberCloseTo 4.5 (2 digits)}
Received: {"history": [{"at": "2026-12-04T10:00:00Z", "status": "queued"}], "id": "5b1c", "items": [{"milk": "oat", "name": "Flat White"}], "status": "queued", "ticket": "TCK-1042", "total": 4.75}

- Expected
+ Received

  Object {
-   "items": ArrayContaining [
-     ObjectContaining {
-       "name": "Mocha",
+   "history": Array [
+     Object {
+       "at": "2026-12-04T10:00:00Z",
+       "status": "queued",
+     },
+   ],
+   "id": "5b1c",
+   "items": Array [
+     Object {
+       "milk": "oat",
+       "name": "Flat White",
      },
    ],
    "status": "queued",
-   "ticket": StringMatching /^ORD-/,
-   "total": NumberCloseTo 4.5 (2 digits),
+   "ticket": "TCK-1042",
+   "total": 4.75,
  }

Received order: {
  history: [ { at: '2026-12-04T10:00:00Z', status: 'queued' } ],
  ...
}
```

A single field reads like this:

```text
ensure({ n: 3 }).toEqual({ n: is.any(String) })

Expected: {"n": Any<String>}
Received: {"n": 3}

  Object {
-   "n": Any<String>,
+   "n": 3,
  }
```

The printed names are `Any<Type>`, `Anything`, `ObjectContaining {...}`, `ArrayContaining [...]`,
`StringContaining "..."`, `StringMatching /.../` and `NumberCloseTo n (d digits)`. The `is.not.*` forms print as
`ObjectNotContaining`, `ArrayNotContaining`, `StringNotContaining`, `StringNotMatching` and `NumberNotCloseTo`.

### Checking matcher values against the type

Matcher values are typed: `is.any(String)` is a `Matcher<string>`. `toEqual` and `toStrictEqual` accept any expected
value (as before), so a matcher value that cannot fit a field is not rejected by default. When you want the compiler
to check the expected shape against the subject, name the type argument:

```ts
import { is, type DeepExpected, type DeepPartialExpected } from "@autometa/assertions";

interface Order {
  id: string;
  total: number;
  note: string | null;
  items: { name: string; shots: number }[];
}

declare const order: Order;

ensure(order).toEqual<DeepExpected<Order>>({
  id: is.stringMatching(/^o-/), // ok: Matcher<string> on a string field
  total: is.closeTo(4.5), // ok
  note: null, // ok: a plain value is still a plain value
  items: [{ name: is.any(String), shots: 2 }],
});

ensure(order).toMatchObject<DeepPartialExpected<Order>>({
  total: is.any(String), // error: a Matcher<string> cannot accept a number
  note: is.any(String), // error: the field can also be null, so the matcher is too narrow
});
```

`DeepExpected<T>` is the exact form (for `toEqual` and `toStrictEqual`) and `DeepPartialExpected<T>` makes every field
optional (for `toMatchObject`). Without the type argument nothing changes, so existing suites keep compiling.

## Soft Assertions: `ensure.soft`

A normal `ensure(...)` stops the step at its first failure. When a step checks several independent things, that
hides the later failures until the first is fixed. `ensure.soft(subject)` takes the same arguments and has the same
matchers, but a failure is recorded and the step carries on. The failures are reported together when the step ends.

```ts
Then("the dashboard totals are correct", async ({ app }) => {
  const totals = await app.dashboard.totals();

  ensure.soft(totals.issues, { label: "totals.issues" }).toBe(9);
  ensure.soft(totals.cities, { label: "totals.cities" }).toBe(3);
  ensure.soft(totals.chunks, { label: "totals.chunks" }).toBe(8);
});
```

If the first and third checks fail, the step fails once, naming both (the second passed, so it is not listed):

```text
2 assertions failed

1) toBe [totals.issues]
   ensure(received).toBe(expected)
   Expected values to be strictly equal

   Expected: 9
   Received: 2

   Received totals.issues: 2

2) toBe [totals.chunks]
   ensure(received).toBe(expected)
   Expected values to be strictly equal

   Expected: 8
   Received: 4

   Received totals.chunks: 4
```

A few rules:

- **Hard stays the default.** Plain `ensure(x)` still throws at its first failure, in steps and everywhere else.
  Soft is something you ask for, per assertion.
- **The soft chain has no `.value` and does not narrow.** A failed check does not stop the next one, so there is no
  guarantee that `toBeDefined()` held. If you need the value after the check, use a hard `ensure`.
- **Everything else is the same**: `.not`, `{ label }`, `tap`, `pluck`, `map`, `each` (every failing element is
  collected, not only the first), `rejects.toThrow` and matcher values.
- **Function subjects work**: `ensure.soft(() => JSON.parse(body)).toThrow()` runs the function and checks that it
  throws, as the hard form does.
- **Async checks collect too**: `await ensure.soft(promise).resolves.toEqual(...)` and
  `await ensure.soft.eventually(producer, options).toBe(...)` record their failure instead of throwing
  ([details](#eventually-with-soft-and-all)).
- **An error that is not an assertion failure** (a `TypeError` in your own code, a rejected HTTP call) is not
  swallowed. It ends the step, and it is listed last, after the soft failures collected so far, as `unexpected error`.

```ts
Then("the order is correct", ({ state }) => {
  ensure.soft(state.order.status, { label: "status" }).toBe("ready"); // fails, collected
  ensure.soft(state.order.items, { label: "items" }).toHaveLength(2); // fails, collected
  ensure(state.order.id).toBe("o-1"); // hard: if this fails the step ends here, and the two above are listed with it
});
```

### Where a soft failure goes

A soft assertion needs somewhere to collect its failure. It uses the first of these that exists:

1. **An enclosing `ensure.all(...)` block** (below). The block reports at its end.
2. **The running step.** The runner finishes each step by throwing one aggregated error if anything was collected,
   with the failures in the order they happened. Each step collects on its own.
3. **Nothing.** Outside a step and a block (a unit test, a script, a before or after hook) `ensure.soft` throws at the
   first failure, exactly like `ensure`. A failure is never dropped silently.

```ts
// In a unit test, or any code with no step and no ensure.all: hard.
ensure.soft(1).toBe(2); // throws EnsureError now
```

:::note Hooks
Soft failures are collected for a step, not for a hook, so `ensure.soft` in a hook is hard. Wrap the checks in
`ensure.all(...)` when a hook needs to collect. In a [suite tree](../../guide/suite-tree.md), a node declared with
`assertions: { mode: "soft" }` collects in its hooks too: its world's `ensure` is soft there.
:::

## Collecting a Whole Block: `ensure.all`

`ensure.all(callback)` runs a block, collects every failed assertion in it, hard ones included, and throws one
aggregated error at the end. Use it when the checks are already written as plain `ensure(...)` calls, or when you are
not in a step.

```ts
ensure.all(() => {
  ensure(order.status, { label: "status" }).toBe("ready");
  ensure(order.items, { label: "items" }).toHaveLength(2);
  ensure(order.ticket, { label: "ticket" }).toMatch(/^TCK-/);
});
```

If `status` and `items` fail, the error lists both and the ticket check still ran:

```text
2 assertions failed

1) toBe [status]
   ...
2) toHaveLength [items]
   ...
```

- **Return value**: when nothing fails, `ensure.all` returns what the callback returned, so it can build a value.
  Checks inside use hard `ensure`, so `.value` and narrowing work. A failed check ends its own chain: the rest of that
  chain does not run, and `.value` of it throws the failure, which ends the block with everything collected so far.

  ```ts
  const { id, status } = ensure.all(() => {
    ensure(response.status).toBe(201);
    return ensure(response.body).toMatchObject({ id: is.any(String) }).value;
  });
  ```

- **Async**: pass an async callback and `ensure.all` returns a promise. The block collects across awaits, and
  concurrent blocks do not mix their failures.

  ```ts
  await ensure.all(async () => {
    const order = await api.get(`/orders/${id}`);
    ensure(order.status).toBe("ready");
    const history = await api.get(`/orders/${id}/history`);
    ensure(history).toHaveLength(3);
  });
  ```

- **Soft and hard mix**: `ensure.soft` inside a block collects into the block, so the block reports at its own end
  rather than at the end of the step.
- **Nested blocks**: an inner block does not throw on its own when an outer block is collecting; its failures join
  the outer block, which reports once.
- **An error that is not an assertion**: it ends the block at once (there is no sensible way to continue), and it is
  listed last as `unexpected error`, after the failures collected before it. When nothing had failed, it is rethrown
  exactly as it was.

  ```ts
  ensure.all(() => {
    ensure(order.status, { label: "status" }).toBe("ready"); // fails, collected
    ensure(order.items, { label: "items" }).toHaveLength(2); // fails, collected
    order.customer.id; // TypeError: ends the block
  });
  ```

  ```text
  3 assertions failed

  1) toBe [status]
     ...
  2) toHaveLength [items]
     ...
  3) unexpected error
     TypeError: Cannot read properties of undefined (reading 'id')
  ```

- **Keep the block's chains inside it.** A chain created in a block and used after the block ended throws instead of
  dropping its failure.

### Reading the failures from code

The aggregated error is an `EnsureAggregateError` (from `@autometa/assertions`). Its `failures` list is structured, so a
reporter or a custom step can use it without parsing the message:

```ts
import { EnsureAggregateError } from "@autometa/assertions";

try {
  ensure.all(() => {
    ensure(order.status, { label: "status" }).toBe("ready");
  });
} catch (error) {
  if (error instanceof EnsureAggregateError) {
    for (const failure of error.failures) {
      console.log(failure.index, failure.kind, failure.matcher, failure.label);
      // 0 "assertion" "toBe" "status"
      // failure.message is the single failure's message; failure.error is the original EnsureError
    }
  }
}
```

Each `SoftFailure` has `index` (position in the scope, from 0), `kind` (`"assertion"` for a failed matcher, `"error"`
for an unexpected error that ended the scope), `matcher`, `label`, `message` and the original `error`.

### Limits

- `toBe` and `toContain` use identity, so they do not take matcher values (use `toEqual` / `toContainEqual`).
- On a suite-tree world, a facet cannot take the name `soft`, `all`, `eventually`, `not`, `always`, `world` or `http`
  ([AM2502](../technical/error-codes.md#am2502)).
- Every aggregated failure includes its full diff, so a block with many failures on large objects is long. Prefer
  small, targeted subjects for soft checks.

## Async Assertions: `resolves`, `rejects` and `ensure.eventually`

Three tools for promises, and for things that are not ready yet:

| You want to check | Use |
| --- | --- |
| what a promise resolved to | `await ensure(promise).resolves.<matcher>(...)` |
| that a promise rejected, and why | `await ensure(promise).rejects.toThrow(...)` |
| a value that becomes right after a while (a job, a projection, a queue) | `await ensure.eventually(producer, { timeout, interval }).<matcher>(...)` |

All of them are async. **Await every one of them**: a step in which an async check is not awaited fails with
[an error that says so](#forgotten-awaits-are-caught).

### `resolves`

`resolves` awaits a promise (or a function that returns one), then checks the value with any matcher. It is the
async twin of `rejects`.

```ts
await ensure(fetchOrder("o-1")).resolves.toEqual({ id: "o-1", status: "ready" });
await ensure(() => fetchOrder("o-1")).resolves.toMatchObject({ status: "ready" }); // a function works too

// `.not` goes on either side of `resolves`
await ensure(fetchOrder("o-1")).not.resolves.toMatchObject({ status: "cancelled" });
await ensure(fetchOrder("o-1")).resolves.not.toMatchObject({ status: "cancelled" });
```

Every matcher of the chain is there, including [matcher values](#matcher-values-is) and the
[table matchers](#table-matchers):

```ts
await ensure(fetchOrder("o-1")).resolves.toMatchObject({
  id: is.stringMatching(/^o-\d+$/),
  total: is.closeTo(4.5, 1),
  items: is.arrayContaining([is.objectContaining({ drink: "Flat White" })]),
});

await ensure(listOrders()).resolves.toMatchTable(table);
await ensure(listOrders()).resolves.toContainTableRows(table);
```

The chain carries on with the resolved value, narrowed by what the matcher proved, so `.value` works as it does on a
synchronous chain:

```ts
const order = (await ensure(findOrder("o-1")).resolves.toBeDefined()).value; // Order, not Order | undefined
```

Navigation (`map`, `prop`, `each`, `pluck`) and `tap` stay on the synchronous chain: await the value first, then
walk it with `ensure(value)`.

**A promise that rejects fails the check**, with or without `.not`. `.not.resolves.toBe(1)` means "resolves to
something other than 1", never "does not resolve":

```text
EnsureError: ensure(received).resolves.toEqual(expected)
Expected promise to resolve, but it rejected

Rejected with: [Error: job not found]

Received: Error: job not found
    at ... (trimmed)
```

A value that is not a promise or a function is a usage error and always fails; in TypeScript it does not compile
(`ensure(5).resolves` has no matchers).

### `ensure.eventually`

```ts
await ensure.eventually(producer, { timeout: '30s', interval: '500ms' }).toMatchObject({ status: 'completed' });
```

`eventually` calls `producer`, checks what it returned with the matcher, and if the check fails it waits `interval`
and tries again, until the check passes or the budget is spent. It is the replacement for a `sleep` followed by an
assertion: it waits only as long as it must.

#### Waiting for a job to complete

The feature says what happens, in the language of the business, with no URLs or status codes:

```gherkin
Scenario: A contract repair finishes
  Given the repair of contract 4471 has been requested
  Then the repair completes within 30 seconds
```

The step says how to find out. The producer returns the job itself, not the HTTP response, so the matcher compares the
job's own fields:

```ts
Given("the repair of contract {int} has been requested", async (contractId: number, { app, state }) => {
  state.jobId = await app.repairs.request(contractId); // `repairs` hides the routes
});

Then("the repair completes within {int} seconds", async (seconds: number, { app, state }) => {
  await ensure
    .eventually(() => app.repairs.job(state.jobId), { timeout: `${seconds}s`, interval: '500ms' })
    .toMatchObject({ status: 'completed' });
});
```

If the job is still `running` when 30 seconds are up, the step fails and says what it last saw, how many times it
looked and how long it took:

```text
EventuallyError: ensure.eventually: toMatchObject did not pass after 61 attempts over 30.1s (the 30s timeout was reached)

Last value: { id: 'job-1', status: 'running' }

The matcher failed on it with:
  ensure(received).toMatchObject(expected)
  Object does not match the provided subset

  Expected: {"status": "completed"}
  Received: {"id": "job-1", "status": "running"}

  - Expected
  + Received

    Object {
  -   "status": "completed",
  +   "id": "job-1",
  +   "status": "running",
    }

```

The error is an `EventuallyError` (an `EnsureError`) with `attempts`, `elapsedMs`, `reason` (`"timeout"` or
`"attempts"`), `lastValue`, `lastError` and `lastFailure`, for reporters and for code that wants the facts.
`Last value:` and the error's `actual` are what the failed matcher showed of the last value: the value itself for the
built-in matchers, and a custom matcher's verdict `actual` for one that chose less (an HTTP matcher shows a response's
status or the header asked about, never the response, which holds its request's headers). `lastValue` holds the value as
it was, for code; it is not enumerable, so a reporter that prints the error does not print it.

#### Options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `timeout` | `Duration` | none | Overall budget. |
| `attempts` | `number` | none | The most times the producer is called (an integer of at least 1). |
| `interval` | `Duration \| (attempt: number) => Duration` | `1000` ms | The wait between attempts. A function receives the 1-based number of the attempt that just ended. |
| `label` | `string` | none | Names the subject in failures, like `ensure(x, { label })`. |

- **At least one of `timeout` and `attempts` is required**, so a wait can never run forever. Without either, the check
  fails at once, saying so.
- **A `Duration`** is milliseconds as a number, a string with a unit (`'500ms'`, `'30s'`, `'2m'`, `'1.5h'`), or the
  `{ duration: 2, unit: 's' }` form the step timeouts use. A string that is not a duration (`'30 seconds'`) is rejected
  with an error that lists the accepted forms. It does not wait zero time.
- **The wait never goes past the deadline.** When less time is left than the interval, `eventually` waits for what is
  left and makes one last attempt right at the deadline.
- **The scenario timeout still applies.** Keep `timeout` inside `test.timeout` in `autometa.config.ts`, which bounds
  the whole scenario ([when the step ends](#when-the-step-ends)).

#### A producer that throws

A producer that throws, or returns a rejected promise, counts as a failed attempt, and `eventually` tries again. That
is what you want while a service is still starting up:

```ts
await ensure
  .eventually(() => app.repairs.job(state.jobId), { timeout: '30s', interval: '500ms' }) // 503 now and then: fine
  .toMatchObject({ status: 'completed' });
```

If the last attempt threw, the failure shows the error in place of a value:

```text
EventuallyError: ensure.eventually: toMatchObject did not pass after 3 attempts over 23ms (the maximum number of attempts was reached)

Last attempt threw: Error: repair service answered 503
```

An error thrown by the matcher itself, as opposed to a failed check (a `TypeError` in a custom matcher), is a bug in
the test: it stops the wait at once and is thrown unchanged.

#### Every matcher, and `.not`

`eventually` offers the same matchers as `resolves`: `toMatchObject`, `toEqual`, `toHaveLength`, `toBeGreaterThan`, the
table matchers, matcher values and the rest. `.not` retries until the negated check passes:

```ts
await ensure.eventually(() => app.repairs.job(id), opts).not.toMatchObject({ status: 'running' });
await ensure.eventually(() => app.queue.size(), opts).toBe(0);
await ensure.eventually(() => app.cities.search('Lisbon'), opts).toMatchTable(table);
```

`ensure.eventually(...)` has **no `.value`**, like a soft chain: the value that passed is not the value the
matcher would have narrowed it to when it failed, and the compiler says
`Property 'value' does not exist on type 'SoftChainInternal<…>'`. Read the value from the producer's own result when
you need it afterwards.

#### `eventually` with `soft` and `all`

By itself `ensure.eventually` is hard: its failure is thrown. Two things collect it instead:

- **`ensure.soft.eventually(...)`** records the failure in the running step, like `ensure.soft`, so the step goes on
  and fails at its end listing every failure.
- **An enclosing `ensure.all(async () => { ... })`** collects it like any other assertion in the block.

```ts
Then("the repair is reported", async ({ app, state }) => {
  await ensure.soft
    .eventually(() => app.repairs.job(state.jobId), { timeout: '5s', label: 'repair job' })
    .toMatchObject({ status: 'completed' });                                  // fails: collected, the step goes on
  ensure.soft(app.repairs.chunksOf(state.jobId), { label: 'chunks' }).toBe(5);   // fails: collected
});
```

```text
2 assertions failed

1) toMatchObject [repair job]
   ensure.eventually: toMatchObject did not pass after 11 attempts over 5s (the 5s timeout was reached)
   ...

2) toBe [chunks]
   ensure(received).toBe(expected)
   ...
```

Outside a step and a block, `ensure.soft.eventually` throws, like `ensure.soft`: nothing is dropped.

#### When the step ends

An `eventually` that is still waiting when its step ends (because it was never awaited, say) is stopped, so a poll
does not keep running, and holding the process, after its step is over.

A step that **times out** ends the same way. The executor abandons the handler (it cannot cancel it), but the step's
end-of-step work still runs: an awaited `eventually` is stopped at the moment the step fails, soft failures collected
so far are attached, and the step fails with the `ExecutionTimeoutError` as its error:

```ts
// The step is allowed 10 seconds; the poll would have run for 5 minutes.
Then("the repair job completes", { timeout: 10_000 }, async ({ app, state }) => {
  await ensure
    .eventually(() => app.repairs.job(state.jobId), { timeout: "5m", interval: "1s" })
    .toMatchObject({ status: "completed" });
});
```

```text
ExecutionTimeoutError: Step "Then the repair job completes" timed out after 10000ms
```

After those 10 seconds the job is not asked again. If the step-end work finds something to report (an un-awaited
assertion, collected soft failures), that error is the timeout error's `cause`. The scenario timeout is different:
it is the host runner's, and the runner does not give the step a chance to finish up, so keep step timeouts inside it
(`test.timeout` in `autometa.config.ts`).

### Forgotten awaits are caught

`await` is easy to forget, and the result is a test that cannot fail: the step ends, the check is still running
(or has already failed) with nobody listening, and the scenario passes.

```ts
Then("the repair completes", ({ app, state }) => {
  ensure.eventually(() => app.repairs.job(state.jobId), { timeout: '30s' })   // no await!
    .toMatchObject({ status: 'completed' });
});
```

Autometa catches this. When a step ends, every async check that was started in it (`resolves`, `rejects`,
`eventually`) must have been awaited, or the step fails with an `AM5001` error that names the matcher and the line
where it was written:

```text
UnawaitedAssertionError: AM5001: un-awaited assertion 'eventually.toMatchObject' at src/steps/repair.steps.ts:42
  it had not finished when the step ended
An async assertion can only fail the step when it is awaited: add `await` before it (or return it from the step).
```

The second line says how the check stood when the step ended, so you can tell a forgotten check that would have passed
from one that hid a failure:

```text
AM5001: un-awaited assertion 'resolves.toMatchObject' at src/steps/repair.steps.ts:43
  it had already failed: Object does not match the provided subset
```

When several checks were forgotten, one error lists them all, in order:

```text
AM5001: 2 un-awaited assertions
  1) 'resolves.toBe' at src/steps/repair.steps.ts:42: it had already passed, but nothing was waiting for the result
  2) 'eventually.toBe' at src/steps/repair.steps.ts:44: it had not finished when the step ended
An async assertion can only fail the step when it is awaited: add `await` before it (or return it from the step).
```

The error is an `UnawaitedAssertionError` with `code` (`"AM5001"`) and `unawaited` (each entry has `matcher`,
`location`, `state` and `failure`). If the step had already failed for another reason, that error is the `cause` and
the message says so.

**In a hook.** Hooks are held to the same rule: `Before`, `After`, the step, rule and feature hooks, and `BeforeRun`,
`BeforeAll`, `AfterAll` and `AfterRun`. A forgotten check fails the hook that made it, with the same error worded for a
hook, and the hook then fails as it would had it thrown: a `Before` hook's scenario runs no steps, and an `AfterAll`
failure fails the run while the scenarios keep their results.

```ts
Before(({ ensure }) => {
  ensure(seedOrders()).resolves.toHaveLength(2); // fails the hook with AM5001: await it
});
```

The `AM5xxx` range is for assertions and test quality; see [AM5001](../technical/error-codes.md#am5001) in the error-code registry.

**What counts as awaited.** A check is awaited as soon as anything takes its result: `await`, `.then`, `.catch`,
`.finally`, `Promise.all`, `Promise.race`, or returning it from the step (`return ensure(...)` from an arrow step).
It does not matter when the check settles. A check that fails and whose failure the step handles is awaited, not
forgotten, and so is one awaited long after another one's rejection was handled:

```ts
try {
  await ensure(fetchOrder("o-1")).resolves.toMatchObject({ status: "ready" });
} catch (error) {
  // handled: not a forgotten await
}
```

A check that is not awaited is never allowed to produce an unhandled rejection either. The step fails with `AM5001`.

**Where it cannot see.** The detection is a finalizer on the scope that `@autometa/executor` installs around each step
handler and each hook. A suite tree's `cleanup.add(...)` functions are checked too. So:

- **Outside a step or a hook there is no detection.** In a unit test, a script, or a callback that runs after the step
  or hook that made it has ended, an async check that is not awaited returns the matcher's own promise and passes
  silently when forgotten. The `@typescript-eslint/no-floating-promises` lint rule covers that code.
- **A step that is not run by the Autometa runner** (your own use of `@autometa/assertions` in a Jest or Vitest test)
  has no scope either.
- It sees what happens to the promise, not what you meant. `void ensure(...).resolves.toBe(1)` is a deliberate
  fire-and-forget, and is flagged all the same: await it.
- A check that is awaited by code that itself is never awaited (an `async` helper whose promise is dropped) is awaited as
  far as the detection can tell. The lint rule above finds that one.
- If a step fails with soft failures and also forgot an await, the step fails with the soft failures first; fix them
  and the next run reports the forgotten await.

### How this relates to `HTTP.poll`

[`http.poll`](./http-client.md#polling) and `ensure.eventually` are two front doors to the same retry loop. Both
take a time and an attempt budget, wait a fixed `interval` between tries, never wait past the deadline, and read
`'500ms'`/`'30s'` strings as well as numbers (`@autometa/http` runs `poll` on the loop `@autometa/assertions`
exports as `pollUntil`).

| | `http.poll` | `ensure.eventually` |
| --- | --- | --- |
| What it repeats | one HTTP request, built from the client it is called on | any function: a request, a repository call, a read of a queue |
| What decides to stop | your `until(response)` predicate | a matcher |
| Result | the `HTTPResponse` that satisfied `until` | a chain over the value that passed |
| Failure | `HTTPPollTimeoutError`, with the last response | `EventuallyError`, with the last value or error and the failed matcher's own diff |
| A request that throws | stops the poll and is thrown | counts as a failed attempt; the poll goes on |
| Budget | `timeout`, `attempts`, `interval` | `timeout`, `attempts`, `interval` |

Use `http.poll` when the response is what you need afterwards (its status, its headers), or when you want to stop
polling on a transport error. Use `ensure.eventually` when the question is "does the value become right?", and when the
producer is not a single HTTP call:

```ts
// the response comes back, so you can read it afterwards
const done = await http.route('jobs', jobId).returns<Job>().poll({
  until: (res) => res.data.status !== 'running',
  timeout: '30s',
  interval: '500ms',
});

// the value is what you care about
await ensure
  .eventually(() => http.route('jobs', jobId).get().then((res) => res.data), { timeout: '30s', interval: '500ms' })
  .toMatchObject({ status: 'completed' });
```

## HTTP Assertions

`@autometa/assertions` keeps the base `ensure(value)` chain domain-agnostic. The HTTP matchers are `defineMatcher` values that `@autometa/http` exports, and a suite tree has them where its client is: `httpClient()` brings them to the node that declares it and every node below (see [a package fixture that brings assertions](./suite-tree-api.md#a-package-fixture-that-brings-assertions)), so a step writes nothing to get them:

```ts
ensure(response).toHaveStatus(200);
ensure(response).toHaveStatus("2xx");
ensure(response).toHaveHeader("content-type", /json/);
ensure(response).toBeCacheable({ maxAge: { min: 60 } });
ensure(response).toHaveCorrelationId();
ensure(response).not.toHaveStatus(404);
```

A tree with no `httpClient()` (an app's own client, say) opts in by declaring them: `defineSuite({ assertions: { matchers: { ...httpMatchers } } })`, with `httpMatchers` from `@autometa/http/runner`. The subject is any object with a numeric `status` and `headers` (a record or a `Headers`): an `HTTPResponse`, a fetch `Response` and an axios response fit with no adapter. They are matchers of the node like any other: on `.not`, `is`, `ensure.soft`, `ensure.all` and the rest of the engine's chains at run time. A node with neither has no `toHaveStatus`: the call is a compile error, and "is not a function" in JavaScript (add `httpClient()` or `...httpMatchers`).

| Matcher | Passes when |
| --- | --- |
| `toHaveStatus(expected)` | the status is `expected`: a status (`202`), a class (`"2xx"`), a reason name (`"Created"`), a comparison (`"<500"`), or a list of these, any of which will do. The grammar of [`res.expect(...)`](./http-client.md#expecting-a-status-with-resexpect) |
| `toHaveHeader(name, expected?)` | the header is present, and when `expected` is given, its value is that text, matches that `RegExp`, holds every value of that list (a comma list), or satisfies that predicate |
| `toBeCacheable(expected?)` | `Cache-Control` is present, has neither `no-store` nor `no-cache`, and has the directives asked for (`cacheability`, `maxAge`, `sMaxAge`, `revalidate`, `immutable`) |
| `toHaveCorrelationId(headerName?)` | the header (`x-correlation-id` unless named) is present and not blank |

**`toHaveStatus` narrows.** On a response union typed by `.returns({ ... })`, a status, a class or a list of them narrows the chain's subject on a hard, positive chain, as `res.expect(...)` narrows its result: `.value` is the members that can have that status.

```ts
const response = await http.route("v1", "jobs").returns({ 202: Job, "4xx": Problem }).post();
const accepted = ensure(response).toHaveStatus(202).value; // HTTPResponse<Job, 202>
accepted.data.jobId; // a string, not "a Job or a Problem"
```

A reason name, a comparison, a `number` that is not a literal and a subject that is not an `HTTPResponse` narrow nothing. Nor does `.not`, or a soft chain, which has no `.value`. The subject may be `undefined` (a call that returned nothing): prove it first with `ensure(x).toBeDefined().value`, then check the status.

**A list of two numbers means "either".** `toHaveStatus([200, 299])` is a 200 or a 299, not a range: write `"2xx"` or `">=200"` for a range. The range `{ min, max }` and a predicate `(status) => ...` are not expectations any more; use a class or a comparison, or assert on `ensure(res.status)`. An expectation that is none fails with [AM4104](../technical/error-codes.md#am4104), naming `toHaveStatus(...)`.

**A failure shows the status, never the response.** A response holds its request, with its headers, and a token that is not a declared secret would land in the report. `toHaveStatus` shows the status after `Received:`, `toHaveHeader` the header's value (or `<missing>`), and `toBeCacheable` the parsed directives. Nothing else of the response is printed, not its headers, its body or its request.

## `assertionChecks`: the comparisons on their own

`assertionChecks` holds the comparisons behind the built-in matchers as pure functions, one for each matcher that compares a value with an expected one. Each takes the value and the matcher's arguments and returns `{ pass, message(negated), actual, expected }`, the verdict a [`defineMatcher` check returns](../../how-to/assertions/domain-matchers.md). The built-in matchers are built on the same functions, so a check fails with the same message.

```ts
import { assertionChecks } from "@autometa/assertions";

const verdict = assertionChecks.toEqual({ drink: "Latte" }, { drink: "Mocha" });
verdict.pass;            // false
verdict.message(false);  // the sentence, Expected:, Received: and the diff
```

| Kind | Checks |
| --- | --- |
| Equality and objects | `toBe`, `toEqual`, `toStrictEqual`, `toMatchObject`, `toBeObjectContaining`, `toHaveProperty` |
| Collections | `toContain`, `toContainEqual`, `toBeArrayContaining`, `toBeIterableContaining`, `toHaveLength`, `toContainExactly`, `toContainInOrder` |
| Tables | `toMatchTable`, `toMatchTableInAnyOrder`, `toContainTableRows` (a third argument, `{ label }`, names the rows) |
| Strings | `toMatch`, `toStartWith`, `toEndWith`, `toEqualIgnoringCase`, `toEqualIgnoringWhitespace`, `toMatchLines` |
| Numbers | `toBeGreaterThan`, `toBeGreaterThanOrEqual`, `toBeLessThan`, `toBeLessThanOrEqual`, `toBeCloseTo` |
| Dates | `toBeWithin`, `toBeBefore`, `toBeAfter`, `toBeBetween`, `toBeSameDay` |

The matchers that test one value with nothing to compare it with (`toBeDefined`, `toBeTruthy`, `toBeSorted`, `toBeUUID` and their like), the type checks (`toBeTypeOf`, `toBeInstanceOf`), those that run a callback (`toSatisfyAll`, `toSatisfyAny`) and `toThrow` have no check.

A call that cannot be judged (a subject that is not an array for `toMatchTable`, a date that is not a date) throws the matcher's `EnsureError` instead of returning a verdict, so it fails with and without `.not`.

## What is recorded

Each assertion made through `ensure` in a step or a hook is recorded on it, as an attachment of media type `application/vnd.autometa.assertion+json` ([the record](../technical/messages.md)). The [report](../technical/report.md) lists them under the step. Outside a run nothing is recorded.

| Assertion | Row |
| --- | --- |
| A matcher, built in or made with `defineMatcher` | one row; what the matcher asserts inside itself is not listed |
| `ensure.soft` and the assertions of an `ensure.all` block | one row each, mode `soft` |
| `ensure.eventually` and `poll` | one row, mode `polled`, with the number of attempts and, when a later attempt passed, what the last failed one failed with |
| A status step of the built-in HTTP steps (`the status is 201`, a `succeeded` step, a mapped step's `status`) | one row, of matcher `status`, named "status of " and the response's phrase |
| A header or body check of the HTTP steps (`the response header ...`, `the response contains:`, a mapped step's `header`, `matches`, `contains`) | one row each, of matcher `header` or `body`, naming what was checked (`body of the order`) |
| `each()` | one row, "48 of 50 passed", listing up to 20 failures |
| `map`, `pluck`, `prop` | a row only when one fails |

A step keeps at most 200 rows. One more row then says how many were left out; failures are kept up to 400.

**A passing row never holds the value that was checked,** with one exception: `compared`. A comparison (`toBe`, `toEqual`, `toContain`, the number, string and date matchers) keeps the value it compared, up to 2 KB and marked when it was cut (`toHaveLength` keeps only the length and `toHaveProperty` only the property at its path, masked when a name on the path is a credential's; neither keeps anything when there is none), and a table matcher keeps the table's columns and row count, and the subject's rows cut to those columns as cells of text. A matcher of your own keeps no `compared`, since its subject may be a whole response.

**A failing row** holds the message and the expected and actual values. Those two are cut at 100 members of a collection, 6 levels of depth and 16 KB; a failure that was cut is marked `lossy`, and its message is then what says how the values differ.

**A poll that passed keeps no value of an earlier attempt.** Its last failure is the matcher's sentence without the values, or, for a matcher of your own, only its name; a producer that threw is named by the kind of error.

**No getter is called** to write a record: a property with one reads `[Getter]`, so recording changes nothing in what is under test.

**What is never recorded:** [declared secrets](../../how-to/http-and-apis/mask-secrets.md) are masked, and so are the values of `authorization`, `proxy-authorization`, `cookie` and `set-cookie` keys. The header and body rows of the HTTP steps hold the expected and received values after the client's field and header masks, as the exchange record shows them; a row where a mask or a declared secret hid something is marked `masked`, as any assertion's row is. The assertions inside a mapping's `check` escape are recorded **without values**, because what they compare cannot be told from a masked field.

The field masks of an HTTP client do not reach an assertion you write yourself. Declare a value as a secret when it must not appear in a report.

## Negation

All standard assertions can be negated using the `.not` property.

```ts
ensure(value).not.toBe(expected);
ensure(array).not.toHaveLength(0);
```

### Facets and negation

A facet declared on a suite-tree node (`assertions: { facets: { till } }`, with `till` made by `defineFacet`) is on the world's `ensure` as `ensure.till.isClosed(till)`, and again, negated, as `ensure.not.till.isClosed(till)`. The factory is given an `ensure` that is already negated under `not` (`ensure(x)` is `ensure(x).not`), so a facet written on it negates with no code of its own, and an `isNot` flag for a check written by hand. A chain made by the facet's `ensure` is negated or not by how the facet is read, so it never narrows its subject; `ensure.always(x)` is never negated and does. See [Assertion plugins](../../how-to/assertions/assertion-plugins.md#facets-a-namespace-of-assertions) and [`defineFacet`](./suite-tree-api.md#definefacet). `ensure(value).not...` on the chain works as shown above.

The HTTP facet that `httpClient()` brings (`ensure.http`) reads the [exchange ledger](./http-client.md#the-exchange-ledger): `ensure.http.last({ method, path, operationId })` runs the HTTP matchers over the response of the last call of the running scenario that matches the filter, so a step can assert on a call another step made. It exists on the nodes that have the client, and `ensure.not.http.last(...)` negates it. Like any facet it is read both ways, so its chain does not narrow: `.value` is the reply as recorded.

```ts
ensure.http.last({ method: "POST", path: "/v1/jobs" }).toHaveStatus(202);
ensure.not.http.last({ operationId: "getJob" }).toHaveStatus(404);
```

## Custom Messages (Labels)

You can provide a custom label to make error messages more descriptive. This is particularly useful when asserting against dynamic values or properties.

```ts
ensure(userId, { label: "User ID" }).toBe(123); // userId is 456
```

The label is added as a `Received <label>:` line at the end of the failure message:

```text
EnsureError: ensure(received).toBe(expected)
Expected values to be strictly equal

Expected: 123
Received: 456

Received User ID: 456
```

### `.as(name)`

`.as` is the `label` option written on the chain, for a name that reads with the sentence. It returns the chain, so it goes before the matcher (and before `resolves`):

```ts
ensure(job.outcome).as("the repair job's outcome").toBe("applied");
```

`ensure.eventually` has no `.as`: pass `label` in its options.

A matcher made with `defineMatcher` can name its subject with `subject: "the repair job"`, used by every chain that gives no name of its own. With `extendEnsure`, `subjects: { toHaveOutcome: "the repair job" }` does the same.

## Turning Checks Into Rules

Facets work best when they express domain rules instead of low-level plumbing. Declare the family of checks on the node that owns it (see [Assertion plugins](../../how-to/assertions/assertion-plugins.md)) and the steps read like the rule:

```ts
ensure.till.isClosed(till);
ensure.response.toHaveStatus("2xx");
```

You can also use `ensure(...).toBeDefined().value` to avoid noisy casts when extracting required values.

## Deep Dive: How `ensure` Works

There is one `ensure`: the engine of `@autometa/assertions`. A step of a suite tree gets it on its world with the node's additions, and code outside a step imports it bare.

### 1. The world's `ensure`

The `ensure` a step receives in its world is the whole engine, plus what its node declares: the matchers the node and the nodes above it declared with `defineMatcher` (on every chain, `.not`, `each`, `resolves` and `eventually` included), `ensure.<facet>` for each declared facet, and the node's assertion mode. A failed assertion is an `EnsureError` whose message shows both values; a node declared with `assertions: { mode: "soft" }` collects the failures of a step and fails it at the end.

```ts
Then("the till is closed", ({ ensure, state }) => {
  ensure(state.till.open).toBe(false);
  ensure(state.till.takings).toBeGreaterThan(0);
});
```

### 2. The `ensure` you import

`ensure` from `@autometa/autometa` (`@autometa/assertions`) is the same engine with no node, so it holds the matchers listed here and nothing a node declared. It works in any step or hook of a suite tree: the soft failures it collects are reported when the step ends, and `ensure.eventually` polls inside the step.

```ts
import { ensure } from "@autometa/autometa";

ensure(1).toBe(1);
```

Either is a Facade over the chain: called with a value it returns an `EnsureChain`, and it carries `soft`, `all`, `eventually` and `not` as properties.

## Extending `ensure`

See the [Assertion Plugins](../../how-to/assertions/assertion-plugins.md) guide for details on how to add your own domain-specific assertions.
