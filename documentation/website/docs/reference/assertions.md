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

```ts
// Recursive partial match. Nested objects are matched as subsets too.
ensure(response.body).toMatchObject({ user: { name: "Ada" } });
// Arrays are matched element by element (same length, each element a subset).
ensure(rows).toMatchObject([{ id: 1 }, { id: 2 }]);

// Dot / bracket paths, or an array of keys for keys that contain dots.
ensure(response.body).toHaveProperty("items[0].id");
ensure(response.body).toHaveProperty("items[0].id", 42); // also deep-equals the value
ensure(response.body).toHaveProperty(["meta", "x.y"], 1);
```

`toMatchObject` uses the same comparison as `toBeObjectContaining`; the difference is that it
accepts an array as the expected value and reports failures under its own name, which makes ported
`expect(...).toMatchObject(...)` calls a drop-in replacement. `toHaveProperty(path, value)`
checks the value only when the second argument is passed, so `toHaveProperty("a", undefined)`
asserts that `a` exists and is `undefined`.

### Strings

```ts
ensure(message).toMatch(/not found/i); // RegExp test
ensure(message).toMatch("not found"); // substring
ensure(message).toContain("found"); // substring
ensure(["a", "b"]).toContain("a"); // strict element containment (use toContainEqual for deep equality)
```

### Errors

```ts
// Synchronous: the function is called and must throw.
ensure(() => parse("")).toThrow();
ensure(() => parse("")).toThrow("empty input"); // message contains
ensure(() => parse("")).toThrow(/empty/); // message matches
ensure(() => parse("")).toThrow(ParseError); // instanceof, narrows the chain value
ensure(() => parse("")).toThrow(new ParseError("empty input")); // message equals

// Asynchronous: pass a promise, or a function returning one.
await ensure(fetchUser("missing")).rejects.toThrow(NotFoundError);
await ensure(() => fetchUser("missing")).rejects.toThrow("not found");

// The chain continues with the thrown error / rejection reason.
const error = (await ensure(job).rejects.toThrow(JobError)).value;
```

`.not` composes as you would expect: `ensure(fn).not.toThrow()` asserts the function returns, and
`ensure(promise).not.rejects.toThrow()` asserts the promise resolves. Passing a value that is
not a function (or not a promise for `rejects`) is a usage error and always fails. If a function
passed to `rejects` throws synchronously, that counts as a rejection.

All new matchers support `{ label }` and plugin-level negation (`ensure.not.<facet>.*`).

### Typing notes

Equality matchers accept the widened primitive of the received type, so comparing a literal
union against a runtime value does not need a cast or an explicit `ensure<string>(...)`:

```ts
declare const status: string; // from a step argument
ensure(job.status).toBe(status); // job.status: "running" | "completed"
ensure(response.status).toBe(201); // response.status: 200 | 201 | 404 (or any other number)
```

Object types are not widened: `ensure({ id: 1 }).toBe({ id: "1" })` is still a compile error.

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
ensure(value, { label: "User ID" }).toBe(123);
// Error: Expected User ID to be 123, but got 456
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
