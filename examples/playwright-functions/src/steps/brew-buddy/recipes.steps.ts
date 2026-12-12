import { Given, Then, type World } from "../../suite";
import { requireResponse } from "../../brew-buddy/domain/ensure/facets";

Given("a recipe exists named {string}", async (name: string, world: World) => {
  await world.app.client.arrangeRecipes.ensureExists(name);
  world.ensure(requireResponse(world)).toHaveStatus([200, 201]);
});

Then(
  "the recipe {string} should not be present when I list recipes",
  async (name: string, world: World) => {
    await world.app.client.history.track(world.app.client.recipes.list());
    world.ensure(requireResponse(world)).toHaveStatus(200);

    world.ensure.recipes.doesNotContain(name);
  }
);
