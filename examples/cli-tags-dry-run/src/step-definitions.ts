import { CucumberRunner } from "@autometa/core/runner";
import type { HookLifecycleMetadata } from "@autometa/core/executor";

import { journal } from "./support/journal";
import { cafeParameterTypes, type Drink } from "./support/parameter-types";
import { cafeWorldDefaults, type CafeWorld } from "./world";

// Types the values custom parameter types produce, so `{drink}` arrives as a Drink.
interface CafeExpressionTypes extends Record<string, unknown> {
  readonly drink: Drink;
}

const runner = CucumberRunner.builder()
  .expressionMap<CafeExpressionTypes>()
  .withWorld<CafeWorld>(cafeWorldDefaults)
  .parameterTypes(cafeParameterTypes);

export const stepsEnvironment = runner.steps();

export const {
  Given,
  When,
  Then,
  And,
  BeforeFeature,
  AfterFeature,
  BeforeScenario,
  AfterScenario,
  BeforeStep,
  AfterStep,
  ensure,
} = stepsEnvironment;

// Every hook writes to the journal. A dry run must leave the journal empty.
BeforeFeature(() => {
  journal("hook:BeforeFeature");
});

AfterFeature(() => {
  journal("hook:AfterFeature");
});

BeforeScenario(({ scope, metadata }) => {
  const details = (metadata ?? {}) as HookLifecycleMetadata;
  journal(`scenario:${details.scenario?.name ?? scope.name}`);
});

AfterScenario(() => {
  journal("hook:AfterScenario");
});

BeforeStep(() => {
  journal("hook:BeforeStep");
});

AfterStep(() => {
  journal("hook:AfterStep");
});
