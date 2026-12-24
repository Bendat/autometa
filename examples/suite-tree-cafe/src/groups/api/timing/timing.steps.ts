import { AfterFeature, Before, Then } from "#groups/api/timing";

Before(async ({ scenario, state, app }) => {
  state.startSeenByHook = scenario.startedAt.getTime();
  app.starts.push(scenario.startedAt.getTime());
  // Long enough that the next scenario to run cannot begin in the same millisecond, whichever one it is.
  await new Promise((resolve) => setTimeout(resolve, 5));
});

// Each scenario has a start of its own. Checked over whichever scenarios ran, in any order: one run alone passes too.
AfterFeature(({ app, ensure }) => {
  ensure(app.starts.length).toBeGreaterThanOrEqual(1);
  ensure(app.starts).toHaveUniqueItems();
});

Then("the step reads the start the Before hook read", ({ scenario, state, ensure }) => {
  ensure(scenario.startedAt.getTime()).toBe(state.startSeenByHook);
});

// Nothing the scenario did is older than its start, so it bounds a check with no slot of its own.
Then("nothing the scenario does is older than its start", ({ scenario, ensure }) => {
  ensure(new Date()).not.toBeBefore(scenario.startedAt);
});

Then("the menu serves a latte and a cortado", ({ ensure }) => {
  ensure.menu.serves(["latte", "cortado"]);
});

Then("the menu does not serve a list with tea on it", ({ ensure }) => {
  ensure.not.menu.serves(["latte", "tea"]);
});
