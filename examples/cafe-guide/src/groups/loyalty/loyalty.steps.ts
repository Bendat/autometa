import type { LoyaltyCard } from "./node";
import { Then, When } from "#groups/loyalty";

// #region loyalty-steps
// The group's `http` is the loyalty service's client: its base URL and its key came from `env`.
When("I look up the card of {word}", async (holder: string, { http, state }) => {
  state.card = (await http.route("cards", holder).returns<LoyaltyCard>().get()).data;
});

Then("the card shows {int} stamps for {word}", (stamps: number, holder: string, { state, ensure }) => {
  ensure(state.card).toEqual({ holder, stamps });
});
// #endregion

// #region loyalty-flaky
// The loyalty service is slow to wake: its first answer about Sam is a 503. The step fails, the run tries the scenario again,
// and it passes. The scenario is reported as flaky, and the run is green.
Then("the service answered", ({ ensure }) => {
  ensure.http.last({ method: "GET" }).toHaveStatus(200);
});
// #endregion
