import { baseRunner, type BaseWorld } from "./base-runner";

export type { BaseWorld };

/**
 * Root steps environment: the base runner's own `steps()`.
 *
 * Steps and hooks registered here are inherited by every
 * `baseRunner.group(...)` environment (for example "api"), so features that the
 * Vitest plugin runs in a group environment can use them without any
 * re-registration.
 */
export const stepsEnvironment = baseRunner.steps();
export const { Given, When, Then, And, But, ensure, BeforeScenario } = stepsEnvironment;

Given("a root step exists", function (this: BaseWorld) {
  this.state["root:seen"] = true;
});

// Runs once per scenario, in the root environment and in every group.
BeforeScenario("record root setup", ({ world }) => {
  world.lifecycle.push("root:before");
});

Given("the root hook ran once", function (this: BaseWorld) {
  ensure(this.lifecycle.filter((entry) => entry === "root:before")).toStrictEqual([
    "root:before",
  ]);
});

Then("the root setup ran first", function (this: BaseWorld) {
  ensure(this.lifecycle[0]).toStrictEqual("root:before");
});
