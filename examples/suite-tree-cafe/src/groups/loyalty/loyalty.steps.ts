import { scenarioExchanges } from "@autometa/autometa";
import type { LoyaltyCard } from "./node";
import { Given, Then, When } from "#groups/loyalty";

Given("the loyalty key is set", ({ env, ensure }) => {
  // Required in this group, so its type is `string`: no undefined to check.
  ensure(env.CAFE_LOYALTY_KEY.length).toBeGreaterThan(0);
});

Then("the loyalty key is read by name and never listed", ({ env, ensure }) => {
  // A secret is not enumerable: it is left out of a spread, `Object.keys` and JSON, but a read by name still works.
  ensure(Object.keys(env)).not.toContain("CAFE_LOYALTY_KEY");
  ensure(JSON.stringify(env)).not.toContain(env.CAFE_LOYALTY_KEY);
});

/**
 * What a 200 from the loyalty service must look like. `.returns({ 200: loyaltyCard })` runs it on every 200 body and
 * types `res.data` by what it returns: a card that is not one fails the step instead of failing a later assertion.
 */
function loyaltyCard(body: unknown): LoyaltyCard {
  const card = body as Partial<LoyaltyCard> | null;
  if (typeof card?.holder !== "string" || typeof card.stamps !== "number") {
    throw new Error(`the loyalty service answered a card with no holder and stamps: ${JSON.stringify(body)}`);
  }
  return card as LoyaltyCard;
}

// The group's `http` is the loyalty service's client (see node.ts): its base URL and its key header came from `env`.
// `.expect(200)` is a precondition: any other status throws, and narrows `data` to the card.
When("I look up the card of {word}", async (holder: string, { http, state }) => {
  const card = (await http.route("cards", holder).returns({ 200: loyaltyCard }).get()).expect(200);
  state.card = card.data;
});

Then("the card shows {int} stamps for {word}", (stamps: number, holder: string, { state, ensure }) => {
  ensure(state.card).toEqual({ holder, stamps, path: `/cards/${holder}`, key: state.card.key });
});

// A migration-style step, written as a RegExp as it was in Cucumber-JS: its groups arrive as strings, then the world, and
// `this` is the world. No parameter type converts them, so the stamps are compared as the text the feature gives.
Then(/^the card for (\w+) has (\d+) stamps$/, function (...args: unknown[]) {
  const [holder, stamps] = args as [string, string];
  this.ensure(this.state.card).toMatchObject({ holder, stamps: Number(stamps) });
});

// The service echoed the header it saw, so the client really sent the env's key; and the ledger kept only its name.
Then("the service saw the key from the env and the ledger only the header's name", ({ state, env, ensure }) => {
  ensure(state.card.key).toBe(env.CAFE_LOYALTY_KEY);
  const exchanges = scenarioExchanges();
  ensure(exchanges.map((exchange) => exchange.params.header)).toEqual([["x-loyalty-key"]]);
  ensure(JSON.stringify(exchanges).includes(env.CAFE_LOYALTY_KEY)).toBe(false);
});
