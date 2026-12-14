import { defineSuite } from "@autometa/autometa";

import { journal } from "./journal";

export const root = defineSuite({});
export const { Given, Then, tableOf } = root;

Given("the shop is open", () => journal("shop open"));
// Declares its table, so a feature may give it one.
Given("these refills are due", { table: tableOf() }, ({ table }) => journal(`refills: ${table.hashes().length}`));
// Declares none: a feature that gives it a table fails it (AM2302), at plan time and when the step starts.
Then("the shop shows today's opening hours", () => journal("opening hours shown"));
