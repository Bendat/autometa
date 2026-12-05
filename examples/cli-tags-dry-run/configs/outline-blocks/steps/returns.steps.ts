import { CucumberRunner } from "@autometa/runner";

import { journal } from "./journal";

export const stepsEnvironment = CucumberRunner.builder().withWorld({}).steps();
export const { When } = stepsEnvironment;

When("the customer returns a coffee machine", () => journal("returned: coffee machine"));
When("the customer returns a grinder", () => journal("returned: grinder"));
