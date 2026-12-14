import { is } from "@autometa/autometa/assert";

import { record } from "./journal";
import { Given, Then } from "./suite";

// ---------------------------------------------------------------------------
// Soft assertions and matcher values (features/soft-assertions.feature)
// ---------------------------------------------------------------------------

interface Order {
  readonly ticket: string;
  readonly price: number;
  readonly items: ReadonlyArray<{ readonly drink: string; readonly shots: number }>;
  readonly totals: { readonly issues: number; readonly cities: number; readonly chunks: number };
}

// Kept per scenario, keyed by the scenario's name: the steps of one scenario read the order its Given step made.
const orders = new Map<string, Order>();

function orderOf(scenario: string): Order {
  const order = orders.get(scenario);
  if (!order) {
    throw new Error("No order: the scenario has no 'an order with totals' step.");
  }
  return order;
}

Given(
  "an order with totals of {int} issues, {int} cities and {int} chunks",
  (issues: number, cities: number, chunks: number, { scenario }) => {
    orders.set(scenario.name, {
      ticket: "ord_1042",
      price: 4.503,
      items: [{ drink: "Flat White", shots: 2 }],
      totals: { issues, cities, chunks },
    });
  }
);

// Every check runs. A failing one does not stop the step: the step fails when
// it ends, and the error lists each failure with its label.
Then(
  "the totals are checked softly as {int} issues, {int} cities and {int} chunks",
  (issues: number, cities: number, chunks: number, { scenario, ensure }) => {
    const { totals } = orderOf(scenario.name);
    ensure.soft(totals.issues, { label: "totals.issues" }).toBe(issues);
    ensure.soft(totals.cities, { label: "totals.cities" }).toBe(cities);
    ensure.soft(totals.chunks, { label: "totals.chunks" }).toBe(chunks);
    record(scenario.name, "step: soft checks reached the end");
  }
);

// A hard assertion still throws at once; the soft failures collected before
// it are listed first.
Then(
  "the totals are checked softly, then one hard check expects {int} chunks",
  (chunks: number, { scenario, ensure }) => {
    const { totals } = orderOf(scenario.name);
    ensure.soft(totals.issues, { label: "totals.issues" }).toBe(0);
    ensure(totals.chunks, { label: "totals.chunks" }).toBe(chunks);
    record(scenario.name, "step: not reached after the hard failure");
  }
);

// Anything that is not an assertion (here a precondition) also ends the step,
// and is listed last, after the soft failures.
Then("a soft check fails, then a precondition throws", ({ scenario, ensure }) => {
  const { totals } = orderOf(scenario.name);
  ensure.soft(totals.issues, { label: "totals.issues" }).toBe(0);
  throw new Error("precondition: the order service answered 503");
});

// The block form: hard assertions inside ensure.all are collected, and the
// block throws one aggregated error at its end.
Then(
  "the totals are checked in a block as {int} issues, {int} cities and {int} chunks",
  (issues: number, cities: number, chunks: number, { scenario, ensure }) => {
    const { totals } = orderOf(scenario.name);
    ensure.all(() => {
      ensure(totals.issues, { label: "totals.issues" }).toBe(issues);
      ensure(totals.cities, { label: "totals.cities" }).toBe(cities);
      ensure(totals.chunks, { label: "totals.chunks" }).toBe(chunks);
    });
    record(scenario.name, "step: not reached after the block failed");
  }
);

Then("parsing a malformed body throws, checked softly", ({ scenario, ensure }) => {
  const body = '{"ticket": ';
  ensure.soft(() => JSON.parse(body)).toThrow(SyntaxError);
  record(scenario.name, "step: soft toThrow passed");
});

Then(
  "the order matches the shape with any id and a price close to {float}",
  (price: number, { scenario, ensure }) => {
    ensure(orderOf(scenario.name)).toMatchObject({
      ticket: is.stringMatching(/^ord_\d+$/),
      price: is.closeTo(price, 1),
      items: is.arrayContaining([is.objectContaining({ drink: "Flat White" })]),
      totals: is.objectContaining({ issues: is.any(Number) }),
    });
  }
);

Then(
  "the order is expected to match a ticket that starts with {string}",
  (prefix: string, { scenario, ensure }) => {
    ensure(orderOf(scenario.name)).toMatchObject({
      ticket: is.stringMatching(new RegExp(`^${prefix}`)),
      price: is.closeTo(4.5, 2),
    });
  }
);
