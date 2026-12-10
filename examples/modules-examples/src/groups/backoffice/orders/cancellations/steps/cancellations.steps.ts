import { cancellations } from "../../../node";

const { Given, Then } = cancellations;

Given("the backoffice orders cancellations submodule is discoverable", ({ state }) => {
  state.backofficeCancellationsSeen = true;
});

Then("the backoffice orders cancellations submodule steps should run", ({ state, ensure }) => {
  ensure(state.backofficeCancellationsSeen).toStrictEqual(true);
});
