import { provide } from "@autometa/autometa";
import { api } from "../node";
import { printerFixture } from "../../../printer";
import { Tab } from "./tab";

/**
 * `api/tabs`: a module that uses what the root shares. `db` is the root's worker fixture, so every scenario of this
 * feature file sees the same database. `tab` is this module's own fixture, one per scenario (`tab.ts`), and it closes with the
 * scenario. `printer` is a package-style fixture that brings its own matcher and facet: no `assertions` here, and the steps
 * still have `toFitTheTape()` and `ensure.tape` (`printer.ts`).
 */
export const tabs = api.module("tabs", {
  fixtures() {
    return {
      tab: provide(Tab),
      printer: printerFixture(),
    };
  },
});
export const { Given, When, Then } = tabs;
