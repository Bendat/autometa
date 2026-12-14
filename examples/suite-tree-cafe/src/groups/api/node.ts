import { httpSteps } from "@autometa/autometa/http/steps";
import { provide, provideFrom, slot } from "@autometa/autometa";
import { env, http, stub } from "../../tokens";
import { root } from "../../suite";
import { loyaltyClient } from "./loyalty-client";
import { LoyaltyCards } from "./loyalty-cards";

/**
 * The `api` group: a folder of its own under `src/groups`, declared in `modules.groups` of the config. Its `state`
 * slot is seen by every module below it (see `orders`).
 *
 * It also adds a second service to every scenario below it: `loyaltyApi` is a client derived from the root's `http`
 * (`loyalty-client.ts`), and `loyaltyCards` is the class that asks it things (`loyalty-cards.ts`). The node only wires: what
 * each one reads is its `deps`, and the second layer reads the first.
 */
export const api = root.group("api", {
  use: [httpSteps],
  state: { customer: slot<string>() },
  // #region wiring
  fixtures({ layers }) {
    return layers(
      { loyaltyApi: provideFrom(loyaltyClient, { deps: [http, env, stub] }) },
      { loyaltyCards: provide(LoyaltyCards) }
    );
  },
  // #endregion wiring
});
export const { Given, When, Then, Before, After, BeforeRule, AfterRule } = api;
