import { Then } from "../suite";
import { scenarioSlots } from "../world";

Then("debug world state", (world) => {
  // Slots are not enumerable, so the ones this scenario set are listed by name.
  const state = Object.fromEntries(
    (Object.keys(scenarioSlots) as Array<keyof typeof scenarioSlots>)
      .filter((name) => world.state.has(name))
      .map((name) => [name, world.state[name]])
  );
  console.log("=== World State Debug ===");
  console.log("Scenario:", JSON.stringify(state, null, 2));
  console.log("App:", JSON.stringify(world.app.client, null, 2));
  console.log("Lifecycle:", JSON.stringify(world.app.shared.lifecycle, null, 2));
  console.log("========================");
});

Then("log response body", (world) => {
  console.log("Response Body:", JSON.stringify(world.app.client.lastResponseBody, null, 2));
});
