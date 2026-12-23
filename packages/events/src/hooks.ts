import {
  SimplePickle,
  SimplePickleFeatureRef,
  SimplePickleRuleRef,
  SimplePickleScenarioRef,
  SimplePickleStep,
  SimpleScenarioOutline,
  SimpleExampleGroup,
  SimpleScenario,
} from "@autometa/gherkin";

/** Canonical hook kinds recognised by the Autometa runner. */
export const HookKind = {
  /** Before a feature. */
  BEFORE_FEATURE: "beforeFeature",
  /** After a feature. */
  AFTER_FEATURE: "afterFeature",
  /** Before a rule. */
  BEFORE_RULE: "beforeRule",
  /** After a rule. */
  AFTER_RULE: "afterRule",
  /** Before a scenario. */
  BEFORE_SCENARIO: "beforeScenario",
  /** After a scenario. */
  AFTER_SCENARIO: "afterScenario",
  /** Before a scenario outline. */
  BEFORE_SCENARIO_OUTLINE: "beforeScenarioOutline",
  /** After a scenario outline. */
  AFTER_SCENARIO_OUTLINE: "afterScenarioOutline",
  /** Before an outline example. */
  BEFORE_EXAMPLE: "beforeExample",
  /** After an outline example. */
  AFTER_EXAMPLE: "afterExample",
  /** Before a background. */
  BEFORE_BACKGROUND: "beforeBackground",
  /** After a background. */
  AFTER_BACKGROUND: "afterBackground",
  /** Before a step. */
  BEFORE_STEP: "beforeStep",
  /** After a step. */
  AFTER_STEP: "afterStep",
  /** A `BeforeRun` hook: of the process, not of a feature. */
  BEFORE_RUN: "beforeRun",
  /** An `AfterRun` hook. */
  AFTER_RUN: "afterRun",
  /** A `BeforeAll` hook. */
  BEFORE_ALL: "beforeAll",
  /** An `AfterAll` hook. */
  AFTER_ALL: "afterAll",
  /** A setup hook. */
  SETUP: "setup",
  /** A teardown hook. */
  TEARDOWN: "teardown",
  /** A hook of a kind a custom producer defines. */
  CUSTOM: "custom",
} as const;

/** When a hook runs: one of the values of the {@link HookKind} object. */
export type HookKind = (typeof HookKind)[keyof typeof HookKind];

/** The hook a hook event or attachment is about. */
export interface HookDescriptor {
  /** Categorises when the hook is executed. */
  kind: HookKind;
  /** Optional human friendly name for diagnostics. */
  name?: string;
  /** Path or identifier that produced the hook for richer reporting. */
  source?: string;
  /** The feature the hook ran for, when there is one. */
  feature?: SimplePickleFeatureRef;
  /** The rule the hook ran for, when there is one. */
  rule?: SimplePickleRuleRef;
  /** The scenario the hook ran for, when there is one. */
  scenario?: SimplePickleScenarioRef;
  /** The scenario outline the hook ran for, when there is one. */
  scenarioOutline?: SimpleScenarioOutline;
  /** The examples group the hook ran for, when there is one. */
  example?: SimpleExampleGroup;
  /** The background the hook ran for, when there is one. */
  background?: SimpleScenario;
  /** The step the hook ran for, when there is one. */
  step?: SimplePickleStep;
  /** The compiled scenario the hook ran for, when there is one. */
  pickle?: SimplePickle;
  /** Arbitrary metadata emitted by the hook author. */
  metadata?: Record<string, unknown>;
}
