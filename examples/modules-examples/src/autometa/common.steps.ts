import { baseRunner, type BaseWorld } from "./base-runner";

/**
 * Common steps and hooks, available in every derived (group) environment.
 *
 * They are registered once on the base runner's own steps environment. Group
 * environments created with `baseRunner.group("<name>")` inherit them natively,
 * and each definition keeps this file as its source, so with
 * `modules.stepScoping: "scoped"` they stay visible to every feature.
 *
 * Note: this module has to be loaded (it is imported by `root.steps.ts`, which
 * is listed in `roots.steps`) for the registrations to happen.
 */
const { Given, BeforeScenario, ensure } = baseRunner.steps();

BeforeScenario("count scenarios", ({ world }) => {
  const state = (world as BaseWorld).state;
  state["common:hook-runs"] = Number(state["common:hook-runs"] ?? 0) + 1;
});

Given("the common steps are loaded", function (this: BaseWorld) {
  this.state["common:loaded"] = true;
});

Given("the common hook ran once", function (this: BaseWorld) {
  ensure(this.state["common:hook-runs"]).toStrictEqual(1);
});
