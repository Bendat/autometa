import { CucumberRunner } from "@autometa/core/runner";
import { autometaParameterTypes } from "@autometa/cucumber-expressions";

import { jsonLiteralParameterType, type JsonLiteral } from "./parameter-types";
import { createPlaybookWorld, type PlaybookWorld } from "./world";

/**
 * Handler argument types for the parameter types this runner registers.
 *
 * The preset registers the runtime behaviour; this map is what gives step handlers
 * typed arguments (`{date}` -> `Date`, `{ordinal}` -> `number`, ...).
 */
export interface PlaybookExpressionTypes extends Record<string, unknown> {
  // From autometaParameterTypes
  readonly boolean: boolean;
  readonly bool: boolean;
  readonly date: Date;
  readonly ordinal: number;
  readonly text: string;
  // Our own
  readonly jsonLiteral: JsonLiteral;
}

/**
 * Adoption, as a project migrating from v0 would set it up: register the whole
 * opt-in preset, then add project-specific parameter types next to it.
 */
const runner = CucumberRunner.builder()
  .expressionMap<PlaybookExpressionTypes>()
  .withWorld<PlaybookWorld>(() => createPlaybookWorld() as PlaybookWorld)
  .parameterTypes(autometaParameterTypes)
  .parameterTypes([jsonLiteralParameterType]);

export const stepsEnvironment = runner.steps();

export const { Given, When, Then, ensure } = stepsEnvironment;
