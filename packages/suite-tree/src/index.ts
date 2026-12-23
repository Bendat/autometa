// @autometa/suite-tree: the suite tree's nodes and the functions that declare them. Internal: use it through
// `@autometa/autometa`, which re-exports what a project needs.
export type * from "./types";

export { defineSuite, isSuiteNode, readNode } from "./node";
export { response, slot } from "./slots";
export { fixture, override, packageFixture } from "./fixtures";
export { named, provide, token } from "./provide";
export { inject, injectable } from "./decorators";
export type { Buildable, Class, Creatable, Dep, NamedToken, ProvideOptions, Provided, Values } from "./provide";
export { defineFacet, defineMatcher, defineParameterType, isTreeParameterTypeDefinition } from "./define";
export type { FacetRuntime, MatcherRuntime, MatcherVerdict, ParameterTypeDefinition } from "./define";
export { defineEnv, e } from "@autometa/env";
// What a step's `table` and `docString` options take. A node has them too (`node.tableOf`, typed with its parameter types);
// these are the node-agnostic ones, for a step pack that is written before it is attached to a node.
export { docStringOf, tableOf } from "@autometa/gherkin";
export { SuiteTreeError, invalid } from "./errors";
export type { SuiteTreeErrorCode } from "./errors";
export { getRegistry, resetRegistry } from "./registry";
export type {
  EnvContext,
  FixtureRecord,
  FixtureView,
  HookRegistration,
  CurrentState,
  NodeMeta,
  PackMeta,
  PackStep,
  ScenarioState,
  SlotRef,
  StateSlot,
  Registration,
  StepKeyword,
  StepRegistration,
  SuiteTreeRegistry,
} from "./registry";

export { defineStepPack, need, readPack } from "./packs";

import "./executor";
export { beforeRunOutcomes, createTreeEnvironment, isRunStandIn, readRunFixture, relayFailedBeforeRun } from "./executor";
export type {
  BeforeRunOutcome,
  EnvironmentRequest,
  EnvironmentResult,
  FeatureHost,
  RunFixtureAddress,
  RunLink,
  TreeExecutor,
} from "./registry";
