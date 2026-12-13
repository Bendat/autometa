// Claim 13 (D-95 1.4 and 1.5, D-100 6.8): what a world says about where it is and how things went. `feature` is on every
// world of feature scope or narrower (and on no worker or run world); `scenario.example` is optional, present for a row
// of an outline; a step has `text`, `keyword` and `line`; and only `AfterStep` is told how its step ended and only `After`
// how its scenario ended: `status` and `error` are not on the step or the scenario of any other world.
import type { Assert, Equal } from './schema';
import { defineSuite, type EnvironmentRequest, type ExampleInfo, type FeatureInfo, type Outcome, type RuleInfo, type ScenarioResultStatus, type WorldOf } from '@autometa/suite-tree';

const cafe = defineSuite();
const { Given, Before, After, BeforeStep, AfterStep, BeforeFeature, AfterFeature, BeforeRule, AfterRule, BeforeAll, BeforeRun } = cafe;

type W = WorldOf<typeof cafe>;

// ---- the shapes
type _feature = Assert<Equal<FeatureInfo, { readonly name: string; readonly tags: readonly string[]; readonly uri: string }>>;
type _example = Assert<Equal<ExampleInfo, { readonly index: number; readonly values: Readonly<Record<string, string>> }>>;
type _outcome = Assert<Equal<Outcome, 'passed' | 'failed' | 'skipped' | 'pending'>>;

// ---- a step's world: the feature, the scenario with an optional example, a step with a keyword and a line, and no status
Given('a world', ({ feature, scenario, step }) => {
  type _f = Assert<Equal<typeof feature, FeatureInfo>>;
  type _name = Assert<Equal<typeof feature.name, string>>;
  type _tags = Assert<Equal<typeof feature.tags, readonly string[]>>;
  type _uri = Assert<Equal<typeof feature.uri, string>>;
  type _ex = Assert<Equal<typeof scenario.example, ExampleInfo | undefined>>;
  if (scenario.example !== undefined) {
    type _i = Assert<Equal<typeof scenario.example.index, number>>;
    type _v = Assert<Equal<typeof scenario.example.values['size'], string>>;
  }
  type _text = Assert<Equal<typeof step.text, string>>;
  type _kw = Assert<Equal<typeof step.keyword, string>>;
  type _line = Assert<Equal<typeof step.line, number>>;
  // @ts-expect-error  a step does not know how it ended: only AfterStep is told
  void step.status;
  // @ts-expect-error  nor what it threw
  void step.error;
  // @ts-expect-error  nor how the scenario is going
  void scenario.status;
  // @ts-expect-error  the feature is read-only
  feature.name = 'other';
  // @ts-expect-error  and so is the step
  step.line = 2;
});
type _stepWorld = Assert<Equal<W['feature'], FeatureInfo>>;

// ---- the same world in a pack's step: keyword and line are there too
declare const packWorld: import('@autometa/suite-tree').StepWorld<(typeof cafe)['~spec']>;
type _packKw = Assert<Equal<typeof packWorld.step.keyword, string>>;

// ---- Before and BeforeStep: no outcome yet
Before(({ feature, scenario }) => {
  type _f = Assert<Equal<typeof feature, FeatureInfo>>;
  type _ex = Assert<Equal<typeof scenario.example, ExampleInfo | undefined>>;
  // @ts-expect-error  a Before hook runs before anything has happened
  void scenario.status;
  // @ts-expect-error  and has no error to read
  void scenario.error;
});
BeforeStep(({ step, scenario }) => {
  type _kw = Assert<Equal<typeof step.keyword, string>>;
  // @ts-expect-error  a step that has not run has no status
  void step.status;
  // @ts-expect-error  and the scenario has none either
  void scenario.status;
});

// ---- AfterStep: the step's status and error
AfterStep(({ step, scenario }) => {
  type _status = Assert<Equal<typeof step.status, Outcome>>;
  type _error = Assert<Equal<typeof step.error, unknown>>;
  type _text = Assert<Equal<typeof step.text, string>>;
  type _line = Assert<Equal<typeof step.line, number>>;
  if (step.status !== 'passed') {
    void step.error;
  }
  // @ts-expect-error  the scenario is not over: its status is for After
  void scenario.status;
});

// ---- After: the scenario's status and error
After((world) => {
  const { scenario, feature } = world;
  type _status = Assert<Equal<typeof scenario.status, ScenarioResultStatus>>;
  type _statusIsWider = Assert<Equal<Outcome | 'inconclusive' | 'judge-error' | 'budget-exceeded', ScenarioResultStatus>>;
  type _error = Assert<Equal<typeof scenario.error, unknown>>;
  type _name = Assert<Equal<typeof scenario.name, string>>;
  type _tags = Assert<Equal<typeof scenario.tags, readonly string[]>>;
  type _ex = Assert<Equal<typeof scenario.example, ExampleInfo | undefined>>;
  type _f = Assert<Equal<typeof feature, FeatureInfo>>;
  // @ts-expect-error  a scenario hook has no step
  void world.step;
  // @ts-expect-error  read-only
  scenario.status = 'passed';
});

// ---- a feature hook: the feature, and neither a scenario nor an outcome
BeforeFeature(({ feature }) => {
  type _f = Assert<Equal<typeof feature, FeatureInfo>>;
});
AfterFeature((world) => {
  void world.feature.uri;
  // @ts-expect-error  a feature hook has no scenario
  void world.scenario;
});

// ---- a rule hook: the feature and the rule, and neither a scenario nor an outcome
type _rule = Assert<Equal<RuleInfo, { readonly name: string; readonly tags: readonly string[] }>>;
BeforeRule(({ feature, rule }) => {
  type _f = Assert<Equal<typeof feature, FeatureInfo>>;
  type _r = Assert<Equal<typeof rule, RuleInfo>>;
  type _name = Assert<Equal<typeof rule.name, string>>;
  type _tags = Assert<Equal<typeof rule.tags, readonly string[]>>;
});
AfterRule((world) => {
  void world.feature.uri;
  void world.rule.name;
  // @ts-expect-error  a rule hook has no scenario
  void world.scenario;
  // @ts-expect-error  nor state
  void world.state;
  // @ts-expect-error  nor a step
  void world.step;
});
// ---- the rule is on a rule hook's world and nowhere else: scenario and step worlds, and the feature's, have none
BeforeFeature((world) => {
  // @ts-expect-error  a feature hook has no rule
  void world.rule;
});
Before((world) => {
  // @ts-expect-error  a scenario hook has no rule
  void world.rule;
});
Given('a world', (world) => {
  // @ts-expect-error  nor does a step
  void world.rule;
});
BeforeAll((world) => {
  // @ts-expect-error  nor a worker hook
  void world.rule;
});

// ---- a worker or run hook has no feature
BeforeAll((world) => {
  // @ts-expect-error  there is no feature at worker scope
  void world.feature;
});
BeforeRun((world) => {
  // @ts-expect-error  nor at run scope
  void world.feature;
});

// ---- a request for a feature's environment always names the feature: the project says, and nothing is read from the scenario
type _hasFeature = Assert<Equal<EnvironmentRequest['feature'], { readonly name: string; readonly tags: readonly string[]; readonly uri: string }>>;
const withoutFeature = {
  node: 'root',
  chain: [],
  steps: [],
  hooks: [],
};
// @ts-expect-error  Property 'feature' is missing in type '{ node: string; chain: never[]; steps: never[]; hooks: never[]; }'
const _request: EnvironmentRequest = withoutFeature;
void _request;
