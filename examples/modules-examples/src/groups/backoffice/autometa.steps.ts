import { baseRunner, type BaseWorld } from "../../autometa/base-runner";
import { recordLifecycle } from "../../autometa/lifecycle";
import { PlatformApp } from "../../autometa/platform";
import type { BackofficeWorld } from "./world";

export type { BaseWorld } from "../../autometa/base-runner";

type BackofficeRunnerWorld = BaseWorld & BackofficeWorld & { readonly app: PlatformApp };

/**
 * Group environment for `src/groups/backoffice`.
 *
 * It only extends the world, so its scenarios get the base runner's app
 * (`PlatformApp`) and inherit the root steps, hooks, parameter types and
 * assertion plugins.
 */
const runner = baseRunner.group("backoffice").extendWorld<BackofficeWorld>({
  backoffice: { seen: [] },
});

export const stepsEnvironment = runner.steps();

export const { Given, When, Then, And, But, ensure, BeforeScenario, AfterScenario } =
  stepsEnvironment;

// An explicit `order` still decides between inherited and group hooks: a lower
// order runs first for `Before*` hooks (the default is 5), so this group hook
// runs before the inherited root `BeforeScenario`.
BeforeScenario(
  "open the backoffice audit window",
  (context) => {
    recordLifecycle(context, "backoffice:before");
  },
  { order: 1 }
);

AfterScenario("close the backoffice audit window", (context) => {
  recordLifecycle(context, "backoffice:after");
});

Given("the backoffice steps are loaded", function (this: BackofficeRunnerWorld) {
  this.backoffice.seen.push("loaded");
});

Given("the platform app is available", function (this: BackofficeRunnerWorld) {
  ensure(this.app).toBeInstanceOf(PlatformApp);
  ensure(this.app.audit.entries).toStrictEqual([]);
});

Then("the backoffice setup ran before the root setup", function () {
  ensure.lifecycle.is(["backoffice:before", "root:before"]);
});
