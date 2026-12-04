import { baseRunner, type BaseWorld } from "./base-runner";
import "./common.steps";

export type { BaseWorld } from "./base-runner";

/**
 * Root (hoisted) steps environment.
 *
 * This is the base runner's own environment: every `baseRunner.group(...)`
 * environment inherits the steps and hooks registered here (and in
 * `common.steps.ts`) without re-registering them.
 */
export const stepsEnvironment = baseRunner.steps();

export const { Given, When, Then, And, But, ensure } = stepsEnvironment;

// Example root step used by hoisted features.
Given("the root steps are loaded", function (this: BaseWorld) {
  this.state["root:loaded"] = true;
});
