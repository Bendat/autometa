import { type OrderReply } from "../../suite";
import { Before, Given, Then, When } from "#groups/orders";

// #region orders-before
// Every scenario of the group starts with a customer: this hook seeds the slot, and a step may change it.
Before(({ state, log }) => {
  state.customer = "a walk-in customer";
  log(`serving ${state.customer}`);
});
// #endregion

// #region orders-tagged-before
// A hook with `tags` runs only for the scenarios that match. It runs after the group's other `Before` hook, so it wins.
Before({ name: "Maya is a regular", tags: "@regular" }, ({ state, log }) => {
  state.customer = "Maya";
  log(`serving ${state.customer}, a regular`);
});
// #endregion

// #region orders-steps
Given("the customer is {word}", (name: string, { state }) => {
  state.customer = name;
});

When("the customer orders {int} {drink}", async (quantity: number, name, { http, state }) => {
  state.order = await http.route("orders").data({ drink: name, quantity, customer: state.customer }).returns<OrderReply>().post();
});

Then("the bill is {int}", (total: number, { state, ensure }) => {
  ensure(state.order.data.total).toBe(total);
});

Then("the order is in the name of {string}", (name: string, { state, ensure }) => {
  ensure(state.order.data.customer).toBe(name);
});
// #endregion
