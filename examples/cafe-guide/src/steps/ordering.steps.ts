import { type OrderReply, Given, Then, When } from "../suite";

// #region order-when
When("a customer orders a {drink}", async (name, { http, state, app }) => {
  // #region order-request
  const response = await http.route("orders").data({ drink: name }).returns<OrderReply>().post();
  // #endregion
  // #region order-remember
  state.order = response;
  // #endregion
  app.tab.totals.push(response.data.total);
});
// #endregion

// #region order-then
Then("the café accepts the order", ({ state, ensure }) => {
  ensure(state.order.status).toBe(201);
});

Then("the order is for a {drink}", (name, { state, ensure }) => {
  ensure(state.order.data.drink).toBe(name);
  ensure(state.order.data.drink).toBeOnTheMenu();
});

Then("the tab is {int}", (total: number, { app, ensure }) => {
  ensure(app.tab.totals.reduce((sum, each) => sum + each, 0)).toBe(total);
});
// #endregion

// #region order-collect
// A later step reads what an earlier one stored: the order's id comes from the response the first step kept.
When("the customer collects the order", async ({ http, state }) => {
  const found = await http.route("orders", state.order.data.id).returns<OrderReply>().get();
  state.order = found;
});

Then("the order is waiting to be made", ({ state, ensure }) => {
  ensure(state.order.data.status).toBe("queued");
});
// #endregion

// #region order-fresh
// Each scenario starts with empty slots: what an earlier scenario ordered is not here.
Then("nothing has been ordered yet", ({ state, ensure }) => {
  ensure(state.has("order")).toBe(false);
});
// #endregion
