import { ensure } from "@autometa/autometa";

import { Given, Then, type World } from "../../suite";
import { recall } from "../../world";
import type { LoyaltyAccount } from "../../../../.api/src/types/domain.js";
import { parseLoyalty } from "../../brew-buddy/domain/parsers";
import { requireResponse } from "../../brew-buddy/domain/ensure/facets";

Given(
  "a loyalty account exists for {string}",
  async (email: string, world: World) => {
    await world.app.client.history.track(world.app.client.loyalty.update(email, { points: 0 }));
    world.ensure(requireResponse(world)).toHaveStatus(200);

    const account = parseLoyalty(world.app.client.history.lastResponseBody);
    world.app.client.memory.rememberLoyalty(account);
  }
);

Then("the loyalty account should earn 10 points", async (world: World) => {
  const loyalty = ensure(recall(world.state, "loyaltyAccount"), {
    label: "No loyalty account is registered in the current scenario.",
  })
    .toBeDefined()
    .value as LoyaltyAccount;

  const baseline = loyalty.points;

  await world.app.client.history.track(world.app.client.loyalty.get(loyalty.email));
  world.ensure(requireResponse(world)).toHaveStatus(200);

  const updated = parseLoyalty(world.app.client.history.lastResponseBody);
  ensure(updated.points, {
    label: `Expected loyalty account to gain 10 points (baseline ${baseline}).`,
  }).toStrictEqual(baseline + 10);

  world.app.client.memory.rememberLoyalty(updated);
});
