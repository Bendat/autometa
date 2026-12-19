# @autometa/dto-builder

Test data builders: the defaults once, as a whole valid value, and each scenario states what differs.
`@autometa/autometa` re-exports `Builder`, so a project imports it from there.

```ts
import { Builder } from "@autometa/dto-builder";

interface Order {
  id: number;
  customer: string;
  status: "open" | "paid";
  lines: { sku: string; qty: number }[];
  tags: string[];
}

class OrderBuilder extends Builder.of<Order>({
  id: () => nextOrderId(), // a function makes a fresh value for each builder
  customer: "Ada",
  status: "open",
  lines: [{ sku: "tea", qty: 1 }],
  tags: [],
}) {
  paid() {
    return this.with({ status: "paid" });
  }
  rush() {
    return this.edit((order) => {
      order.tags.push("rush");
    });
  }
}

new OrderBuilder().build(); // the default order
new OrderBuilder().with({ customer: "Grace" }).build(); // flat override
new OrderBuilder().paid().rush().build(); // variants compose
new OrderBuilder(existingOrder).paid().build(); // start from an object
```

- `Builder.of<T>(defaults)` returns a class. The defaults are a whole valid `T`, checked against the type.
- `with(overrides)` replaces fields, shallowly. `edit((draft) => ...)` changes a copy in plain JavaScript.
  Both return a new builder of the same class.
- `build()` returns plain data, synchronously, a fresh copy each call.
- Builder data is plain data: records, arrays, `Map`, `Set`, `Date`, `RegExp`, primitives, typed arrays and
  `DataView` over ordinary buffers, and `Error` (message, name, stack, `cause`). A function-valued field at
  any depth is a compile error. At run time one walk refuses anything else (a function, a symbol, shared
  memory, an uncopyable object), at any depth and naming the path: `AM3203` (defaults) or `AM3204`
  (seed, override, supplier, edit). A subclass
  with an instance field is `AM3205`, and a subclass constructor that does not forward its argument is
  `AM3206`. `T` is one object: an array, function or primitive root is a compile error, and `AM3207` at run time.

The reference, with generic shapes, library types, unions and Gherkin tables, is
[Builder](https://bendat.github.io/autometa/docs/reference/api/dto-builder). Moving from the old
`DtoBuilder` or the decorators: [The builder of 1.0](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#the-builder-of-10).

## Development

```bash
pnpm install
pnpm --filter @autometa/dto-builder build
pnpm --filter @autometa/dto-builder test
pnpm --filter @autometa/dto-builder type-check
```
