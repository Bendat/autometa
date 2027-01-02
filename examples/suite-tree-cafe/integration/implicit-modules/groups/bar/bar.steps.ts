import { bar } from "./node";

bar.When("I order a {word} at the bar", (drink, { state }) => {
  state.drink = drink;
});

bar.Then("the bar hands me a {word}", (drink, { state, ensure }) => {
  ensure(state.drink).toBe(drink);
});
