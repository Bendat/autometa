import { record, sleep } from "./journal";
import { After, Before, Then, When } from "./suite";

// ---------------------------------------------------------------------------
// Steps with and without their own timeout (features/timeouts.feature)
// ---------------------------------------------------------------------------

// Fails with: Step "When the inventory service answers after 800ms" timed out after 200ms
When("the inventory service answers after {int}ms", { timeout: 200 }, async (ms: number) => {
  await sleep(ms);
});

// No timeout of its own: only the scenario timeout (test.timeout) applies.
When("the report service answers after {int}ms", async (ms: number) => {
  await sleep(ms);
});

// A step timeout longer than the scenario timeout, so the scenario timeout fires first. The suite tree takes a step's
// timeout in milliseconds only; the builder's `{ duration, unit }` form (five seconds) is written as 5000 here.
When("the archive service answers after {int}ms", { timeout: 5000 }, async (ms: number) => {
  await sleep(ms);
});

Then("the scenario carries on", ({ scenario }) => {
  record(scenario.name, "step: the scenario carries on");
});

// ---------------------------------------------------------------------------
// Hooks with their own timeout
// ---------------------------------------------------------------------------

// TODO(D-67): a hook's own timeout is not built. The suite tree's hook options are { tags, order } only, so these hooks
// run to the end of their sleep, and features/timeouts.feature's hook scenarios pass. Restore `timeout: 100` when the
// tree takes it: "warm cache" (Before, 400ms sleep, tags "@timeouts and @slow-setup") and "flush metrics" (After, 400ms
// sleep, order 2, tags "@timeouts and @slow-teardown").
Before({ tags: "@timeouts and @slow-setup" }, async () => {
  await sleep(400);
});

After({ tags: "@timeouts and @slow-teardown", order: 2 }, async ({ scenario }) => {
  record(scenario.name, "flush metrics");
  await sleep(400);
});

// Runs after "flush metrics" (lower order) even though that hook timed out in the builder.
After({ tags: "@timeouts and @slow-teardown", order: 1 }, ({ scenario }) => {
  record(scenario.name, "close session");
});
