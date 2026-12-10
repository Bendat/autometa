import { Given } from "../../../src/suite";

// Steps as a v0 project wrote them, with a removed type in each expression. This folder is left out of the type-check
// (tsconfig.json): the typed `Given` refuses these expressions at compile time, which is what a v0 project would hit. None of these expressions compiles against
// the root's parameter types, so `autometa verify` warns (AM2106) that each compares as plain text, and the lines the
// expression was meant for are reported as undefined (AM2101).
Given("the value is {primitive}", () => undefined);
Given("the item is {any}", () => undefined);
Given("the item count is {unknown}", () => undefined);
