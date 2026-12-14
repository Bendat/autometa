import { defineSuite } from "@autometa/autometa";

import { journal } from "./journal";

export const root = defineSuite({});
export const { Given, When, Then } = root;

Given("the shop is open", () => journal("shop open"));
Then("the shop shows today's opening hours", () => journal("opening hours shown"));
