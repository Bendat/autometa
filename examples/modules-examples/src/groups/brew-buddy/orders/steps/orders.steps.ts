import { orders } from "../../node";

const { Given, Then } = orders;

Given("the brew-buddy orders module is discoverable", ({ state }) => {
  state.brewBuddyOrdersSeen = true;
});

Then("the brew-buddy orders module steps should run", ({ state, ensure }) => {
  ensure(state.brewBuddyOrdersSeen).toStrictEqual(true);
});
