import { orders } from "../../node";

const { Given, Then } = orders;

Given("the orders module is discoverable", ({ state }) => {
  state.ordersSeen = true;
});

Then("the orders module steps should run", ({ state, ensure }) => {
  ensure(state.ordersSeen).toStrictEqual(true);
});
