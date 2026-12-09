import { journal } from "../../steps/journal";
import { root } from "../../steps/root.steps";

// The billing group has a node of its own; the shipping group has none, so its feature runs on the root's steps.
export const billing = root.group("billing");
export const { Given, Then } = billing;

Given("an invoice is issued", () => journal("invoice issued"));
Then("the invoice is due in 30 days", () => journal("invoice due"));
