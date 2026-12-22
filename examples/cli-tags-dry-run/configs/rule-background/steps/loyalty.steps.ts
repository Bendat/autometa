import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({
  fixtures() {
    return { card: () => ({ open: false, points: 0 }) };
  },
});
export const { Given, When, Then } = root;

Given("the café is open", ({ app }) => {
  app.card.open = true;
});

// #region rule-background-step
Given("Maya has {int} loyalty points", (points: number, { app, attach }) => {
  app.card.points = points;
  // Recorded on this Background step, in every scenario of the Rule.
  attach("loyalty card", { member: "Maya", points });
});
// #endregion

When("Maya pays {int} points for an espresso", (cost: number, { app, ensure }) => {
  ensure(app.card.open).toStrictEqual(true);
  app.card.points -= cost;
});

Then("Maya has {int} points left", (points: number, { app, ensure }) => {
  ensure(app.card.points).toStrictEqual(points);
});
