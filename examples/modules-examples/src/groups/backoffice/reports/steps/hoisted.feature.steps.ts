import { reports } from "../../node";

// Used by the hoisted feature scoped to `backoffice:reports` with `@scope(backoffice:reports)`.
const { Given, Then } = reports;

Given("the grouped steps are loaded", ({ state }) => {
  state.groupedSeen = true;
});

Then("the grouped step should run", ({ state, ensure }) => {
  ensure(state.groupedSeen).toStrictEqual(true);
});
