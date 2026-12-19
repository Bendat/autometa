import { technical } from "#groups/api/technical";

const { Then, When, tableOf } = technical;

// #region json-columns
// Every column is `json`: a cell is `#null`, `#notpresent`, a JSON value, or else text. One table row can then say a field is
// absent, null, the wrong type or fine, in the same words the technical steps use in a request. The row is typed
// `{ drink?: unknown; quantity?: unknown }`: a key a cell left out with `#notpresent` is not in it.
When("I place an order with:", { table: tableOf({ drink: "json", quantity: "json" }) }, async ({ table, app }) => {
  const [order] = table.hashes();
  await app.ordersApi.route("orders").data(order).post();
});
// #endregion json-columns

Then("the cafe takes the order", ({ ensure }) => {
  ensure.http.last({ method: "POST" }).toHaveStatus(201);
});

Then("the cafe refuses the order", ({ ensure }) => {
  ensure.http.last({ method: "POST" }).toHaveStatus(400);
});
