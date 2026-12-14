---
title: "DTO Builder Deep Dive"
sidebar_label: "DtoBuilder"
description: "Create test data with DtoBuilder: nested builders, array operations and validation."
slug: /reference/api/dto-builder
---

# DTO Builder Deep Dive

The `DtoBuilder` is a powerful tool for creating test data. It goes beyond simple object creation, offering features like nested builders, array manipulation, and validation.

## Creating a Builder

You can create a builder for an interface or a class.

### Interface Builder

```ts
interface User {
  id: string;
  name: string;
  roles: string[];
}

const userBuilder = DtoBuilder.forInterface<User>({
  defaults: {
    id: () => crypto.randomUUID(),
    roles: () => ["user"],
  },
});
```

### Class Builder

For classes, the builder instantiates the class (preserving `instanceof` identity) and respects both class property initializers and decorator-driven defaults.

```ts
class User {
  id: string = crypto.randomUUID();
  name: string = "";
}

const userBuilder = DtoBuilder.forClass(User);

const user = await userBuilder.create().name("Alice").build();
user instanceof User; // true
```

You can also provide manual defaults that override class property initializers:

```ts
const userBuilder = DtoBuilder.forClass(User, {
  defaults: {
    name: "anonymous",
  },
});
```

## Property Decorators

The package exports decorators for defining default values declaratively on class properties. These integrate automatically with `DtoBuilder.forClass()`.

The decorators are **standard (TC39) decorators**, the form TypeScript 5 uses when `experimentalDecorators` is off.
They need no `experimentalDecorators`, no `emitDecoratorMetadata` and no `reflect-metadata`.

### Setup

Standard decorators work with `tsc` (TypeScript 5.2 or newer, for decorator metadata) and with esbuild 0.21 or
newer, which means Vitest 2 or newer (Vite 5.3+). Older Vitest versions bundle an esbuild that compiles every
decorator as a legacy one. The only `tsconfig.json` requirement is that
`experimentalDecorators` is **off** (its default):

```json title="tsconfig.json"
{
  "compilerOptions": {
    "target": "ES2022",
    "experimentalDecorators": false
  }
}
```

Class decorators and method decorators from other libraries must be standard decorators too, because one
compilation uses either standard or legacy decorators, never both. This is why the upcoming class-based step
definitions use the same form.

Decorated defaults are stored in the class's decorator metadata (`Symbol.metadata`). Node does not define that
symbol yet, so importing `@autometa/dto-builder` defines it (as `Symbol.for("Symbol.metadata")`, the symbol esbuild
falls back to). An existing native or polyfilled `Symbol.metadata` is left alone.

:::note Legacy decorators still work
If your project still compiles with `experimentalDecorators: true`, the same decorators keep working unchanged. They
detect how the compiler calls them. See [Migrating from legacy decorators](#migrating-from-legacy-decorators).
:::

### Available Decorators

Import decorators from the package:

```ts
import { DefaultValueDecorators, DTO, Property } from "@autometa/dto-builder";
```

#### `@DTO.value(defaultValue)`

Sets a static default value. The value is cloned on each build to prevent reference sharing.

```ts
class User {
  @DTO.value("anonymous")
  name: string;

  @DTO.value(false)
  active: boolean;
}
```

#### `@DTO.factory(() => value)`

Uses a factory function to produce a fresh default on each build. Essential for arrays, objects, or computed values.

```ts
class User {
  @DTO.factory(() => crypto.randomUUID())
  id: string;

  @DTO.factory(() => [])
  roles: string[];

  @DTO.factory(() => ({ theme: "light", notifications: true }))
  preferences: { theme: string; notifications: boolean };
}
```

#### `@DTO.dto(NestedClass)`

Creates a nested class instance with its own decorated defaults applied. The nested class is instantiated and its decorators are resolved recursively.

```ts
class Profile {
  @DTO.value("")
  bio: string;

  @DTO.value(false)
  verified: boolean;
}

class User {
  @DTO.value("")
  name: string;

  @DTO.dto(Profile)
  profile: Profile;
}

// When built, user.profile is a Profile instance with decorated defaults
const factory = DtoBuilder.forClass(User);
const user = await factory.default();

user.profile instanceof Profile; // true
user.profile.bio; // ""
user.profile.verified; // false
```

#### `@DTO.date(timestamp?)`

Creates a Date default. Without arguments, uses the current date at build time. Accepts a numeric timestamp or ISO string for fixed dates.

```ts
class Event {
  @DTO.date()
  createdAt: Date; // Current date at build time

  @DTO.date(1609459200000)
  epochStart: Date; // Fixed timestamp

  @DTO.date("2024-01-01T00:00:00.000Z")
  yearStart: Date; // ISO string
}
```

#### `@Property(valueOrFactory)`

A convenience decorator that auto-detects whether to use `@DTO.value()` or `@DTO.factory()`:

```ts
class User {
  @Property("anonymous") // Static value
  name: string;

  @Property(() => []) // Factory function
  roles: string[];
}
```

### Optional Properties

Decorators work seamlessly with optional properties. The decorated default is applied even when the property is declared optional:

```ts
class User {
  name: string = "";

  @DTO.date()
  createdAt?: Date; // Optional, but gets a default Date when built

  @DTO.factory(() => [])
  tags?: string[]; // Optional, defaults to empty array
}
```

### Decorator Inheritance

Decorated defaults aggregate up the prototype chain. Child class decorators override parent decorators for the same property:

```ts
class BaseEntity {
  @DTO.date()
  createdAt: Date;

  @DTO.value("draft")
  status: string;
}

class Article extends BaseEntity {
  @DTO.value("")
  title: string;

  @DTO.value("published") // Overrides parent's "draft"
  status: string;
}

const factory = DtoBuilder.forClass(Article);
const article = await factory.default();

article.createdAt; // Date (inherited from BaseEntity)
article.status; // "published" (overridden)
article.title; // ""
```

### Combining Decorators with Manual Defaults

Manual defaults passed to `forClass()` take precedence over decorator defaults:

```ts
class User {
  @DTO.value("anonymous")
  name: string;
}

const factory = DtoBuilder.forClass(User, {
  defaults: {
    name: "override", // Takes precedence over @DTO.value("anonymous")
  },
});

const user = await factory.default();
user.name; // "override"
```

### Fields that cannot be decorated

Standard decorators apply to public instance fields. Decorating a `static` field, a `#private` field, a method or an
accessor throws a `DtoDecoratorError` when the class is defined, naming the member, rather than silently doing nothing.
It is a `DiagnosticError` (see [error codes](../technical/error-codes.md#what-an-error-carries)), not a `TypeError`, and carries a stable `code`:

| `code` | Thrown when |
| --- | --- |
| [`AM3201`](../technical/error-codes.md#am3201) | The decorator is applied to a static field, a private field, a method or an accessor. |
| [`AM3202`](../technical/error-codes.md#am3202) | The compiler passes no `context.metadata`, for example TypeScript older than 5.2. |

```ts
import { DTO, DtoDecoratorError } from "@autometa/dto-builder";

try {
  class Bad {
    @DTO.value(1)
    static count = 0;
  }
} catch (error) {
  if (error instanceof DtoDecoratorError) {
    error.code; // "AM3201"
    error.message; // 'AM3201: DTO default decorators cannot decorate static field "count". ...'
    error.detail; // the message without the code
  }
}
```

### Without decorators

Decorators are optional. `forClass` takes the same defaults as plain options, so a class can be built with defaults
and no decorator syntax at all. Use this where decorators are not enabled, such as code that runs under Node's
built-in type stripping.

```ts
class Order {
  id = "";
  quantity = 0;
  notes: string[] = [];
  createdAt?: Date;
}

const orders = DtoBuilder.forClass(Order, {
  defaults: {
    id: () => crypto.randomUUID(),
    quantity: 1,
    notes: () => [],
    createdAt: () => new Date(),
  },
});

const order = orders.create().quantity(3).buildSync();
order instanceof Order; // true
```

Both forms feed the same pipeline, so you can mix them: decorators declare the defaults that always apply, and
`forClass(Order, { defaults })` or `.extend({ defaults })` override them per builder.

### Migrating from legacy decorators

Nothing in your classes has to change. The decorator names and arguments are the same. What changes is the compiler
setting, and only if you want to adopt standard decorators:

| | Legacy | Standard |
| --- | --- | --- |
| `tsconfig.json` | `"experimentalDecorators": true` | `"experimentalDecorators": false` (default) |
| Needs `reflect-metadata` | Not for dto-builder | No |
| Needs `emitDecoratorMetadata` | Not for dto-builder | No |
| TypeScript | any 4.x or 5.x | 5.2 or newer |
| Decorator call | `(prototype, key)` | `(undefined, context)` |
| Parameter decorators | Available | Do not exist |

Before (legacy, `experimentalDecorators: true`):

```ts title="tsconfig.json"
{ "compilerOptions": { "experimentalDecorators": true, "emitDecoratorMetadata": true } }
```

```ts
import { DTO, DtoBuilder } from "@autometa/dto-builder";

class Address {
  @DTO.value("Main St")
  street = "";
}

class Customer {
  @DTO.value("anonymous")
  name = "";

  @DTO.dto(Address)
  address = new Address();
}

const customer = DtoBuilder.forClass(Customer).defaultSync();
```

After (standard, `experimentalDecorators` removed or `false`): the class source is identical.

```ts title="tsconfig.json"
{ "compilerOptions": { "target": "ES2022" } }
```

```ts
// Same Address and Customer classes, same DtoBuilder.forClass(Customer).defaultSync() call,
// same result: { name: "anonymous", address: { street: "Main St" } }
```

Steps to migrate a project:

1. Move to TypeScript 5.2+ (or an esbuild/SWC that supports standard decorators).
2. Remove `experimentalDecorators` and `emitDecoratorMetadata` from `tsconfig.json`.
3. Replace every other legacy-only decorator in the project. Libraries built on parameter decorators or
   `reflect-metadata` (for example NestJS-style dependency injection, TypeORM or class-validator's decorators) need
   a standard-decorator version of their own, or they must stay in a separate compilation.
4. If a class uses a decorator that cannot be moved yet, keep `experimentalDecorators: true` and stay on the legacy
   form. dto-builder works either way.

Mixing within one hierarchy is also allowed at the dto-builder level (a standard-decorated base class with a
legacy-decorated subclass), but a single compilation produces only one of the two forms.

## Fluent API

The builder instance provides a fluent API for modifying the object being built.

### Setting Properties

```ts
userBuilder.create()
  .set("name", "Alice")
  .assign("id", "123") // Alias for set
  .build();
```

### Nested Objects

If a property is an object, you can pass a callback to configure it using a nested builder.

```ts
interface Address {
  street: string;
  city: string;
}

interface User {
  address: Address;
}

userBuilder.create()
  .address((addr) => addr
    .set("street", "123 Main St")
    .set("city", "Metropolis")
  )
  .build();
```

### Array Manipulation

For array properties, the builder provides an `ArrayEditor` to easily modify the list.

```ts
userBuilder.create()
  .roles((list) => list
    .append("admin")
    .prepend("guest")
    .remove((role) => role === "user")
  )
  .build();
```

Supported array operations:
- `append(value)`
- `prepend(value)`
- `insert(index, value)`
- `set(index, value)`
- `update(index, updater)`
- `remove(predicate)`
- `replace(values)`
- `clear()`
- `sort(comparator)`

## Validation

You can attach a validator function to the builder to ensure the generated data is valid.

```ts
const userBuilder = DtoBuilder.forInterface<User>({
  validator: (user) => {
    if (!user.name) {
      throw new Error("User must have a name");
    }
  },
});
```

To skip validation for a specific build:

```ts
userBuilder.create().build({ skipValidation: true });
```

## Extending Builders

You can create a new builder based on an existing one, inheriting its defaults and configuration.

```ts
const adminBuilder = userBuilder.extend({
  defaults: {
    roles: () => ["admin"],
  },
});
```

You can also add **custom builder methods**: domain helpers that wrap one or more field-level calls.

```ts
const adminBuilder = userBuilder.extend({
  methods: {
    asAdmin() {
      return this.roles((roles) => roles.append("admin"));
    },
    named(name: string) {
      return this.name(name);
    },
  },
});

await adminBuilder.create().asAdmin().named("Alice").build();
```

### Custom methods stay typed through fluent calls

Custom methods are part of the builder type, and every fluent call returns a builder that still has them, so domain
calls and field-level calls can be mixed in any order without casts:

- Inside a method, `this` is the builder, including methods added by **earlier** `extend()` calls. Methods defined in
  the same `methods` object are not typed on `this`, so call a sibling method from the step instead, or add it in a
  later `extend()`.
- Generated property setters (`.items(...)`, `.loyaltyEmail(...)`), helpers (`set`, `assign`, `update`, `append`,
  `merge`, `attach`, `derive`) and your own methods all return the full builder.
- A custom method that returns the builder (for example `return this.items(...)`) is typed as returning the full
  builder, so its result can be chained into other custom methods. A method that returns something else keeps its
  own return type.
- Argument types are kept: a wrong value for a property or for a custom method's parameter is still a compile error,
  before and after other calls.

A worked example, building an API request body:

```ts title="src/builders/order-request.builder.ts"
import { DtoBuilder } from "@autometa/autometa/dto"; // or "@autometa/dto-builder"

type PaymentMethod = "card" | "tap" | "cash";

interface OrderItem {
  name: string;
  size?: string;
  milk?: string;
  shots?: number;
}

export interface OrderInput {
  items: OrderItem[];
  payment?: { method: PaymentMethod };
  loyaltyEmail?: string | null;
}

export const orderRequest = DtoBuilder.forInterface<OrderInput>({
  defaults: {
    items: () => [{ name: "Espresso", size: "single" }],
  },
  validator: (order) => {
    if (order.items.length === 0) {
      throw new Error("An order request needs at least one item");
    }
  },
}).extend({
  methods: {
    /** Replaces the items with a single drink. */
    drink(name: string, details: Omit<OrderItem, "name"> = {}) {
      return this.items([{ name, ...details }]);
    },
    /** Adds another drink. */
    andDrink(name: string) {
      return this.append("items", { name });
    },
    /** Applies a milk choice to every drink. */
    withMilk(milk: string) {
      return this.update("items", (items = []) => items.map((item) => ({ ...item, milk })));
    },
    paidBy(method: PaymentMethod) {
      return this.payment({ method });
    },
  },
});
```

```ts
const body = orderRequest
  .create()
  .drink("Flat White", { size: "12oz" })        // custom
  .loyaltyEmail("ada@example.com")              // generated setter
  .andDrink("Espresso")                         // custom
  .append("items", { name: "Espresso", shots: 2 }) // generated helper
  .withMilk("whole")                            // custom, after generated calls
  .paidBy("tap")                                // custom
  .buildSync();                                 // OrderInput

// body:
// {
//   items: [
//     { name: "Flat White", size: "12oz", milk: "whole" },
//     { name: "Espresso", milk: "whole" },
//     { name: "Espresso", shots: 2, milk: "whole" },
//   ],
//   loyaltyEmail: "ada@example.com",
//   payment: { method: "tap" },
// }
```

What the compiler still rejects:

```ts
orderRequest.create().drink("Flat White").loyaltyEmail(42);     // error: loyaltyEmail is string | null | undefined
orderRequest.create().withMilk("oat").set("items", "Flat White"); // error: set() checks the property type
orderRequest.create().drink("Flat White").paidBy("cheque");     // error: not a PaymentMethod
orderRequest.create().loyaltyEmail(null).withMilk(2);           // error: withMilk takes a string
orderRequest.create().drink("Flat White").asAdmin();            // error: no such method
```

To name the builder type, for example in a helper's signature, use
`type OrderRequestBuilder = ReturnType<typeof orderRequest.create>`.

Calling `extend({ validator })` on a builder that has custom methods keeps those methods, and the new validator runs
after the existing one.

## Synchronous builds

`build()` returns `MaybePromise<T>` because a validator may be asynchronous, so in general it has to be awaited.
When your defaults and validators are synchronous (the common case), use `buildSync()` to get `T` directly. That
removes `await` from synchronous helpers, synchronous steps and long builder chains:

| Method | Returns | Use when |
| --- | --- | --- |
| `builder.build(options?)` | `MaybePromise<T>` | Any builder. Await it. Required when a validator is asynchronous. |
| `builder.buildSync(options?)` | `T` | Defaults and validators are synchronous. |
| `factory.default(options?)` | `MaybePromise<T>` | The defaults only, with no overrides. |
| `factory.defaultSync(options?)` | `T` | Synchronous counterpart of `default()`. |

`buildSync` accepts the same options as `build` (`{ skipValidation: true }`) and produces exactly the same value.

```ts
import { orderRequest, type OrderInput } from "./order-request.builder";

// A plain function: no async, no await.
export function oatFlatWhiteFor(email: string): OrderInput {
  return orderRequest.create().drink("Flat White").withMilk("oat").loyaltyEmail(email).buildSync();
}

When("I place an oat flat white for {string}", async (email: string, { http }) => {
  await http.route("orders").data(oatFlatWhiteFor(email)).post();
});

When("I place the default order", async ({ http }) => {
  await http.route("orders").data(orderRequest.defaultSync()).post();
  // body: { items: [{ name: "Espresso", size: "single" }] }
});
```

A synchronous validator's error is thrown straight from `buildSync()`:

```ts
orderRequest.create().items([]).buildSync();
// Error: An order request needs at least one item

// skipValidation builds a deliberately invalid body, for testing the API's own validation.
orderRequest.create().items([]).buildSync({ skipValidation: true }); // { items: [] }
```

### When `buildSync` refuses

`buildSync` never silently returns a promise. It throws a `TypeError` when:

- a validator is asynchronous (it returned a promise, for example an `async` function):
  `buildSync() cannot be used because the validator returned a promise. Use build() and await the result, or pass { skipValidation: true }.`
- a default factory returned a promise:
  `buildSync() cannot be used because the default factory for "<property>" returned a promise. Use build() with a synchronous default, or resolve the value before building.`

```ts
// The same builder with an asynchronous validator that checks drinks against the live menu.
const menuChecked = orderRequest.extend({
  validator: async (order) => {
    const menu = new Set((await loadMenu()).map((item) => item.name));
    const unknown = order.items.filter((item) => !menu.has(item.name));
    if (unknown.length > 0) {
      throw new Error(`Not on the menu: ${unknown.map((item) => item.name).join(", ")}`);
    }
  },
});

await menuChecked.create().drink("Flat White").build();      // OrderInput, validated against the menu
await menuChecked.create().drink("Unicorn Frappe").build();  // rejects: Error: Not on the menu: Unicorn Frappe

menuChecked.create().drink("Flat White").buildSync();
// TypeError: buildSync() cannot be used because the validator returned a promise. Use build() and await the result, or pass { skipValidation: true }.

menuChecked.create().drink("Flat White").buildSync({ skipValidation: true }); // OK: the validator is not called
```

Switch such calls to `await build()`, or pass `{ skipValidation: true }` when you deliberately want to bypass the
asynchronous validator.

## How it Works

The `DtoBuilder` uses a concept called **Blueprints** to manage defaults and overrides.

### Blueprints

A blueprint is a collection of default factories and validators. When you create a builder, you are essentially creating a blueprint.

When you call `.extend()`, the new builder inherits the blueprint from the parent and merges it with any new defaults you provide.

### Resolution Order

When `.build()` is called, the builder resolves the final object in the following order:

1.  **Instantiation**: A new instance of the target class or object is created.
2.  **Defaults**: Properties are populated using the defaults defined in the blueprint (and any parent blueprints).
3.  **Overrides**: Values set explicitly via `.set()`, `.assign()`, or nested builders are applied, overwriting any defaults.
4.  **Validation**: The validator function is executed against the final object (unless `skipValidation` is true).

This ensures that your specific test setup always takes precedence over general defaults.
