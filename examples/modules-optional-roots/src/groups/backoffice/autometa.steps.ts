import { CucumberRunner } from "@autometa/core/runner";

export interface BackofficeWorld {
  readonly state: Record<string, unknown>;
  readonly backoffice: {
    loaded: boolean;
  };
}

const runner = CucumberRunner.builder<BackofficeWorld>()
  .withWorld({
    state: {},
    backoffice: { loaded: false },
  })
  .derivable();

// The group's own environment: a group's features run in it (the node decides), so the steps
// in this folder must be registered on `backoffice`, not on the root environment.
export const stepsEnvironment = runner.group("backoffice").steps();
export const { Given, Then, And, ensure } = stepsEnvironment;

Given("the backoffice steps are loaded", function (this: BackofficeWorld) {
  this.backoffice.loaded = true;
});

Then("the backoffice steps should be available", function (this: BackofficeWorld) {
  ensure(this.backoffice.loaded).toStrictEqual(true);
});
