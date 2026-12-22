import { till } from "../../../till";
import { Given, Then, When, docStringOf, tableOf } from "#groups/api/orders";
import { orderNote } from "./note";

// A step declares the table it reads in its options. `quantity` is an {int} and `drink` is the root's {drink}
// parameter type, so each cell is matched whole and converted like step text, and `table.hashes()` is typed:
// `{ quantity: number; drink: Drink }[]`. A feature that gave this step no table would fail it, naming the step (AM2301).
When(
  "the customer orders these drinks:",
  { table: tableOf({ quantity: "int", drink: "drink" }) },
  ({ table, state }) => {
    state.totals = table.hashes().map(({ drink, quantity }) => till.place(drink, quantity).body.total ?? 0);
  }
);

Then("the totals are {int} and {int}", (first: number, second: number, { state, ensure }) => {
  ensure(state.totals).toEqual([first, second]);
});

// A table the step may not get is declared `.optional()`: `table` is then `undefined` when the feature gives none.
Given("the customer is one of these regulars:", { table: tableOf({ name: "string" }).optional() }, ({ table, state }) => {
  state.customer = table?.hashes()[0]?.name ?? "a walk-in customer";
});

// A doc string is declared the same way. `docStringOf.json(schema)` parses the text and checks it against the schema before
// the step runs, so `docString.value` is an `OrderNote`; `content` is the text as written and `contentType` the tag
// after the opening quotes.
When("the customer leaves this note:", { docString: docStringOf.json(orderNote) }, ({ docString, state }) => {
  state.note = docString.value;
});

Then("the note is for {word} and reads {string}", (name: string, text: string, { state, ensure }) => {
  ensure(state.note.for).toBe(name);
  ensure(state.note.text).toBe(text);
});

// A table whose fields the feature chooses: `extraColumns: "json"` reads every column the step does not name as a `json`
// cell, and `transpose: true` reads the first column as the fields. `#null` is `null`, and a `#notpresent` field is not in
// the record at all.
When("the customer describes an order field by field:", { table: tableOf({}, { extraColumns: "json" }), transpose: true }, ({ table, state }) => {
  const [order = {}] = table.hashes();
  state.described = order;
});

Then("the order described is exactly:", { docString: docStringOf.json() }, ({ docString, state, ensure }) => {
  // Strict: a number is not its text, and a key that is there with `undefined` is not an absent key.
  ensure(state.described).toStrictEqual(docString.value);
});

// A step that declares no table or doc string is given none. A feature that does give one fails it when it starts:
// "has a table in the feature, but its definition declares none" (AM2302), or "has a doc string ..." (AM2309).
