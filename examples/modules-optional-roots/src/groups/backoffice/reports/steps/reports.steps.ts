import { reports } from "../../node";

const { Given, Then } = reports;

Given("the reports module is discoverable", ({ state }) => {
  state.reportsSeen = true;
});

Then("the reports module steps should run", ({ state, ensure }) => {
  ensure(state.reportsSeen).toStrictEqual(true);
});
