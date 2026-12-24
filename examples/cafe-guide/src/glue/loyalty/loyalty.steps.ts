// #region loyalty-steps
import { Then, When } from "#groups/loyalty";

When("I look up the card of {word}", async (holder: string, { app, state }) => {
  state.card = await app.cards.cardOf(holder);
});

Then("the card shows {int} stamps for {word}", (stamps: number, holder: string, { state, ensure }) => {
  ensure(state.card).toHaveStatus(200);
  ensure(state.card.data).toEqual({ holder, stamps });
});
// #endregion

// #region loyalty-flaky
// The loyalty service is slow to wake: its first answer about Sam is a 503. The step fails, the run tries the scenario again,
// and it passes. The scenario is reported as flaky, and the run is green.
Then("the service answered", ({ state, ensure }) => {
  ensure(state.card).toHaveStatus(200);
});
// #endregion
