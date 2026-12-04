import { CucumberRunner } from "@autometa/core/runner";

import { record, targetOf } from "./journal";

export interface HookSemanticsWorld {
  /** Name of the running scenario, set by the first Before hook. */
  scenario: string;
  /** Labels of the BeforeScenario hooks that ran for this scenario. */
  readonly setupHooks: string[];
  /** How many times the tag-filtered BeforeStep hook ran. */
  traceCount: number;
}

const runner = CucumberRunner.builder().withWorld<HookSemanticsWorld>(() => ({
  scenario: "",
  setupHooks: [],
  traceCount: 0,
}));

export const stepsEnvironment = runner.steps();

export const {
  Given,
  When,
  Then,
  BeforeFeature,
  AfterFeature,
  BeforeRule,
  AfterRule,
  BeforeScenario,
  AfterScenario,
  BeforeStep,
  AfterStep,
  ensure,
} = stepsEnvironment;

// An untagged hook runs for every scenario in every feature. `.order(1)` makes
// it the first Before hook, so every later hook and step can read
// `world.scenario`.
BeforeScenario("always", (context) => {
  context.world.scenario = targetOf(context);
  context.world.setupHooks.push("always");
  record(targetOf(context), "always");
}).order(1);
