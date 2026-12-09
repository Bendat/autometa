import { messageOf, record, sleep } from "./journal";
import { After, Before, Then, When } from "./suite";

// ---------------------------------------------------------------------------
// Steps with and without their own timeout (features/timeouts.feature)
// ---------------------------------------------------------------------------

// Fails with: Step "When the inventory service answers after 800ms" timed out after 200ms
When("the inventory service answers after {int}ms", { timeout: "200ms" }, async (ms: number) => {
  await sleep(ms);
});

// No timeout of its own: only the scenario timeout (test.timeout) applies.
When("the report service answers after {int}ms", async (ms: number) => {
  await sleep(ms);
});

// A step timeout longer than the scenario timeout, so the scenario timeout fires first. A timeout is milliseconds or a
// duration string; the builder's `{ duration: 5, unit: "s" }` is written "5s".
When("the archive service answers after {int}ms", { timeout: "5s" }, async (ms: number) => {
  await sleep(ms);
});

Then("the scenario carries on", ({ scenario }) => {
  record(scenario.name, "step: the scenario carries on");
});

// ---------------------------------------------------------------------------
// Hooks with their own timeout
// ---------------------------------------------------------------------------

// A hook takes the same `timeout` as a step. When it overruns, it fails like a hook that threw, with an error that names it
// and where it was written: `Before hook "warm cache" (src/timeouts.steps.ts:NN) timed out after 100ms`.
Before({ name: "warm cache", tags: "@timeouts and @slow-setup", timeout: "100ms" }, async () => {
  await sleep(400);
});

// A Before hook that timed out fails the scenario like one that threw: an After hook sees status "failed" and the timeout
// error as `scenario.error`.
After({ name: "setup outcome", tags: "@timeouts and @slow-setup" }, ({ scenario }) => {
  record(scenario.name, `outcome: ${scenario.status} (${messageOf(scenario.error)})`);
});

After({ name: "flush metrics", tags: "@timeouts and @slow-teardown", order: 2, timeout: "100ms" }, async ({ scenario }) => {
  record(scenario.name, "flush metrics");
  await sleep(400);
});

// Runs after "flush metrics" (lower order) even though that hook timed out.
After({ name: "close session", tags: "@timeouts and @slow-teardown", order: 1 }, ({ scenario }) => {
  record(scenario.name, "close session");
});
