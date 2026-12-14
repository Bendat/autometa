import { defineSuite } from "@autometa/autometa";

import { journal } from "./journal";

export const root = defineSuite({});
export const { Given, When } = root;

Given("the machine is warm", () => journal("warm"));
When("the barista pours an espresso", () => journal("poured"));
