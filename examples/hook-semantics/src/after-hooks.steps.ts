import { record } from "./journal";
import { AfterScenario, AfterStep, BeforeScenario, Given, Then } from "./runner";

// Every hook in this file is limited to @after-hooks, so the failing ones
// never leak into other features.

// ---------------------------------------------------------------------------
// AfterScenario hooks (features/after-hooks.feature). After hooks run from the
// highest order to the lowest, and all of them run even if one throws.
// ---------------------------------------------------------------------------

AfterScenario("save screenshot", ({ world }) => {
  record(world.scenario, "save screenshot");
})
  .tags("@after-hooks")
  .order(4);

AfterScenario("upload report", ({ world }) => {
  record(world.scenario, "upload report", "threw");
  throw new Error("upload report failed: storage unavailable");
})
  .tags("@after-hooks and @broken-report")
  .order(3);

AfterScenario("flaky cleanup", ({ world }) => {
  record(world.scenario, "flaky cleanup", "threw");
  throw new Error("flaky cleanup failed: database busy");
})
  .tags("@after-hooks and @flaky-cleanup")
  .order(2);

AfterScenario("release resource", ({ world }) => {
  record(world.scenario, "release resource");
})
  .tags("@after-hooks")
  .order(1);

// ---------------------------------------------------------------------------
// Before hooks stay fail-fast. Before hooks run from the lowest order to the
// highest, so "late setup" would run after "broken setup" if setup went on.
// ---------------------------------------------------------------------------

BeforeScenario("broken setup", ({ world }) => {
  record(world.scenario, "broken setup", "threw");
  throw new Error("broken setup failed: fixture missing");
})
  .tags("@after-hooks and @broken-setup")
  .order(2);

BeforeScenario("late setup", ({ world }) => {
  record(world.scenario, "late setup");
})
  .tags("@after-hooks and @broken-setup")
  .order(3);

// ---------------------------------------------------------------------------
// AfterStep hooks follow the same rule as AfterScenario hooks.
// ---------------------------------------------------------------------------

AfterStep("flaky step cleanup", ({ world }) => {
  record(world.scenario, "flaky step cleanup", "threw");
  throw new Error("flaky step cleanup failed: socket closed");
})
  .tags("@after-hooks and @flaky-step-cleanup")
  .order(2);

AfterStep("step audit", ({ world }) => {
  record(world.scenario, "step audit");
})
  .tags("@after-hooks and @flaky-step-cleanup")
  .order(1);

// An AfterStep hook that fails after a handler that already failed: both errors are reported,
// the handler's first.
AfterStep("cleanup after a failed step", ({ world }) => {
  record(world.scenario, "cleanup after a failed step", "threw");
  throw new Error("cleanup after the step failed: connection reset");
})
  .tags("@after-hooks and @failing-step-and-hook")
  .order(2);

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

Given("a resource is acquired", (world) => {
  record(world.scenario, "step: a resource is acquired");
});

Then("this step fails and its AfterStep hook fails too", (world) => {
  record(world.scenario, "step: this step fails and its AfterStep hook fails too");
  throw new Error("handler failed: order 42 not found");
});

Then("this step is never reached", (world) => {
  record(world.scenario, "step: this step is never reached");
  throw new Error("This step should not run");
});
