import { baseRunner } from "./base-runner";
import { journal } from "./journal";

export const stepsEnvironment = baseRunner.steps();
export const { Given, When, Then } = stepsEnvironment;

Given("the customer has an order", () => journal("order placed"));
// The standard policy. The returns group defines the same sentence for its own features.
When("the customer asks for a refund", () => journal("standard refund policy"));
// One sentence, two keywords: the same words set a refund up as a given, or check it as an outcome.
Given("the refund is on the account", () => journal("refund set up"));
Then("the refund is on the account", () => journal("refund checked"));
