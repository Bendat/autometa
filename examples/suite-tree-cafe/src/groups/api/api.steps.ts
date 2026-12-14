import { journal, ruleJournal } from "../../journal";
import { scenarioExchanges } from "@autometa/autometa";
import type { MenuReply } from "../../suite";
import { After, AfterRule, Before, BeforeRule, Given, Then, When } from "#groups/api";
import { stubAddress } from "./stub-address";

// Same hook kind as the root's, and one level down: it runs after the root's.
Before(() => {
  journal.record("api:before");
});

// A default for the group's state slot: every scenario below the group starts with a customer, and a step may change it.
Before(({ state }) => {
  state.customer = "a walk-in customer";
});

// Ends after the orders module's and the refunds submodule's After hooks, which the teardown runs first, deepest first. For
// a scenario of the refunds submodule the last three entries must say so; the check throws, and the scenario fails, if not.
After(({ ensure }) => {
  journal.record("api:after");
  if (journal.entries().includes("refunds:before")) {
    ensure(journal.entries().slice(-3)).toEqual(["refunds:after", "orders:after", "api:after"]);
  }
});

// Rule hooks of the group: they run for every feature below the group that has a `Rule:`, once for each rule, around the
// rule's scenarios. The group's run after the root's before the rule, and the module's own hooks run after the group's.
// After the rule the order turns round: the module's first, the group's last.
BeforeRule(({ rule }) => {
  ruleJournal.record(`api before ${rule.name}`);
});

AfterRule(({ rule }) => {
  ruleJournal.record(`api after ${rule.name}`);
});

Given("the api group steps are loaded", () => {
  journal.record("api:seen");
});

Given("the api group serves a {drink}", (name: string, { ensure, is }) => {
  ensure(name).toBeOnTheMenu();
  ensure({ served: name, extras: 0 }).toEqual({ served: is.toBeOnTheMenu(), extras: 0 });
  journal.record(`api:served:${name}`);
});

Then("the api setup ran after the root setup", ({ ensure }) => {
  ensure(journal.entries().slice(0, 2)).toEqual(["root:before", "api:before"]);
});

// Two services in one scenario: the root's `http` is the cafe, `app.loyaltyApi` the loyalty service.
When("I ask the cafe for a latte and the loyalty service for the card of {word}", async (holder: string, { http, app, state }) => {
  state.reply = await http.route("menu", "latte").returns<MenuReply>().get();
  const card = await app.loyaltyApi.route("cards", holder).returns<{ holder: string; stamps: number }>().get();
  state.customer = `${card.data.holder} with ${card.data.stamps} stamps`;
});

Then("the ledger lists the cafe call and then the loyalty call", ({ ensure, env }) => {
  const exchanges = scenarioExchanges();
  ensure(exchanges.map((exchange) => exchange.params.header)).toEqual([["api-key"], ["x-loyalty-key"]]);
  ensure(exchanges.map((exchange) => exchange.status)).toEqual([200, 200]);
  // Neither key is in a record: a record names headers, never what they carried.
  ensure(JSON.stringify(exchanges).includes(env.CAFE_API_KEY)).toBe(false);
  ensure(JSON.stringify(exchanges).includes(env.CAFE_LOYALTY_KEY ?? "no key")).toBe(false);
});

Then("the card is Maya's, with 4 stamps", ({ state, ensure }) => {
  ensure(state.customer).toBe("Maya with 4 stamps");
});

// The text names neither `stub` nor `http`: the helper awaits the stub itself.
Then("the stand-in cafe has an address", async ({ ensure }) => {
  ensure(await stubAddress()).toMatch(/^[a-z]+:\/\/127\.0\.0\.1:\d+$/);
});
