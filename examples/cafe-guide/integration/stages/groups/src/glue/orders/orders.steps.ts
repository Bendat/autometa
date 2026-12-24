import { type OrderReply } from "../../suite";
import { Given, Then, When } from "#groups/orders";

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
