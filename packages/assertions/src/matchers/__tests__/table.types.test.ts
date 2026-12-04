/**
 * Type-level checks for the table matchers. The calls that must not compile sit in a function
 * that is never run, so `// @ts-expect-error` marks each one without throwing at run time.
 * They are checked by `tsc` (see the repository's type-check), not by Vitest.
 */
import { describe, expect, expectTypeOf, it } from "vitest";

import type { EnsureChain, ExpectedTable, TableArgument, TextTable } from "../../ensure";
import { ensure } from "../../ensure";
import { is, type DeepPartialExpected } from "../../is";

interface Order {
  ticket: string;
  drink: string;
  size: "S" | "M" | "L";
  shots: number;
  createdAt: Date;
}

declare const orders: Order[];
declare const textTable: TextTable;
declare const whatever: unknown;

function compileTimeChecks(): void {
  // The step's table (compared as text) fits any array of rows.
  ensure(orders).toMatchTable(textTable);
  ensure(orders).toMatchTableInAnyOrder(textTable);
  ensure(orders).toContainTableRows(textTable);

  // Rows built in code are checked against the subject's row type, and may hold matcher values.
  ensure(orders).toMatchTable([{ drink: "Latte", shots: 1 }]);
  ensure(orders).toMatchTable([
    { drink: is.stringMatching(/^L/), shots: is.any(Number), createdAt: is.any(Date) },
  ]);
  ensure(orders).toMatchTable({ hashes: () => [{ drink: "Latte", size: "L" as const }] });
  ensure(orders).toContainTableRows([{ size: "M" }]);

  // @ts-expect-error shots is a number: a string matcher does not fit
  ensure(orders).toMatchTable([{ shots: is.stringMatching(/1/) }]);
  // @ts-expect-error a misspelt field in an expected row
  ensure(orders).toMatchTable([{ drnk: "Latte" }]);
  // @ts-expect-error size is "S" | "M" | "L"
  ensure(orders).toMatchTableInAnyOrder([{ size: "XL" }]);
  // @ts-expect-error shots is a number, not text
  ensure(orders).toContainTableRows([{ shots: "2" }]);

  // The subject has to be rows.
  // @ts-expect-error a single row is not an array
  ensure(orders[0]).toMatchTable(textTable);
  // @ts-expect-error a string is not an array of rows
  ensure("x").toContainTableRows(textTable);
  // @ts-expect-error unknown subjects must be narrowed or cast first
  ensure(whatever).toMatchTableInAnyOrder(textTable);
}
void compileTimeChecks;

describe("table matcher types", () => {
  it("name the subject requirement in the argument type", () => {
    expectTypeOf<TableArgument<Order, "toMatchTable">>().toEqualTypeOf<"toMatchTable needs an array of rows as the subject">();
    expectTypeOf<TableArgument<Order[], "toMatchTable">>().toEqualTypeOf<ExpectedTable<Order>>();
  });

  it("accept the text table, a hashes() source, or partial rows", () => {
    expectTypeOf<TextTable>().toMatchTypeOf<ExpectedTable<Order>>();
    expectTypeOf<readonly DeepPartialExpected<Order>[]>().toMatchTypeOf<ExpectedTable<Order>>();
    expectTypeOf<{ hashes(): { drink: string }[] }>().toMatchTypeOf<ExpectedTable<Order>>();
  });

  it("keep the chain and its subject type", () => {
    expectTypeOf<ReturnType<EnsureChain<Order[]>["toMatchTable"]>>().toEqualTypeOf<EnsureChain<Order[]>>();
    expect(true).toBe(true);
  });
});
