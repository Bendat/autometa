import { api } from "../node";
import { sightings } from "../../../db";
import { printerFixture } from "../../../printer";

/**
 * `api/tabs`: a module that uses what the root shares. `db` is the root's worker fixture, so every scenario of this
 * feature file sees the same database. `tab` is this module's own fixture, one per scenario, and it closes with the
 * scenario. `printer` is a package-style fixture that brings its own matcher and facet: no `assertions` here, and the steps
 * still have `toFitTheTape()` and `ensure.tape` (`printer.ts`).
 */
export const tabs = api.module("tabs", {
  fixtures() {
    return {
      tab: ({ scenario, cleanup }) => {
        const name = scenario.name;
        cleanup.add("close the tab", () => {
          sightings.closedTabs.push(name);
        });
        return { name };
      },
      printer: printerFixture(),
    };
  },
});
export const { Given, When, Then } = tabs;
