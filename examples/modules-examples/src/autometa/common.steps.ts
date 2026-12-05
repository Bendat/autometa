import { baseRunner, type BaseWorld } from "./base-runner";
import { recordLifecycle } from "./lifecycle";

/**
 * Common steps and hooks, available in every derived (group) environment.
 *
 * They are registered once on the base runner's own steps environment. Group
 * environments created with `baseRunner.group("<name>")` inherit them natively
 * (no per-group installer), and each definition keeps this file as its source,
 * so with `modules.stepScoping: "scoped"` they stay visible to every feature.
 *
 * Note: this module has to be loaded (it is imported by `root.steps.ts`, which
 * is listed in `roots.steps`) for the registrations to happen.
 */
const { Given, Then, BeforeScenario, AfterScenario, ensure } = baseRunner.steps();

// Runs once per scenario in every group. With the default `order` (5), an
// inherited `BeforeScenario` hook runs before a group hook of the same order, and
// the inherited `AfterScenario` runs after it (teardown unwinds setup).
BeforeScenario("record root setup", (context) => {
  recordLifecycle(context, "root:before");
});

AfterScenario("record root teardown", (context) => {
  recordLifecycle(context, "root:after");
});

Given("the common steps are loaded", function (this: BaseWorld) {
  this.state["common:loaded"] = true;
});

// `{trail}` comes from the base runner's `.parameterTypes(...)`;
// `ensure.lifecycle` from its `.assertionPlugins(...)`.
Then("the lifecycle so far is {trail}", function (this: BaseWorld, expected: string[]) {
  ensure.lifecycle.is(expected);
});
