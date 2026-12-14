/**
 * Type-level playbook for a step's declared table and doc string.
 *
 * Checked by this package's `type-check` script; never executed. A line without a directive must
 * compile; a line marked `@ts-expect-error` must keep failing.
 */
import { defineDocStringType, defineTableType } from "@autometa/autometa/gherkin";

import { When, docStringOf, tableOf } from "../suite";
import { OrderPayloadSchema, orderJson, orderLine, type OrderLine, type OrderPayload } from "../support/typed-tables";
import type { HttpMethod } from "../utils/http";
import type { MenuRegion } from "../utils/regions";

type Assert<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false;

// This example's parameter types and the built-in ones type the cells.
When(
  "typed requests",
  { table: tableOf({ method: "httpMethod", region: "menuRegion", retries: "int" }) },
  (world) => {
    const [row] = world.table.hashes();
    type _row = Assert<
      Equal<NonNullable<typeof row>, { method: HttpMethod; region: MenuRegion; retries: number }>
    >;
  }
);

// Optional columns say so in their type.
When("typed staff", { table: tableOf({ name: "string", age: { type: "int", optional: true } }) }, (world) => {
  const [row] = world.table.hashes();
  type _age = Assert<Equal<NonNullable<typeof row>["age"], number | undefined>>;
});

// A registered table type gives the converted value.
When("typed lines", { table: orderLine }, (world) => {
  type _value = Assert<Equal<typeof world.table.value, OrderLine[]>>;
});

// A schema types the doc string's value.
When("typed order", { docString: docStringOf.json(OrderPayloadSchema) }, (world) => {
  type _value = Assert<Equal<typeof world.docString.value, OrderPayload>>;
  type _content = Assert<Equal<typeof world.docString.content, string>>;
});

// A registered doc-string type gives the converted value.
When("typed registered order", { docString: orderJson }, (world) => {
  type _value = Assert<Equal<typeof world.docString.value, OrderPayload>>;
});

// An optional declaration may give nothing.
When("typed optional", { table: tableOf({ a: "int" }).optional() }, (world) => {
  type _optional = Assert<Equal<typeof world.table, undefined | NonNullable<typeof world.table>>>;
  // @ts-expect-error the table may be undefined
  world.table.hashes();
});

// A column type that is not a parameter type is a compile error.
When(
  "typed misspelt",
  // @ts-expect-error unknown parameter type 'intt' in column 'a'
  { table: tableOf({ a: "intt" }) },
  () => undefined
);

// A step that declares nothing has no table and no doc string: reading either is a compile error that says what to add.
When("undeclared", (world) => {
  // @ts-expect-error This step declares no table: add { table: tableOf(...) } to its options
  world.table.hashes();
  // @ts-expect-error This step declares no doc string: add { docString: docStringOf() } to its options
  world.docString.content;
});

// A table type and a doc-string type are registered on the suite (tableTypes, docStringTypes) before a step names them.
const unregisteredLines = defineTableType({ name: "unregisteredLines", row: (cells) => cells });
const unregisteredNote = defineDocStringType({ name: "unregisteredNote", transformer: (content) => content.length });
// @ts-expect-error the table type 'unregisteredLines' is not registered on this node or its ancestors
When("unregistered table", { table: unregisteredLines }, () => undefined);
// @ts-expect-error the doc-string type 'unregisteredNote' is not registered on this node or its ancestors
When("unregistered note", { docString: unregisteredNote }, () => undefined);
