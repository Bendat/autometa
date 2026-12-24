import { Then, When } from "#groups/loyalty";

When("I look up the card of {word}", async (holder: string, { app, state }) => {
  state.card = await app.cards.cardOf(holder);
});

Then("the card shows {int} stamps for {word}", (stamps: number, holder: string, { state, ensure }) => {
  ensure(state.card).toHaveStatus(200);
  ensure(state.card.data).toEqual({ holder, stamps });
});
