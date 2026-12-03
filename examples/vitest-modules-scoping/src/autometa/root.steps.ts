import { baseRunner, type BaseWorld } from "./base-runner";

export type { BaseWorld };

export const stepsEnvironment = baseRunner.steps();
export const { Given, When, Then, And, But, ensure } = stepsEnvironment;

Given("a root step exists", function (this: BaseWorld) {
  this.state["root:seen"] = true;
});

// Root hooks and steps are inherited by group environments (for example "api")
// and run once per scenario there.
export const { BeforeScenario } = stepsEnvironment;

BeforeScenario("count root hook runs", ({ world }) => {
  const state = (world as BaseWorld).state;
  state["root:hook-runs"] = Number(state["root:hook-runs"] ?? 0) + 1;
});

Given("the root hook ran once", function (this: BaseWorld) {
  ensure(this.state["root:hook-runs"]).toStrictEqual(1);
});

