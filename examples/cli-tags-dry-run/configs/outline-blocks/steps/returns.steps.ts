import { defineSuite } from "@autometa/autometa";

import { journal } from "./journal";

export const root = defineSuite({});
export const { When } = root;

When("the customer returns a coffee machine", () => journal("returned: coffee machine"));
When("the customer returns a grinder", () => journal("returned: grinder"));
