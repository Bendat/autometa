import { reports } from "../../node";

const { Given, Then } = reports;

Given("the backoffice reports module is discoverable", ({ state }) => {
  state.backofficeReportsSeen = true;
});

Then("the backoffice reports module steps should run", ({ state, ensure }) => {
  ensure(state.backofficeReportsSeen).toStrictEqual(true);
});
