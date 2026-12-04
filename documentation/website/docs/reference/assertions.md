---
sidebar_position: 10
---

# Assertions Reference

The `ensure` function provides a fluent API for assertions. It is designed to be readable, extensible, and context-aware.

Beyond the matchers below: [`is.*` matcher values](#matcher-values-is) stand in for values that change on every run, [`ensure.soft`](#soft-assertions-ensuresoft) collects failures instead of stopping the step, [`ensure.all`](#collecting-a-whole-block-ensureall) collects a whole block, and [`resolves`, `rejects` and `ensure.eventually`](#async-assertions-resolves-rejects-and-ensureeventually) check promises and wait for things that are not ready yet.

## Core Assertions

### Equality

```ts
ensure(value).toBe(expected);
ensure(value).toEqual(expected); // Deep equality
ensure(value).toStrictEqual(expected); // Strict deep equality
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
ensure(array).toContainEqual(item);
ensure(array).toBeArrayContaining([1, 2]);
ensure(object).toBeObjectContaining({ id: 1 });
```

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
Matcher: toMatchObject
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

- Expected
+ Received

- almond
+ oat

Received: 'oat'
Matcher: toHaveProperty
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
Matcher: toHaveProperty
```

And `.not.toHaveProperty("ticket")` fails with `Expected property "ticket" not to exist`, followed by
`Received (at "ticket"): "T-1001"`.

### Strings

```ts
ensure(message).toMatch(/not found/i); // RegExp test
ensure(message).toMatch("not found"); // substring
ensure(message).toContain("found"); // substring
ensure(["a", "b"]).toContain("a"); // strict element containment (use toContainEqual for deep equality)
```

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
ensure(() => requireUser(world)).toThrow(TypeError).prop("message").toMatch(/no user/);
```

A guard in a step, and the failure when the function returns normally:

```ts
function requireResponse(world: World) {
  if (!world.lastResponse) {
    throw new Error("No HTTP response recorded for the current scenario.");
  }
  return world.lastResponse;
}

Then("there is no response yet", (world) => {
  ensure(() => requireResponse(world)).toThrow("No HTTP response recorded");
});
```

If the function returns instead, for example `ensure(() => 42).toThrow()`:

```text
EnsureError: ensure(received).toThrow(expected)

Expected function to throw, but it returned normally

Returned: 42

Received: 42
Matcher: toThrow
```

When something is thrown but does not match, for example `ensure(() => requireResponse(world)).toThrow(TypeError)`,
the message names the expectation and the thrown error (followed by its stack, trimmed here). A string or RegExp
expectation that does not match is reported the same way, with `Expected: "timed out"`:

```text
EnsureError: ensure(received).toThrow(expected)

The thrown error did not match the expectation

Expected: "instance of TypeError"

Thrown: [Error: No HTTP response recorded for the current scenario.]

Received: Error: No HTTP response recorded for the current scenario.
    at requireResponse (...)
Matcher: toThrow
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
Matcher: rejects.toThrow
```

`rejects` is async: always `await` it (see [forgotten awaits](#forgotten-awaits-are-caught)).

`.not` composes as you would expect: `ensure(fn).not.toThrow()` asserts the function returns, and
`await ensure(promise).not.rejects.toThrow()` asserts the promise resolves. Passing a value that is not a function (or
not a promise for `rejects`) is a usage error and always fails. If a function passed to `rejects` throws synchronously,
that counts as a rejection.

All of these matchers support `{ label }` and plugin-level negation (`ensure.not.<facet>.*`). A failed matcher throws
an `EnsureError` (from `@autometa/assertions`) whose `matcher` property is the matcher name (`"toMatchObject"`,
`"toHaveProperty"`, `"toThrow"`, `"rejects.toThrow"`, ...).

### Typing notes

`toBe` accepts the widened primitive of the received type, so comparing a literal union against a plain value from a
step argument does not need a cast or an explicit `ensure<string>(...)`:

```ts
type OrderStatus = "queued" | "brewing" | "ready";

Then("the order status is {string}", (status: string, world) => {
  const order: { status: OrderStatus } = world.order;
  ensure(order.status).toBe(status); // compiles: status is a string
  ensure(order.status).not.toBe("ready"); // exact literals keep compiling
});

Then("the last response status is {int}", (code: number, world) => {
  ensure(world.lastResponse.status).toBe(code); // status: a numeric literal union (StatusCode)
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

- Expected
+ Received

- ready
+ queued

Matcher: toBe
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

For chain-to-plugin integration without changing the current value, use `tap(...)`:

```ts
ensure(items)
  .pluck("item")
  .tap((values, context) => {
    const plugin = context.isNot ? ensure.not.custom : ensure.custom;
    plugin.assertInventoryItems(values);
  })
  .each((item) => item.toBeTypeOf("string"));
```

Notes:

- `each(...)` propagates the current label and appends `(index N)` automatically.
- `tap(...)` is non-transforming: it executes your callback and returns the same chain value.
- If your value is already typed (e.g. `InventoryRow[]`), `ensure(items).toBeInstanceOf(Array)` preserves that typing (it won’t collapse element types to `unknown`).
- The `EnsureChain` passed to `each(...)` callbacks is the base chain (plugin facets live on the `ensure.<facet>` surface, not on per-element chains).

### Table matchers

`toMatchTable`, `toMatchTableInAnyOrder` and `toContainTableRows` compare an array of objects with the table a step
received (or with rows built in code). Only the table's columns are compared, and a failure prints the rows as a
`-` / `+` table, then each wrong cell by path.

```ts
ensure(orders, { label: "orders" }).toMatchTable(world.runtime.requireDataTable());        // exactly these rows, in order
ensure(orders).toMatchTableInAnyOrder(world.runtime.requireDataTable());                     // exactly these rows, any order
ensure(orders).toContainTableRows(world.runtime.requireDataTable());                         // these rows appear; extras are fine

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

## Matcher Values (`is.*`)

Some fields change on every run: ids, tickets, timestamps, totals with rounding. A matcher value stands in for the
exact value and says what the field has to look like instead. `is` has Jest's matcher names and meanings, so a Jest
`expect.objectContaining(...)` becomes `is.objectContaining(...)`.

```ts
import { is } from "@autometa/assertions"; // also exported from "@autometa/core/assert"
```

Matcher values work in every equality matcher (`toEqual`, `toStrictEqual`, `toMatchObject`, `toContainEqual`) and as
the value of `toHaveProperty(path, value)`, at any depth: inside objects, inside arrays, inside other matcher values.

```ts
Then("the order is queued", (world) => {
  ensure(world.order, { label: "order" }).toMatchObject({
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
| `is.not.objectContaining(sample)`   | anything `is.objectContaining(sample)` rejects                                           |
| `is.not.arrayContaining(items)`     | anything `is.arrayContaining(items)` rejects                                             |
| `is.not.stringContaining(text)`     | anything `is.stringContaining(text)` rejects                                             |
| `is.not.stringMatching(pattern)`    | anything `is.stringMatching(pattern)` rejects                                            |
| `is.not.closeTo(n, digits = 2)`     | a number `is.closeTo(n, digits)` rejects (a non-number never matches, as in Jest)        |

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
Matcher: toMatchObject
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
Then("the dashboard totals are correct", async (world) => {
  const totals = await world.api.get("/totals");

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

   - Expected
   + Received

   - 9
   + 2

   Received totals.issues: 2
   Matcher: toBe

2) toBe [totals.chunks]
   ensure(received).toBe(expected)

   Expected values to be strictly equal

   Expected: 8

   Received: 4

   - Expected
   + Received

   - 8
   + 4

   Received totals.chunks: 4
   Matcher: toBe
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
Then("the order is correct", (world) => {
  ensure.soft(world.order.status, { label: "status" }).toBe("ready"); // fails, collected
  ensure.soft(world.order.items, { label: "items" }).toHaveLength(2); // fails, collected
  ensure(world.order.id).toBe("o-1"); // hard: if this fails the step ends here, and the two above are listed with it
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
`Before` and `After` hooks do not have a step scope, so `ensure.soft` in a hook is hard. Wrap the checks in
`ensure.all(...)` when a hook needs to collect.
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
  Checks inside use hard `ensure`, so `.value` and narrowing work.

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
- The world-bound `ensure` exposes `soft` and `all` next to plugin facets, unless a plugin already uses one of those
  names.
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
Matcher: resolves.toEqual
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
Given("the repair of contract {int} has been requested", async (contractId: number, world) => {
  world.jobId = await world.repairs.request(contractId); // `repairs` hides the routes
});

Then("the repair completes within {int} seconds", async (seconds: number, world) => {
  await ensure
    .eventually(() => world.repairs.job(world.jobId), { timeout: `${seconds}s`, interval: '500ms' })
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

  Matcher: toMatchObject

Matcher: eventually.toMatchObject
```

The error is an `EventuallyError` (an `EnsureError`) with `attempts`, `elapsedMs`, `reason` (`"timeout"` or
`"attempts"`), `lastValue`, `lastError` and `lastFailure`, for reporters and for code that wants the facts.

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
  .eventually(() => world.repairs.job(world.jobId), { timeout: '30s', interval: '500ms' }) // 503 now and then: fine
  .toMatchObject({ status: 'completed' });
```

If the last attempt threw, the failure shows the error in place of a value:

```text
EventuallyError: ensure.eventually: toMatchObject did not pass after 3 attempts over 23ms (the maximum number of attempts was reached)

Last attempt threw: Error: repair service answered 503

Matcher: eventually.toMatchObject
```

An error thrown by the matcher itself, as opposed to a failed check (a `TypeError` in a custom matcher), is a bug in
the test: it stops the wait at once and is thrown unchanged.

#### Every matcher, and `.not`

`eventually` offers the same matchers as `resolves`: `toMatchObject`, `toEqual`, `toHaveLength`, `toBeGreaterThan`, the
table matchers, matcher values and the rest. `.not` retries until the negated check passes:

```ts
await ensure.eventually(() => world.repairs.job(id), opts).not.toMatchObject({ status: 'running' });
await ensure.eventually(() => world.queue.size(), opts).toBe(0);
await ensure.eventually(() => world.cities.search('Lisbon'), opts).toMatchTable(table);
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
Then("the repair is reported", async (world) => {
  await ensure.soft
    .eventually(() => world.repairs.job(world.jobId), { timeout: '5s', label: 'repair job' })
    .toMatchObject({ status: 'completed' });                                  // fails: collected, the step goes on
  ensure.soft(world.repairs.chunksOf(world.jobId), { label: 'chunks' }).toBe(5);   // fails: collected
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
Then("the repair job completes", async (world) => {
  await ensure
    .eventually(() => world.repairs.job(world.jobId), { timeout: "5m", interval: "1s" })
    .toMatchObject({ status: "completed" });
}, { timeout: "10s" });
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
Then("the repair completes", (world) => {
  ensure.eventually(() => world.repairs.job(world.jobId), { timeout: '30s' })   // no await!
    .toMatchObject({ status: 'completed' });
});
```

Autometa catches this. When the step ends, every async check that was started in it (`resolves`, `rejects`,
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
the message says so. The `AM5xxx` range is for assertions; `AM5001` is a placeholder until the error-code registry is
written.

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

**Where it cannot see.** The detection is a finalizer on the step scope that `@autometa/executor` installs around each
step handler (the same scope that collects soft failures). So:

- **Outside a step there is no detection.** In a unit test, a script, or a `Before`/`After` hook, an async check that is
  not awaited returns the matcher's own promise and passes silently when forgotten. (Hooks have no step scope.) The
  `@typescript-eslint/no-floating-promises` lint rule covers that code.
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
const done = await http.route('jobs', jobId).poll<Job>({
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

`@autometa/assertions` keeps the base `ensure(value)` chain domain-agnostic. For HTTP assertions, use `@autometa/http`:

```ts
import { ensureHttp } from "@autometa/http";

ensureHttp(response).toHaveStatus(200);
ensureHttp(response).toHaveStatus("2xx");
ensureHttp(response).toHaveHeader("content-type", /json/);
ensureHttp(response).toBeCacheable();
ensureHttp(response).toHaveCorrelationId();
```

## Negation

All standard assertions can be negated using the `.not` property.

```ts
ensure(value).not.toBe(expected);
ensure(array).not.toHaveLength(0);
```

### Plugin Negation

Plugins also support negation via `ensure.not.<facet>`. Under the hood, plugin facets are instantiated with:

- `context.isNot` set to `true`
- an `ensure(...)` function that behaves like `ensure(value).not...`

```ts
// ensure.not.custom.isAwesome()
// Inside the plugin, ensure(value).toBe(...) becomes ensure(value).not.toBe(...)
ensure.not.custom.isAwesome();

// With an HTTP facet (e.g. from @autometa/http's httpAssertionsPlugin)
ensure.not.http(response).toHaveStatus(500);

// Chain-level negation still works too:
ensure.http(response).not.toHaveHeader("content-type", "text/plain");
```

:::info Requirement
For plugin negation to work automatically, your plugin must use the `ensure` function passed in the context for all its assertions. If you perform manual checks (e.g., throwing errors directly), they will not be negated.
:::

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

- Expected
+ Received

- 123
+ 456

Received User ID: 456
Matcher: toBe
```

## Turning Checks Into Rules

Assertion plugins work best when they express domain rules instead of low-level plumbing:

```ts
// If you expose an HTTP chain as a facet:
ensure.response.toHaveStatus("2xx").toHaveCorrelationId();
ensure.not.response.toHaveStatus("5xx");
```

You can also use `ensure(...).toBeDefined().value` to avoid noisy casts when extracting required values.

## Deep Dive: How `ensure` Works

The `ensure` function you import from your step definitions is actually a **Facade** created by the `CucumberRunner`. It behaves differently depending on how you call it.

### 1. Standard Assertion: `ensure(value)`

When called with a value, it returns an `EnsureChain`. This is the standard assertion object with methods like `.toBe()`, `.toEqual()`, etc.

```ts
ensure(1).toBe(1);
```

### 2. Plugin Access: `ensure(world)`

When called with the `World` object, it returns the **Facade** itself, but with your registered plugins attached as properties.

```ts
// Assuming you registered a plugin with the key 'custom'
ensure(world).custom.isAwesome();
```

This works because `ensure` is a Proxy. When it detects that the argument is the `World` object, it delegates to the plugin factory associated with that world.

When you’re inside a step handler or hook, the runner supplies the current world implicitly, so `ensure.custom.*` works without passing `world` around.

### Why the "Intermediate Property"?

You might notice that accessing plugins requires an intermediate property (the plugin key), like `.custom` in the example above.

```ts
ensure(world).custom.isAwesome();
```

This design choice prevents naming collisions. Since plugins can define any method names they want, merging them all directly onto `ensure(world)` could lead to conflicts (e.g., two plugins defining `hasStatus`). By namespacing plugins under their registration keys, you get a clean, conflict-free API.

### Context Awareness

Plugins are "World-Aware". When you call `ensure(world)`, the plugins are instantiated with that specific world instance. This allows them to access shared state, such as the last HTTP response or database connection.

```ts
const myPlugin = ({ ensure }) => (world) => ({
  hasStatus(status) {
    // Access world.lastResponse here
    ensure(world.lastResponse.status).toBe(status);
  }
});
```

## Extending `ensure`

See the [Assertion Plugins](../getting-started/assertion-plugins.md) guide for details on how to add your own domain-specific assertions.
