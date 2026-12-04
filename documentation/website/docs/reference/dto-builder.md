---
sidebar_position: 9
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
import { DtoBuilder } from "@autometa/core/dto"; // or "@autometa/dto-builder"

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

When("I place an oat flat white for {string}", async (email: string, world) => {
  await world.api.route("orders").data(oatFlatWhiteFor(email)).post();
});

When("I place the default order", async (world) => {
  await world.api.route("orders").data(orderRequest.defaultSync()).post();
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
