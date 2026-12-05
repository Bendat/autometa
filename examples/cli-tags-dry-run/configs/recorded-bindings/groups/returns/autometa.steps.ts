import { baseRunner } from "../../steps/base-runner";
import { journal } from "../../steps/journal";

export const stepsEnvironment = baseRunner.group("returns").steps();
export const { When } = stepsEnvironment;

When("the customer asks for a refund", () => journal("express refund policy"));
