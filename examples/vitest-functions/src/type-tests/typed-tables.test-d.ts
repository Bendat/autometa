/**
 * Type-level playbook for a step's declared table and doc string.
 *
 * Checked by this package's `type-check` script; never executed. A line without a directive must
 * compile; a line marked `@ts-expect-error` must keep failing.
 */
import { Given, When, docStringOf, tableOf } from "../step-definitions";
import { OrderPayloadSchema, orderLine, type OrderLine, type OrderPayload } from "../support/typed-tables";
import type { HttpMethod } from "../utils/http";
import type { MenuRegion } from "../utils/regions";

type Assert<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false;

// The runner's own parameter types and the built-in ones type the cells.
When(
  "typed requests",
  (world) => {
    const [row] = world.table.hashes();
    type _row = Assert<
      Equal<NonNullable<typeof row>, { method: HttpMethod; region: MenuRegion; retries: number }>
    >;
  },
  { table: tableOf({ method: "httpMethod", region: "menuRegion", retries: "int" }) }
);

// Optional columns say so in their type.
When(
  "typed staff",
  (world) => {
    const [row] = world.table.hashes();
    type _age = Assert<Equal<NonNullable<typeof row>["age"], number | undefined>>;
  },
  { table: tableOf({ name: "string", age: { type: "int", optional: true } }) }
);

// A registered table type gives the converted value.
When(
  "typed lines",
  (world) => {
    type _value = Assert<Equal<typeof world.table.value, OrderLine[]>>;
  },
  { table: orderLine }
);

// A schema types the doc string's value.
When(
  "typed order",
  (world) => {
    type _value = Assert<Equal<typeof world.docString.value, OrderPayload>>;
    type _content = Assert<Equal<typeof world.docString.content, string>>;
  },
  { docString: docStringOf.json(OrderPayloadSchema) }
);

// A step that declares no table has none on its world.
Given("nothing declared", (world) => {
  // @ts-expect-error the step declares no table
  world.table;
});

// transpose needs a table.
// @ts-expect-error transpose needs a table option
When("transposed without a table", () => undefined, { transpose: true });
