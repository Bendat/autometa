---
title: "Builder"
sidebar_label: "Builder"
description: "Test data with Builder.of: the defaults once as data, with for flat overrides, edit for nested changes, variants as methods."
slug: /reference/api/dto-builder
---

# Builder

`Builder` makes test data. You state the defaults once, as a whole valid value, and each scenario states only what differs. It has one way to declare (`Builder.of<T>(defaults)`) and three members: `with`, `edit` and `build`. `@autometa/dto-builder` is the package, and `@autometa/autometa` re-exports it.

## Why a builder

A cafe suite posts orders in a dozen scenarios. Written out by hand, every scenario repeats the whole order, and a field the API adds later breaks all of them, though only one scenario cares about it:

```ts
const order = { customer: "Ada", drink: "flat white", size: "small", extras: [], tip: 0 };
const large = { customer: "Ada", drink: "flat white", size: "large", extras: [], tip: 0 };
const withOat = { customer: "Ada", drink: "flat white", size: "small", extras: ["oat milk"], tip: 0 };
```

With a builder the whole order is written once. It is the one valid example, checked against the type, and a scenario says what is different about its order, in the cafe's words:

```ts
interface CafeOrder {
  customer: string;
  drink: string;
  size: "small" | "large";
  extras: string[];
  tip: number;
}

class CafeOrderBuilder extends Builder.of<CafeOrder>({
  customer: "Ada", drink: "flat white", size: "small", extras: [], tip: 0,
}) {
  large() {
    return this.with({ size: "large" });
  }
  withExtra(extra: string) {
    return this.edit((order) => {
      order.extras.push(extra);
    });
  }
}

new CafeOrderBuilder().large().build();
new CafeOrderBuilder().withExtra("oat milk").build();
```

The rest of this page is the surface, with a larger example.

```ts
import { Builder } from "@autometa/autometa";

interface Order {
  id: number;
  customer: string;
  status: "open" | "paid";
  source: { db: string; table: string; pos: number };
  lines: { sku: string; qty: number }[];
  tags: string[];
  note?: string;
}

let lastOrderId = 0;
const nextOrderId = () => ++lastOrderId;

class OrderBuilder extends Builder.of<Order>({
  id: () => nextOrderId(),
  customer: "Ada",
  status: "open",
  source: { db: "cafe", table: "orders", pos: 0 },
  lines: [{ sku: "tea", qty: 1 }],
  tags: [],
}) {
  // named variants: plain methods, built from with and edit
  paid() {
    return this.with({ status: "paid" });
  }
  rush() {
    return this.edit((order) => {
      order.tags.push("rush");
    });
  }
  line(sku: string, qty = 1) {
    return this.edit((order) => {
      order.lines.push({ sku, qty });
    });
  }
}

new OrderBuilder().build();                                  // the default order
new OrderBuilder().with({ customer: "Grace" }).build();      // a flat override
new OrderBuilder().paid().rush().line("scone", 2).build();   // variants compose; each returns an OrderBuilder
```

A builder is immutable. `with` and `edit` return a new builder of the same class, and `build` returns a fresh copy of the data each time, so a builder can be a constant that every scenario starts from.

## Declare the defaults

`Builder.of<T>(defaults)` returns a class. The defaults are a **whole valid `T`**, checked against the type:

- Every required field of `T` must be given. An optional field may be left out.
- A field that is not in `T`, or a value of the wrong type, is a compile error.
- A value that is a function is a **supplier**: it runs once for each builder you construct, and its result is the field's default. Use one for what must differ between builders, such as an id or a timestamp.

```ts
const CafeOrder = Builder.of<Order>({
  id: () => nextOrderId(),        // a new id for each builder
  customer: "Ada",
  status: "open",
  source: { db: "cafe", table: "orders", pos: 0 },
  lines: [{ sku: "tea", qty: 1 }],
  tags: [],
});

new CafeOrder().build().id;       // 1
new CafeOrder().build().id;       // 2
```

A supplier runs once for a builder, not once for each build, and not again for the builders `with` and `edit` return, so `builder.build().id` is the same on every call. A field the constructor's seed gives is not supplied. The other defaults are copied when `Builder.of` is called, so changing the object you passed afterwards does not change the builder.

Use the class as it is when the data has no variants. Extend it when it does: a subclass declares **methods only**.

## The seed

`new OrderBuilder(seed?)` takes a `Partial<T>` that is laid over the defaults. It is how a builder starts from an object you already have:

```ts
new OrderBuilder({ customer: "Grace" }).build();           // the defaults, with Grace
new OrderBuilder(existingOrder).paid().build();            // start from an object instead of the defaults
```

## `with`: flat overrides

`with(overrides)` takes a `Partial<T>` and replaces those fields, shallowly. A nested object or an array you give replaces the one in the builder whole.

```ts
new OrderBuilder().with({ customer: "Grace", source: { db: "cafe", table: "orders", pos: 5 } }).build();
```

The builder it is called on is unchanged.

## `edit`: change a copy

`edit(change)` runs `change(draft)` on a copy of the state, then returns a new builder. The draft is `T` with `readonly` removed at every depth, so the callback can change a nested field or push to an array in plain JavaScript. The callback's return value is ignored.

```ts
new OrderBuilder()
  .edit((order) => {
    order.source.pos = 99;
    order.lines[0]!.qty = 3;
    order.lines.push({ sku: "scone", qty: 2 });
  })
  .build();
```

The draft is `T`, so the compiler tells you what is there. A sub-object that is optional in `T` may be absent, and `order.audit.by = "x"` on an optional `audit` is a compile error: assign the whole object (`order.audit = { by: "x" }`) or check it first.

## `build`

`build()` returns `T`, synchronously: it is not a promise, and nothing in the builder validates. It returns plain data, a fresh copy on every call, never a builder or a class instance. The whole value is copied at once, so a reference that two fields share (an object that is a key of a `Map` in another field, a typed array and its buffer) is still shared in the copy. A check, a schema or a class that wants the data takes the result of `build()`:

```ts
const order = new OrderBuilder().paid().build();
assertValidOrder(order);          // your own function
const record = new OrderRecord(order);
```

## Variants are methods

A named variant is a method on a subclass, built from `with` and `edit`. Each call returns the same class (`this`), so variants compose with each other and with `with` and `edit` in any order:

```ts
new OrderBuilder().paid().with({ customer: "Grace" }).rush().build();
```

A subclass:

- declares methods only. It has no instance fields, because the state is the data: `with` and `edit` build a new instance from the data alone, so a field would be lost. A field is refused when `with` or `edit` runs, with [AM3205](../technical/error-codes.md#am3205), an error that names it. The compiler cannot report it, so this is the one rule that is checked at run time.
- may have a constructor, but should not: `with` and `edit` make the builder they return by constructing the class with the new state in place of the seed, so a constructor runs once for each builder in a chain, and **must pass its argument to `super`** (`constructor(seed?) { super(seed); }`), or the first `with` or `edit` fails with [AM3206](../technical/error-codes.md#am3206). Keep a builder constructor free of side effects.
- may use private methods (`#helper()`), since a derived builder is a real instance of the subclass.
- extends `Builder.of<T>(...)` directly: one level. A variant belongs on the one class you declare, not on a subclass of it.

### Reserved names

`with`, `edit` and `build` are reserved. A subclass that declares a method, or a property, with one of those names is a compile error:

```ts
class OrderBuilder extends Builder.of<Order>({ /* ... */ }) {
  build() {              // error: `build` is reserved
    return super.build();
  }
}
```

Nothing else is reserved. A contract field is **never a builder member**, so a field may be named `build`, `defaults` or `set`, and a variant method may share its name with a field:

```ts
class FlagBuilder extends Builder.of<{ paid: boolean }>({ paid: false }) {
  paid() {
    return this.with({ paid: true });
  }
}

new FlagBuilder().paid().build().paid;      // true, a boolean
```

## Plain data only

A builder holds the DTO itself, and copies it with `structuredClone`. One rule says what it may hold, and every entry point (the defaults, a seed, `with`, `edit`, a supplier's result) applies it the same way:

> **Builder data is plain data**: records, arrays, `Map`, `Set`, `Date`, `RegExp`, primitives (`bigint` included), typed arrays and `DataView` over ordinary buffers, and `Error` (its message, name, stack and `cause`). Anything else is refused, naming where it is.

So `T` must be plain data, and **a `T` with a function-valued field at any depth is a compile error** when you call `Builder.of<T>`, with a message that names the field:

```ts
interface Notifier {
  name: string;
  onDone: () => void;       // a function, so not plain data
}

Builder.of<Notifier>({ name: "n", onDone: () => undefined });
//                    ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
// 'PlainDataOnly<"Builder.of<T> holds plain data only: field onDone is a function.
//  Build the data, then pass it to your class">'
```

A method of the interface is a function field too, and so is a class instance that has methods. Build the data, then pass it to your class: `new Notifier(builder.build())`.

The rule is applied by one walk that visits what `structuredClone` visits, so a value cannot hide from it: a `Map`'s keys and values, a `Set`'s members, a typed array's backing buffer, and an `Error`'s `cause` (which is not an enumerable field) are all looked at, at any depth. A class instance is copied as a record of its own fields. In `edit`, a `ReadonlyMap` or `ReadonlySet` field is a `Map` or `Set`. What the walk refuses, with [AM3203](../technical/error-codes.md#am3203) when the defaults are declared or [AM3204](../technical/error-codes.md#am3204) otherwise, naming the path:

| Refused | Because |
| --- | --- |
| A function or a symbol, anywhere | It cannot be copied |
| A `SharedArrayBuffer`, or a typed array or `DataView` over one | `structuredClone` would share the memory between builders |
| A `Promise`, a `WeakMap`, a `WeakSet`, or another object `structuredClone` cannot copy | It cannot be copied |

```ts
interface Job {
  name: string;
  failure?: unknown;
}

const JobBuilder = Builder.of<Job>({ name: "nightly" });

// The shared memory is the cause of an Error, inside a Map: still found, and named.
new JobBuilder({
  failure: new Map([["last", new Error("sync failed", { cause: new Uint8Array(new SharedArrayBuffer(8)) })]]),
});
// AM3204: A builder holds plain data only, and field "failure.get(last).cause" cannot be copied
// (a SharedArrayBuffer is shared memory, and a copy would still share it). ...

// An Error whose cause is plain data is fine, and is copied with it.
new JobBuilder({ failure: new Error("sync failed", { cause: { retries: 3 } }) }).build();
```

Two limits to know. The check is made where `T` is known. Inside a generic function (see [A generic shape](#a-generic-shape-is-a-function)) the compiler cannot see a function-valued field of a type parameter, so a `Row` with one is caught only when its value reaches the builder: a [AM3203](../technical/error-codes.md#am3203) when the builder is declared, or an [AM3204](../technical/error-codes.md#am3204) when it is seeded, overridden, built or edited, that names the path (`AM3203: The defaults of Builder.of hold plain data only, and field "after.onDone" cannot be copied ...`). And the type check goes six levels deep, which is more than test data nests.

## One object, not a list

A builder builds one object. `T` must be a record: **an array, a tuple, a function or a primitive is a compile error**, with a message that says what to do instead, and the defaults of `Builder.of` that are not a plain object are refused at run time with [AM3207](../technical/error-codes.md#am3207):

```ts
Builder.of<number[]>([1, 2]);
//                   ~~~~~~
// 'PlainDataOnly<"Builder.of<T> builds one object: T is an array, a function or a primitive.
//  For a list, use an array of builders or a factory function">'
```

For a list, make one builder per element, or a function that returns the list:

```ts
const Line = Builder.of<OrderLine>({ sku: "flat-white", qty: 1 });
const lines = [1, 2, 3].map((qty) => new Line().with({ qty }).build());
```

## A generic shape is a function

`Builder.of` needs the whole type, so a generic shape is a function that takes what the defaults cannot know and returns a builder:

```ts
interface Change<Row> {
  op: "c" | "u" | "d";
  before: Row | null;
  after: Row | null;
  ts_ms: number;
}

function changeOf<Row extends object>(row: Row) {
  class ChangeEvent extends Builder.of<Change<Row>>({
    op: "c",
    before: null,
    after: row,
    ts_ms: () => Date.now(),
  }) {
    updatedFrom(before: Row) {
      return this.with({ op: "u", before });
    }
    /** A delete carries the record in `before`. */
    deleted() {
      return this.edit((change) => {
        change.op = "d";
        change.before = change.after;
        change.after = null;
      });
    }
  }
  return new ChangeEvent();
}

changeOf(order).deleted().build();       // Change<Order>
```

The defaults are checked for every `Row`, and a wrong row type is an error: `changeOf<Line>({ sku: 1 })` does not compile. This is also the answer for a value only the system under test knows (an id from a response): it is a parameter of a function, or the constructor's seed.

## A type the suite does not own

`T` can be an interface from a library, with `readonly` and optional fields. The defaults are checked against it, the draft in `edit` is writable, and `build()` returns the library's own type, `readonly` and all:

```ts
// from a payments library: not yours to change
interface Charge {
  readonly id: string;
  readonly amount: { readonly value: number; readonly currency: "EUR" | "GBP" };
  readonly refunds: readonly { readonly id: string; readonly value: number }[];
  readonly metadata?: Readonly<Record<string, string>>;
  readonly createdAt: Date;
}

class ChargeBuilder extends Builder.of<Charge>({
  id: () => "ch_1",
  amount: { value: 450, currency: "EUR" },
  refunds: [],
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
}) {
  refunded(value: number) {
    return this.edit((charge) => {
      charge.refunds.push({ id: "re_1", value });   // readonly in Charge, writable in the draft
    });
  }
}

const charge = new ChargeBuilder().with({ metadata: { table: "4" } }).refunded(100).build();
charge.amount.value = 1;   // compile error: the built value keeps the library's readonly
```

## A discriminated union

`T` can be a union. The defaults pick **one branch**, and a variant that stays on that branch narrows the draft on the discriminant:

```ts
interface Circle { kind: "circle"; radius: number }
interface Rectangle { kind: "rectangle"; width: number; height: number }
type Shape = Circle | Rectangle;

class ShapeBuilder extends Builder.of<Shape>({ kind: "circle", radius: 1 }) {
  larger() {
    return this.edit((shape) => {
      if (shape.kind === "circle") shape.radius *= 2;
    });
  }
}

new ShapeBuilder().larger().build();     // { kind: "circle", radius: 2 }
```

Switching branch is awkward, and it is better not to. The state is the defaults with the seed laid over them, and the types allow more than the data can hold cleanly:

- `new ShapeBuilder({ kind: "rectangle", width: 2, height: 3 })` compiles, and builds `{ kind: "rectangle", radius: 1, width: 2, height: 3 }`: the default branch's `radius` is still there.
- `with({ kind: "rectangle" })` compiles too, and builds `{ kind: "rectangle", radius: 1 }`, which is not a `Rectangle`.
- `edit((draft) => { draft.kind = "rectangle"; })` compiles for the same reason.
- A field of the other branch in the defaults (`radius: 1, width: 2`) is not reported as excess: TypeScript does not do so for a union.

`build()` is typed `Shape`, so the compiler does not warn about any of these. The reliable form is **one builder for each branch**, and the union appears where the data is used:

```ts
const Rect = Builder.of<Rectangle>({ kind: "rectangle", width: 1, height: 1 });

const shapes: Shape[] = [new ShapeBuilder().build(), new Rect().with({ width: 4 }).build()];
```

## From a Gherkin table

The builder has nothing table-shaped. A typed table row is a `Partial<T>` when its columns are the contract's fields, so `with(row)` takes it:

```gherkin
Given these orders exist:
  | customer | status |
  | Ada      | open   |
  | Grace    | paid   |
```

```ts
export const { Given, tableOf } = root;

Given(
  "these orders exist:",
  { table: tableOf({ customer: "string", status: "orderStatus" }) },
  ({ table, state }) => {
    state.orders = table.hashes().map((row) => new OrderBuilder().with(row).build());
  }
);
```

`orderStatus` is a [parameter type](./suite-tree-api.md) the suite defines, so that the column is the contract's `"open" | "paid"` and not any string. A column named for something other than a field ("Display name" for `name`) is a matter for `tableOf`'s column options, not the builder: the builder takes a `Partial<T>` and nothing else.

## Errors

Five failures are raised at run time, each a `DiagnosticError` with a code, so a test or a tool can match `error.code`:

| Code | When |
| --- | --- |
| [AM3203](../technical/error-codes.md#am3203) | The defaults given to `Builder.of` hold a value that is not plain data (a function, a symbol, shared memory). The compiler reports this first wherever `T` is known |
| [AM3204](../technical/error-codes.md#am3204) | A seed, an override, a supplier's result or a change made in `edit` holds a value that is not plain data |
| [AM3205](../technical/error-codes.md#am3205) | A subclass declares an instance field, found when `with` or `edit` runs |
| [AM3206](../technical/error-codes.md#am3206) | A subclass constructor does not pass its argument to `super`, found when `with` or `edit` runs |
| [AM3207](../technical/error-codes.md#am3207) | The defaults given to `Builder.of` are not one plain object: an array, a function, a primitive, `null`, or an instance of a class |

## What `Builder` does not do

- It does not validate. `build()` returns whatever the data says; a check is a plain function (or a schema) that takes the result.
- It does not build class instances. The result is plain data (`instanceof` is false for any class), so a class takes `build()`'s result in its constructor.
- It has no accessors per field (`.customer("x")`), no `set`, `append`, `merge` or array editor: `with` and `edit` do those.
- It has no asynchronous form. A default is data or a synchronous supplier, and `build()` is synchronous.
- It does not derive one default from another. Do that in a variant method with `edit`.

[Migrating to v1](../../migrating/from-autometa-v0.md#the-builder-of-10) maps every call of the old builder to one of these.
