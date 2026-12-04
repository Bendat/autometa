import { record, sleep } from "./journal";
import { AfterScenario, BeforeScenario, Then, When } from "./runner";

// ---------------------------------------------------------------------------
// Steps with and without their own timeout (features/timeouts.feature)
// ---------------------------------------------------------------------------

// Fails with: Step "When the inventory service answers after 800ms" timed out after 200ms
When(
  "the inventory service answers after {int}ms",
  async (ms: number) => {
    await sleep(ms);
  },
  { timeout: 200 }
);

// No timeout of its own: only the scenario timeout (test.timeout) applies.
When("the report service answers after {int}ms", async (ms: number) => {
  await sleep(ms);
});

// A step timeout can also be written with a unit. This one is longer than the
// scenario timeout, so the scenario timeout fires first.
When(
  "the archive service answers after {int}ms",
  async (ms: number) => {
    await sleep(ms);
  },
  { timeout: { duration: 5, unit: "s" } }
);

Then("the scenario carries on", (world) => {
  record(world.scenario, "step: the scenario carries on");
});

// ---------------------------------------------------------------------------
// Hooks with their own timeout
// ---------------------------------------------------------------------------

// Fails with: Hook beforeScenario "warm cache" (<file>:<line>) timed out after 100ms
BeforeScenario(
  "warm cache",
  async () => {
    await sleep(400);
  },
  { tags: ["@timeouts and @slow-setup"], timeout: 100 }
);

AfterScenario(
  "flush metrics",
  async ({ world }) => {
    record(world.scenario, "flush metrics");
    await sleep(400);
  },
  { tags: ["@timeouts and @slow-teardown"], timeout: 100, order: 2 }
);

// Runs after "flush metrics" (lower order) even though that hook timed out.
AfterScenario("close session", ({ world }) => {
  record(world.scenario, "close session");
})
  .tags("@timeouts and @slow-teardown")
  .order(1);
