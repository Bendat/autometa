import { api } from "../node";
import { sightings } from "../../../db";

/**
 * `api/tabs`: a module that uses what the root shares. `db` is the root's worker fixture, so every scenario of this
 * feature file sees the same database. `tab` is this module's own fixture, one per scenario, and it closes with the
 * scenario.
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
    };
  },
});
export const { Given, When, Then } = tabs;
