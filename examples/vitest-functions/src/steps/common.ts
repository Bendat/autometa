import { Given } from "../suite";
import { performRequest } from "../utils/http";
import { requireResponse } from "../utils/assertions";

// The base URL is `env.BREW_BUDDY_BASE_URL` (see suite.ts): this step checks that the API answers there.
Given("the Brew Buddy API base URL is configured", async (world) => {
  // Verify API is healthy
  await performRequest(world, "get", "/health");
  world.ensure(requireResponse(world.app.client)).toHaveStatus(200);
});

Given(
  "the Brew Buddy menu is reset to the default offerings",
  async (world) => {
    await performRequest(world, "post", "/admin/reset", {
      body: { scopes: ["menu", "recipes", "inventory", "loyalty", "orders"] },
    });
    world.ensure(requireResponse(world.app.client)).toHaveStatus(204);
  }
);

Given("the recipe catalog is reset to the default recipes", async (world) => {
  await performRequest(world, "post", "/admin/reset", {
    body: { scopes: ["recipes"] },
  });
  world.ensure(requireResponse(world.app.client)).toHaveStatus(204);
});

Given("the order queue is cleared", async (world) => {
  await performRequest(world, "post", "/admin/reset", {
    body: { scopes: ["orders"] },
  });
  world.ensure(requireResponse(world.app.client)).toHaveStatus(204);
});
