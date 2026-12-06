// @autometa/suite-tree: the suite tree's nodes and the functions that declare them. Internal: use it through
// `@autometa/core`, which re-exports what a project needs.
export type * from "./types";

export { defineSuite, isSuiteNode, readNode } from "./node";
export { defineMatcher, defineParameterType, isTreeParameterTypeDefinition } from "./define";
export type { MatcherRuntime, ParameterTypeDefinition } from "./define";
export { SuiteTreeError, notYet, invalid } from "./errors";
export type { NotYet, SuiteTreeErrorCode } from "./errors";
export { getRegistry, resetRegistry } from "./registry";
export type {
  HookRegistration,
  NodeMeta,
  Registration,
  StepKeyword,
  StepRegistration,
  SuiteTreeRegistry,
} from "./registry";

// Declared in the types and built in a later slice: each stops at the call with AM2501.
export { defineEnv, defineStepPack, fixture, need, override, packageFixture, response, slot } from "./unbuilt";

import "./executor";
export { createTreeEnvironment } from "./executor";
export type { EnvironmentRequest, EnvironmentResult, TreeExecutor } from "./registry";
