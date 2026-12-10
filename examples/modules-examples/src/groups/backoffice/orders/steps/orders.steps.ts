import { orders } from "../../node";

const { Given, Then } = orders;

Given("the backoffice orders module is discoverable", ({ state }) => {
  state.backofficeOrdersSeen = true;
});

Then("the backoffice orders module steps should run", ({ state, ensure }) => {
  ensure(state.backofficeOrdersSeen).toStrictEqual(true);
});
