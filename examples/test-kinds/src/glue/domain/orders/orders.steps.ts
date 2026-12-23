// #region domain-steps
import { Given, Then, When } from "./node";

Given("a new order", ({ app, ensure }) => {
  ensure(app.till.bill()).toBe(0);
});

When("the customer orders {int} {word}", (quantity: number, drink: string, { app }) => {
  app.till.add(drink, quantity);
});

Then("the bill is {int}", (total: number, { app, ensure }) => {
  ensure(app.till.bill()).toBe(total);
});
// #endregion
