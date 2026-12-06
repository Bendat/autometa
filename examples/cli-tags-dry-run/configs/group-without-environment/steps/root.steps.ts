import { baseRunner } from "./base-runner";
import { journal } from "./journal";

export const stepsEnvironment = baseRunner.steps();
export const { Given, When, Then } = stepsEnvironment;

Given("the shop is open", () => journal("shop open"));
Then("the shop shows today's opening hours", () => journal("opening hours shown"));
