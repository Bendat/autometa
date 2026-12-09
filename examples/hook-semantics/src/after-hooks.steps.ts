import { messageOf, record } from "./journal";
import { After, AfterStep, Before, Given, Then } from "./suite";

// Every hook in this file is limited to @after-hooks (or to a tag of its own), so the failing ones never leak into other
// features.

// ---------------------------------------------------------------------------
// After hooks (features/after-hooks.feature). After hooks run from the highest
// order to the lowest, and all of them run even if one throws.
// ---------------------------------------------------------------------------

// An After hook is told how the scenario went: `scenario.status` ("passed" or "failed", the outcome of the Before hooks and
// the steps) and, when it failed, `scenario.error`. It is fixed before the first After hook runs, so an After hook that
// throws later does not change what this one saw. The highest order runs first, so this hook sees the scenario first.
After({ name: "record outcome", tags: "@after-hooks", order: 5 }, ({ scenario }) => {
  const error = scenario.error === undefined ? "" : ` (${messageOf(scenario.error)})`;
  record(scenario.name, `outcome: ${scenario.status}${error}`);
});

After({ name: "save screenshot", tags: "@after-hooks", order: 4 }, ({ scenario }) => {
  record(scenario.name, "save screenshot");
});

After({ name: "upload report", tags: "@after-hooks and @broken-report", order: 3 }, ({ scenario }) => {
  record(scenario.name, "upload report", "threw");
  throw new Error("upload report failed: storage unavailable");
});

After({ name: "flaky cleanup", tags: "@after-hooks and @flaky-cleanup", order: 2 }, ({ scenario }) => {
  record(scenario.name, "flaky cleanup", "threw");
  throw new Error("flaky cleanup failed: database busy");
});

After({ name: "release resource", tags: "@after-hooks", order: 1 }, ({ scenario }) => {
  record(scenario.name, "release resource");
});

// ---------------------------------------------------------------------------
// Before hooks stay fail-fast. Before hooks run from the lowest order to the
// highest, so "late setup" would run after "broken setup" if setup went on.
// ---------------------------------------------------------------------------

Before({ name: "broken setup", tags: "@after-hooks and @broken-setup", order: 2 }, ({ scenario }) => {
  record(scenario.name, "broken setup", "threw");
  throw new Error("broken setup failed: fixture missing");
});

Before({ name: "late setup", tags: "@after-hooks and @broken-setup", order: 3 }, ({ scenario }) => {
  record(scenario.name, "late setup");
});

// ---------------------------------------------------------------------------
// AfterStep hooks follow the same rule as After hooks.
// ---------------------------------------------------------------------------

AfterStep({ name: "flaky step cleanup", tags: "@after-hooks and @flaky-step-cleanup", order: 2 }, ({ scenario }) => {
  record(scenario.name, "flaky step cleanup", "threw");
  throw new Error("flaky step cleanup failed: socket closed");
});

// An AfterStep hook is told how its step went: `step.status`, and `step.error` when it threw.
AfterStep({ name: "step audit", tags: "@after-hooks and @flaky-step-cleanup", order: 1 }, ({ scenario, step }) => {
  record(scenario.name, `step audit: ${step.status}`);
});

// An AfterStep hook runs after a step that failed too, and sees its error. When it fails as well, both errors are
// reported, the handler's first.
AfterStep({ name: "step outcome", tags: "@after-hooks and @failing-step-and-hook", order: 1 }, ({ scenario, step }) => {
  record(scenario.name, `step outcome: ${step.status} (${messageOf(step.error)})`);
});

AfterStep({ name: "cleanup after a failed step", tags: "@after-hooks and @failing-step-and-hook", order: 2 }, ({ scenario }) => {
  record(scenario.name, "cleanup after a failed step", "threw");
  throw new Error("cleanup after the step failed: connection reset");
});

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

Given("a resource is acquired", ({ scenario }) => {
  record(scenario.name, "step: a resource is acquired");
});

Then("this step fails and its AfterStep hook fails too", ({ scenario }) => {
  record(scenario.name, "step: this step fails and its AfterStep hook fails too");
  throw new Error("handler failed: order 42 not found");
});

Then("this step is never reached", ({ scenario }) => {
  record(scenario.name, "step: this step is never reached");
  throw new Error("This step should not run");
});
