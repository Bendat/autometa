/**
 * Type-level playbook for a step's declared table and doc string, read with `readTable` and `readDocString`.
 *
 * Checked by this package's `type-check` script; never executed. A line without a directive must
 * compile; a line marked `@ts-expect-error` must keep failing.
 */
import { docStringOf } from "@autometa/core/gherkin";

import { When } from "../suite";
import { readDocString, readTable, tableOf } from "../support/step-data";
import { OrderPayloadSchema, orderLine, type OrderLine, type OrderPayload } from "../support/typed-tables";
import type { HttpMethod } from "../utils/http";
import type { MenuRegion } from "../utils/regions";

type Assert<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false;

// This example's parameter types and the built-in ones type the cells.
When("typed requests", async (world) => {
  const table = await readTable(world, tableOf({ method: "httpMethod", region: "menuRegion", retries: "int" }));
  const [row] = table.hashes();
  type _row = Assert<
    Equal<NonNullable<typeof row>, { method: HttpMethod; region: MenuRegion; retries: number }>
  >;
});

// Optional columns say so in their type.
When("typed staff", async (world) => {
  const table = await readTable(world, tableOf({ name: "string", age: { type: "int", optional: true } }));
  const [row] = table.hashes();
  type _age = Assert<Equal<NonNullable<typeof row>["age"], number | undefined>>;
});

// A registered table type gives the converted value.
When("typed lines", async (world) => {
  const table = await readTable(world, orderLine);
  type _value = Assert<Equal<typeof table.value, OrderLine[]>>;
});

// A schema types the doc string's value.
When("typed order", async (world) => {
  const docString = await readDocString(world, docStringOf.json(OrderPayloadSchema));
  type _value = Assert<Equal<typeof docString.value, OrderPayload>>;
  type _content = Assert<Equal<typeof docString.content, string>>;
});

// An optional declaration may give nothing.
When("typed optional", async (world) => {
  const table = await readTable(world, tableOf({ a: "int" }).optional());
  type _optional = Assert<Equal<typeof table, undefined | typeof table>>;
  // @ts-expect-error the table may be undefined
  table.hashes();
});

// A column type that is not a parameter type is a compile error.
When("typed misspelt", async (world) => {
  // @ts-expect-error unknown parameter type 'intt' in column 'a'
  await readTable(world, tableOf({ a: "intt" }));
});
