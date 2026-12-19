---
"@autometa/dto-builder": major
"@autometa/autometa": major
---

feat(dto-builder)!: the 1.0 builder: `Builder.of`, `with`, `edit`, `build`

`@autometa/dto-builder` is replaced, not trimmed. The defaults are one whole valid value, written once as data, and a scenario states what differs:

```ts
import { Builder } from "@autometa/autometa";

class OrderBuilder extends Builder.of<Order>({
  id: () => nextOrderId(),
  customer: "Ada",
  status: "open",
  lines: [{ sku: "tea", qty: 1 }],
}) {
  paid() {
    return this.with({ status: "paid" });
  }
  line(sku: string) {
    return this.edit((order) => {
      order.lines.push({ sku, qty: 1 });
    });
  }
}

new OrderBuilder().paid().line("scone").build();
```

- `Builder.of<T>(defaults)` returns a class. A missing required field, an unknown field and a wrong value are compile errors. A function default is a supplier that runs once for each builder. `new X(seed)` lays a `Partial<T>` over the defaults.
- `with(overrides)` replaces fields shallowly. `edit((draft) => ...)` changes a copy in plain JavaScript, with `readonly` removed at every depth. Both return a new builder of the same class, so a subclass keeps its variant methods.
- `build()` is synchronous and returns plain data, a fresh copy each call.
- `T` must be plain data (records, arrays, `Map`, `Set`, `Date`, `RegExp`, primitives, typed arrays and `DataView` over ordinary buffers, and `Error` with its `cause`): a function-valued field at any depth is a compile error, and one walk refuses anything else at run time, naming the path. `with`, `edit` and `build` are reserved names for a subclass.

Breaking, with no shim and no deprecation: `DtoBuilder`, `forInterface`, `forClass`, the proxy accessors (`.name("x")`), the array editor, `set`, `update`, `append`, `merge`, `assign`, `attach`, `get`, `derive`, `extend({ methods, validator })`, validators and `skipValidation`, `MaybePromise` builds, `buildSync`, `default`, `defaultSync` and `fromRaw` are removed, and so are the decorators (`DTO.*`, `Property`, `DefaultValueDecorators`, `DtoDecoratorError`), and with them a built class instance. The result is plain data: a suite that wants a class instance or a validated value passes `build()` to its constructor or schema. Importing the package no longer defines `Symbol.metadata`, and the package no longer depends on `@autometa/types`. `AM3201` and `AM3202` are retired, and five codes are new: `AM3203` (the defaults hold a value that cannot be copied), `AM3204` (a seed, override, supplier or edit does), `AM3205` (a subclass declares an instance field) and `AM3206` (a subclass constructor does not pass its argument to `super`), and `AM3207` (the defaults are not one plain object, for instance an array).

[The builder of 1.0](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#the-builder-of-10) maps each old call to its replacement, and [Builder](https://bendat.github.io/autometa/docs/reference/api/dto-builder) is the reference.
