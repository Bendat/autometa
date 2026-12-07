import { scenarioExchanges } from "@autometa/core";
import type { LoyaltyCard } from "./node";
import { Given, Then, When } from "#groups/loyalty";

Given("the loyalty key is set", ({ env, ensure }) => {
  // Required in this group, so its type is `string`: no undefined to check.
  ensure(env.CAFE_LOYALTY_KEY.length > 0).toBe(true);
});

Then("the loyalty key is read by name and never listed", ({ env, ensure }) => {
  // A secret is not enumerable: it is left out of a spread, `Object.keys` and JSON, but a read by name still works.
  ensure(Object.keys(env).includes("CAFE_LOYALTY_KEY")).toBe(false);
  ensure(JSON.stringify(env).includes(env.CAFE_LOYALTY_KEY)).toBe(false);
});

// The group's `http` is the loyalty service's client (see node.ts): its base URL and its key header came from `env`.
When("I look up the card of {word}", async (holder: string, { http, state }) => {
  const card = await http.route("cards", holder).get<LoyaltyCard>();
  state.card = card.data;
});

Then("the card shows {int} stamps for {word}", (stamps: number, holder: string, { state, ensure }) => {
  ensure(state.card).toEqual({ holder, stamps, path: `/cards/${holder}`, key: state.card.key });
});

// The service echoed the header it saw, so the client really sent the env's key; and the ledger kept only its name.
Then("the service saw the key from the env and the ledger only the header's name", ({ state, env, ensure }) => {
  ensure(state.card.key).toBe(env.CAFE_LOYALTY_KEY);
  const exchanges = scenarioExchanges();
  ensure(exchanges.map((exchange) => exchange.params.header)).toEqual([["x-loyalty-key"]]);
  ensure(JSON.stringify(exchanges).includes(env.CAFE_LOYALTY_KEY)).toBe(false);
});
