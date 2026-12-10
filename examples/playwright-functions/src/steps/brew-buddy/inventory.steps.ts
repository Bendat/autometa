import { Given, Then, type World } from "../../suite";
import { parseInventory } from "../../brew-buddy/domain/parsers";

Given(
  "the inventory for {string} is set to {int} drinks",
  async (item: string, quantity: number, world: World) => {
    await world.app.client.history.track(world.app.client.inventory.update(item, { quantity }));
    world.ensure.response.hasStatus(200);

    const inventory = parseInventory(world.app.client.history.lastResponseBody);
    world.app.client.memory.rememberInventory(inventory);
    world.state.expectOrderFailure = quantity <= 0;
  }
);

Then(
  "the inventory for {string} is restored to {int} drinks",
  async (item: string, quantity: number, world: World) => {
    await world.app.client.history.track(world.app.client.inventory.update(item, { quantity }));
    world.ensure.response.hasStatus(200);
  }
);
