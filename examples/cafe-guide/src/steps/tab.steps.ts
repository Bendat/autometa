import { Then, When } from "../suite";

// #region tab-steps
// `app.tab` is a fixture of the root: a new tab for each scenario, built the first time a step of the scenario reads it.
When("the customer puts a {drink} on the tab", (name, { app }) => {
  app.tab.add(name);
});

Then("the tab is {int}", (total: number, { app, ensure }) => {
  ensure(app.tab.total).toBe(total);
});
// #endregion
