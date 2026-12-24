import { assertionChecks, defineMatcher, type ExpectedTable } from "@autometa/autometa";

export interface OrderLine {
  readonly drink: string;
  readonly quantity: number;
}

export interface Order {
  readonly id: string;
  readonly status: string;
  readonly lines: readonly OrderLine[];
}

/** `ensure(order).toBePaidFor(table)`: the order is paid, and its lines are the table's. */
export const toBePaidFor = defineMatcher({
  check: (actual: Order, lines: ExpectedTable<OrderLine>) => {
    const paid = assertionChecks.toMatchObject(actual, { status: "paid" });
    if (!paid.pass) return paid;
    return assertionChecks.toMatchTable(actual.lines, lines, { label: "lines" });
  },
});
