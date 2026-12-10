import { AuditLog } from "../../audit-log";
import { recordLifecycle } from "../../lifecycle";
import { BrewBuddyApp } from "./app";
import { After, Before, Given, Then, When } from "./node";

/**
 * Steps and hooks of the `brew-buddy` group. They are visible to its modules, and to no other group. The root's steps
 * and hooks run as well, because the group inherits them.
 */

// Group hooks run in addition to the root's, once each. With equal `order`, the root's Before runs first, and the
// group's After runs before the root's.
Before({ name: "record brew-buddy setup" }, ({ app, scenario }) => {
  recordLifecycle(app.lifecycle, scenario.name, "brew-buddy:before");
});

After({ name: "record brew-buddy teardown" }, ({ app, scenario }) => {
  recordLifecycle(app.lifecycle, scenario.name, "brew-buddy:after");
});

Given("the brew-buddy steps are loaded", ({ state }) => {
  state.brewBuddyLoaded = true;
});

Given("the brew-buddy app is available", ({ app, ensure }) => {
  ensure(app.brewBuddyApp).toBeInstanceOf(BrewBuddyApp);
  ensure(app.brewBuddyApp.id).toStrictEqual("brew-buddy-app");
  ensure(app.brewBuddyApp.service.ping()).toStrictEqual("pong");
  // The audit log is the root's `audit` fixture, the same one the scenario's other steps read.
  ensure(app.brewBuddyApp.audit).toBeInstanceOf(AuditLog);
});

// Group-local steps can use the root's `{trail}` parameter type.
When("the brew-buddy app audits {trail}", (entries: string[], { app }) => {
  app.brewBuddyApp.audit.record(...entries);
});

Then("the brew-buddy audit log is {trail}", (entries: string[], { app, ensure }) => {
  ensure(app.brewBuddyApp.audit.entries).toStrictEqual(entries);
});

// `ensure.lifecycle` comes from the root's facet, so it is available in every group and module.
Then("the brew-buddy setup ran after the root setup", ({ ensure }) => {
  ensure.lifecycle.is(["root:before", "brew-buddy:before"]);
});
