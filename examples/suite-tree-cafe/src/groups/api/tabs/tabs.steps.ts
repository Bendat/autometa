import { sightings } from "../../../db";
import { Given, Then, When } from "#groups/api/tabs";

When("{string} uses the database", (tab: string, { app }) => {
  sightings.used.set(tab, app.db.id);
});

Then("{string} used the same database as {string}", (later: string, earlier: string, { ensure }) => {
  ensure(sightings.used.get(later)).toBe(sightings.used.get(earlier));
});

Then("the database is still open", ({ app, ensure }) => {
  ensure(app.db.closed).toBe(false);
});

Given("a tab is open", ({ app, ensure }) => {
  ensure(app.tab.name.length > 0).toBe(true);
});

Then("the tab of {string} was closed", (scenario: string, { ensure }) => {
  ensure(sightings.closedTabs.includes(scenario)).toBe(true);
});
