import { Then, When } from "../suite";

// #region tab-steps
// `app.tab` is a fixture of the root: a new tab for each scenario, built the first time a step of the scenario reads it.
When("the customer puts the order on the tab", ({ app, state }) => {
  app.tab.totals.push(state.order.data.total);
});

Then("the tab is {int}", (total: number, { app, ensure }) => {
  ensure(app.tab.totals.reduce((sum, each) => sum + each, 0)).toBe(total);
});
// #endregion
