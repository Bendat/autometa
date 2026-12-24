import { After, Before, Given, Then } from "#groups/api/timing";

/** When the scenario before this one began: what the module keeps between the scenarios of its one feature file. */
let previousStart: number | undefined;

Before(({ scenario, state }) => {
  state.startSeenByHook = scenario.startedAt.getTime();
});

After(({ scenario }) => {
  previousStart = scenario.startedAt.getTime();
});

// Long enough that the next scenario cannot begin in the same millisecond.
Given("a moment passes", async () => {
  await new Promise((resolve) => setTimeout(resolve, 5));
});

Then("the step reads the start the Before hook read", ({ scenario, state, ensure }) => {
  ensure(scenario.startedAt.getTime()).toBe(state.startSeenByHook);
  // Nothing the scenario did is older than its start, so it bounds a check with no slot of its own.
  ensure(new Date()).not.toBeBefore(scenario.startedAt);
});

// Needs the scenario above it to have run: the two share this process, in the order of the feature file.
Then("this scenario started after the one before it", ({ scenario, state, ensure }) => {
  ensure(scenario.startedAt.getTime()).toBeGreaterThan(ensure(previousStart).toBeDefined().value);
  ensure(scenario.startedAt.getTime()).toBe(state.startSeenByHook);
});

Then("the menu serves a latte and a cortado", ({ ensure }) => {
  ensure.menu.serves(["latte", "cortado"]);
});

Then("the menu does not serve a list with tea on it", ({ ensure }) => {
  ensure.not.menu.serves(["latte", "tea"]);
});
