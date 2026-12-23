// #region component-steps
import { Given, Then, When } from "./node";

Given("a new order", ({ app, ensure }) => {
  ensure(app.api.get().body.bill).toBe(0);
});

When("the customer orders {int} {word}", (quantity: number, drink: string, { app, state, ensure }) => {
  state.reply = app.api.post({ drink, quantity });
  ensure(state.reply.status).toBe(201);
});

Then("the bill is {int}", (total: number, { state, ensure }) => {
  ensure(state.reply.body.bill).toBe(total);
});
// #endregion
