---
sidebar_position: 10
---

# Assertions Reference

The `ensure` function provides a fluent API for assertions. It is designed to be readable, extensible, and context-aware.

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

`toEqual` and `toStrictEqual` accept any expected value, so they never needed a cast.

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
