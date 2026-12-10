import {
  CucumberExpression,
  RegularExpression,
} from "@cucumber/cucumber-expressions";

import { stepsEnvironment } from "../runner";

/**
 * Lists the step definitions of this example's runner whose expression matches
 * `text`, using the runner's own parameter registry: the same check the test plan
 * builder performs when it pairs a Gherkin step with a definition.
 *
 * An empty result means that line would be reported as an undefined step
 * ("No step definition matched") in a real run.
 */
export function matchingStepExpressions(text: string): string[] {
  const { parameterRegistry } = stepsEnvironment;
  const matches: string[] = [];

  for (const definition of stepsEnvironment.getPlan().stepsById.values()) {
    const { expression } = definition;
    const matcher =
      expression instanceof RegExp
        ? new RegularExpression(expression, parameterRegistry)
        : new CucumberExpression(expression, parameterRegistry);
    if (matcher.match(text) !== null) {
      matches.push(String(expression));
    }
  }

  return matches;
}
