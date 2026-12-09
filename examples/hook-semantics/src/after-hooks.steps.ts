import { record } from "./journal";
import { After, AfterStep, Before, Given, Then } from "./suite";

// Every hook in this file is limited to @after-hooks (or to a tag of its own), so the failing ones never leak into other
// features.

// ---------------------------------------------------------------------------
// After hooks (features/after-hooks.feature). After hooks run from the highest
// order to the lowest, and all of them run even if one throws.
// ---------------------------------------------------------------------------

After({ tags: "@after-hooks", order: 4 }, ({ scenario }) => {
  record(scenario.name, "save screenshot");
});

After({ tags: "@after-hooks and @broken-report", order: 3 }, ({ scenario }) => {
  record(scenario.name, "upload report", "threw");
  throw new Error("upload report failed: storage unavailable");
});

After({ tags: "@after-hooks and @flaky-cleanup", order: 2 }, ({ scenario }) => {
  record(scenario.name, "flaky cleanup", "threw");
  throw new Error("flaky cleanup failed: database busy");
});

After({ tags: "@after-hooks", order: 1 }, ({ scenario }) => {
  record(scenario.name, "release resource");
});

// ---------------------------------------------------------------------------
// Before hooks stay fail-fast. Before hooks run from the lowest order to the
// highest, so "late setup" would run after "broken setup" if setup went on.
// ---------------------------------------------------------------------------

Before({ tags: "@after-hooks and @broken-setup", order: 2 }, ({ scenario }) => {
  record(scenario.name, "broken setup", "threw");
  throw new Error("broken setup failed: fixture missing");
});

Before({ tags: "@after-hooks and @broken-setup", order: 3 }, ({ scenario }) => {
  record(scenario.name, "late setup");
});

// ---------------------------------------------------------------------------
// AfterStep hooks follow the same rule as After hooks.
// ---------------------------------------------------------------------------

AfterStep({ tags: "@after-hooks and @flaky-step-cleanup", order: 2 }, ({ scenario }) => {
  record(scenario.name, "flaky step cleanup", "threw");
  throw new Error("flaky step cleanup failed: socket closed");
});

AfterStep({ tags: "@after-hooks and @flaky-step-cleanup", order: 1 }, ({ scenario }) => {
  record(scenario.name, "step audit");
});

// An AfterStep hook that fails after a handler that already failed: both errors are reported,
// the handler's first.
AfterStep({ tags: "@after-hooks and @failing-step-and-hook", order: 2 }, ({ scenario }) => {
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

// ---------------------------------------------------------------------------
// TODO(D-67): the rule teardown of features/scope-teardown.feature is not built. The suite tree has no Rule node, so
// there is no AfterRule to register "rule: flaky teardown" (order 2) or "rule: close connection" (order 1) on. The
// feature teardown in src/scope-teardown.steps.ts is the part that is built.
// ---------------------------------------------------------------------------
