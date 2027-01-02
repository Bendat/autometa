import { type OrderReply, Then, When } from "./suite";

When("a customer reads the menu", async ({ http, ensure }) => {
  ensure(await http.route("menu").get()).toHaveStatus(200);
});

When("a customer asks the price of a {word}", async (drink: string, { http, ensure }) => {
  ensure(await http.route("menu", drink).get()).toHaveStatus(200);
});

When("a customer orders a {word}", async (drink: string, { http, state }) => {
  state.order = await http.route("orders").data({ drink }).returns<OrderReply>().post();
});

Then("the café accepts the order", ({ state, ensure }) => {
  ensure(state.order).toHaveStatus(201);
});

Then("the order can be looked up", async ({ http, state, ensure }) => {
  ensure(await http.route("orders", state.order.data.id).get()).toHaveStatus(200);
});
