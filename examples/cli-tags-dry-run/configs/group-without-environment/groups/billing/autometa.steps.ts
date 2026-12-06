import { baseRunner } from "../../steps/base-runner";
import { journal } from "../../steps/journal";

export const stepsEnvironment = baseRunner.group("billing").steps();
export const { Given, Then } = stepsEnvironment;

Given("an invoice is issued", () => journal("invoice issued"));
Then("the invoice is due in 30 days", () => journal("invoice due"));
