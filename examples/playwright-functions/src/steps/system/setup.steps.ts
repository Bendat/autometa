import { Given } from "../../suite";

// The base URL is `env.BREW_BUDDY_BASE_URL` (see suite.ts): the `http` fixture is aimed at it, and this step checks
// that the API answers there.
Given("the Brew Buddy API base URL is configured", async (world) => {
  // Verify API is healthy
  await world.app.client.history.track(world.app.client.admin.healthCheck());
  world.ensure.response.hasStatus(200);
});

Given("the Brew Buddy menu is reset to the default offerings", async (world) => {
  await world.app.client.history.track(world.app.client.admin.reset({
    scopes: ["menu", "recipes", "inventory", "loyalty", "orders"],
  }));
  world.ensure.response.hasStatus(204);
});

Given("the recipe catalog is reset to the default recipes", async (world) => {
  await world.app.client.history.track(world.app.client.admin.reset({ scopes: ["recipes"] }));
  world.ensure.response.hasStatus(204);
});

Given("the order queue is cleared", async (world) => {
  await world.app.client.history.track(world.app.client.admin.reset({ scopes: ["orders"] }));
  world.ensure.response.hasStatus(204);
});
