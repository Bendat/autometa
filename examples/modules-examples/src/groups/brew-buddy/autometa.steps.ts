import { baseRunner, type BaseWorld } from "../../autometa/base-runner";
import { recordLifecycle } from "../../autometa/lifecycle";
import { AuditLog } from "../../autometa/platform";
import { App } from "@autometa/runner";

import { BrewBuddyApp } from "./app";
import { BrewBuddyService } from "./services/brew-buddy-service";
import type { BrewBuddyWorld } from "./world";

export type { BaseWorld } from "../../autometa/base-runner";

type BrewBuddyRunnerWorld = BaseWorld &
  BrewBuddyWorld & { readonly app: BrewBuddyApp };

/**
 * Group environment for `src/groups/brew-buddy`.
 *
 * - Inherits the root steps, hooks, parameter types and assertion plugins of
 *   `baseRunner` (nothing is re-registered here).
 * - `extendApp(App.compositionRoot(...))` composes the group's own app on top of
 *   the base app's container: `BrewBuddyApp` depends on `AuditLog`, which only
 *   the base composition root registers, and it is the app this group's worlds
 *   get (not the base `PlatformApp`).
 */
const runner = baseRunner
  .group("brew-buddy")
  .extendWorld<BrewBuddyWorld>({
    brewBuddy: { seen: [] },
  })
  .extendApp(
    App.compositionRoot<typeof BrewBuddyApp, BaseWorld & BrewBuddyWorld>(BrewBuddyApp, {
      deps: [BrewBuddyService, AuditLog],
      setup: (compose) => {
        compose.registerClass(BrewBuddyService);
      },
    })
  );

export const stepsEnvironment = runner.steps();

export const { Given, When, Then, And, But, ensure, BeforeScenario, AfterScenario } =
  stepsEnvironment;

// Group hooks run in addition to the inherited root hooks, once each.
BeforeScenario("record brew-buddy setup", (context) => {
  recordLifecycle(context, "brew-buddy:before");
});

AfterScenario("record brew-buddy teardown", (context) => {
  recordLifecycle(context, "brew-buddy:after");
});

Given("the brew-buddy steps are loaded", function (this: BrewBuddyRunnerWorld) {
  this.brewBuddy.seen.push("loaded");
});

Given("the brew-buddy app is available", function (this: BrewBuddyRunnerWorld) {
  ensure(this.app).toBeInstanceOf(BrewBuddyApp);
  ensure(this.app.id).toStrictEqual("brew-buddy-app");
  ensure(this.app.service.ping()).toStrictEqual("pong");
  // Resolved from the base composition root's registrations.
  ensure(this.app.audit).toBeInstanceOf(AuditLog);
});

// Group-local steps can use the base runner's `{trail}` parameter type.
When("the brew-buddy app audits {trail}", function (this: BrewBuddyRunnerWorld, entries: string[]) {
  this.app.audit.record(...entries);
});

Then("the brew-buddy audit log is {trail}", function (this: BrewBuddyRunnerWorld, entries: string[]) {
  ensure(this.app.audit.entries).toStrictEqual(entries);
});

// `ensure.lifecycle` comes from the base runner's `.assertionPlugins(...)` and
// survives `.extendWorld(...)` / `.extendApp(...)` on this group builder.
Then("the brew-buddy setup ran after the root setup", function () {
  ensure.lifecycle.is(["root:before", "brew-buddy:before"]);
});
