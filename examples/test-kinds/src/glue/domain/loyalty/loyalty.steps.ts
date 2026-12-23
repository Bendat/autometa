import { Given, Then, When } from "./node";

Given("a card with {int} stamp(s)", (count: number, { app }) => {
  app.card.stamp(count);
});

When("a drink is bought", ({ app }) => {
  app.card.stamp();
});

Then("the card holds {int} stamp(s)", (count: number, { app, ensure }) => {
  ensure(app.card.stamps()).toBe(count);
});
