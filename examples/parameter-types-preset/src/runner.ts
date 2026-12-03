import { CucumberRunner } from "@autometa/core/runner";
import { autometaParameterTypes } from "@autometa/cucumber-expressions";

import { createPlaybookWorld, type PlaybookWorld } from "./world";

/**
 * Handler argument types for the parameter types this runner registers.
 *
 * The preset registers the runtime behaviour; this map is what gives step handlers
 * typed arguments (`{date}` -> `Date`, `{ordinal}` -> `number`, ...).
 */
export interface PlaybookExpressionTypes extends Record<string, unknown> {
  readonly boolean: boolean;
  readonly bool: boolean;
  readonly date: Date;
  readonly ordinal: number;
  readonly text: string;
}

/**
 * Adoption, as a project migrating from v0 would set it up: register the whole
 * opt-in preset on the runner builder.
 */
const runner = CucumberRunner.builder()
  .expressionMap<PlaybookExpressionTypes>()
  .withWorld<PlaybookWorld>(() => createPlaybookWorld() as PlaybookWorld)
  .parameterTypes(autometaParameterTypes);

export const stepsEnvironment = runner.steps();

export const { Given, When, Then, ensure } = stepsEnvironment;
