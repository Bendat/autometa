import { Given, Then, When } from "./node";

Given("a card with {int} stamp(s)", (count: number, { app, ensure }) => {
  ensure(app.api.post({ drinks: count }).status).toBe(201);
});

When("a drink is bought", ({ app, ensure }) => {
  ensure(app.api.post({ drinks: 1 }).status).toBe(201);
});

Then("the card holds {int} stamp(s)", (count: number, { app, ensure }) => {
  ensure(app.api.get().body.stamps).toBe(count);
});
