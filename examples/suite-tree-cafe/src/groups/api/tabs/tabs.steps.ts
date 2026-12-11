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

// `printer` is a package fixture, so it is at the top of the world, not under `app`. It brought `toFitTheTape` and `ensure.tape`:
// this node's `assertions` declares neither.
When("the tab prints {string}", (line: string, { printer }) => {
  printer.print(line);
});

Then("the last line fits the tape", ({ printer, ensure }) => {
  ensure(printer.last()).toFitTheTape();
});

Then("the last line does not fit the tape", ({ printer, ensure }) => {
  ensure(printer.last()).not.toFitTheTape();
});

Then("the tape shows {string}", (line: string, { printer, ensure }) => {
  ensure.tape.shows(printer, line);
});

Then("the tape does not show {string}", (line: string, { printer, ensure }) => {
  ensure.not.tape.shows(printer, line);
});
