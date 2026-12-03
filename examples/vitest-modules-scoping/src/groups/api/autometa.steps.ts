import { baseRunner, type BaseWorld } from "../../autometa/base-runner";

export type { BaseWorld } from "../../autometa/base-runner";

/**
 * Group environment for `src/groups/api`. It inherits the root steps and hooks
 * from `baseRunner.steps()`; the steps and hooks below are local to the group.
 */
const runner = baseRunner.group("api");

export const stepsEnvironment = runner.steps();
export const { Given, When, Then, And, But, ensure, BeforeScenario } = stepsEnvironment;

// Same type and order as the inherited root hook, so it runs after it.
BeforeScenario("record api setup", ({ world }) => {
  world.lifecycle.push("api:before");
});

Given("the api group steps are loaded", function (this: BaseWorld) {
  this.state["api:seen"] = true;
});

Then("the api setup ran after the root setup", function (this: BaseWorld) {
  ensure(this.lifecycle).toStrictEqual(["root:before", "api:before"]);
});
