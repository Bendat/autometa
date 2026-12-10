import { menu } from "../../node";

const { Given, Then } = menu;

Given("the brew-buddy menu module is discoverable", ({ state }) => {
  state.brewBuddyMenuSeen = true;
});

Then("the brew-buddy menu module steps should run", ({ state, ensure }) => {
  ensure(state.brewBuddyMenuSeen).toStrictEqual(true);
});
