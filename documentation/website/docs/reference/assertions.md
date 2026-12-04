---
sidebar_position: 10
---

# Assertions Reference

The `ensure` function provides a fluent API for assertions. It is designed to be readable, extensible, and context-aware.

Beyond the matchers below: [`is.*` matcher values](#matcher-values-is) stand in for values that change on every run, [`ensure.soft`](#soft-assertions-ensuresoft) collects failures instead of stopping the step, and [`ensure.all`](#collecting-a-whole-block-ensureall) collects a whole block.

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
