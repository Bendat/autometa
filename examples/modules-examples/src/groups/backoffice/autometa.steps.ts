import { recordLifecycle } from "../../lifecycle";
import { After, Before, Given, Then } from "./node";

/**
 * Steps and hooks of the `backoffice` group. They are visible to its modules, and to no other group. The root's steps
 * and hooks run as well, because the group inherits them.
 */

// An explicit `order` still decides between inherited and group hooks: a lower order runs first for `Before` hooks
// (the default is 5), so this group hook runs before the root's `Before`.
Before({ name: "open the backoffice audit window", order: 1 }, ({ app, scenario }) => {
  recordLifecycle(app.lifecycle, scenario.name, "backoffice:before");
});

After({ name: "close the backoffice audit window" }, ({ app, scenario }) => {
  recordLifecycle(app.lifecycle, scenario.name, "backoffice:after");
});

Given("the backoffice steps are loaded", ({ state }) => {
  state.backofficeLoaded = true;
});

// The backoffice group builds no app of its own, so the scenario gets the root's `audit` fixture.
Given("the platform app is available", ({ app, ensure }) => {
  ensure(app.audit.entries).toStrictEqual([]);
});

Then("the backoffice setup ran before the root setup", ({ ensure }) => {
  ensure.lifecycle.is(["backoffice:before", "root:before"]);
});
