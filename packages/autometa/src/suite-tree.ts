import { defineParameterType as defineBuilderParameterType } from "@autometa/cucumber-expressions";
import {
  defineParameterType as defineTreeParameterType,
  isTreeParameterTypeDefinition,
} from "@autometa/suite-tree";

export { defineEnv, defineFacet, defineMatcher, defineStepPack, defineSuite, e, fixture, inject, injectable, named, need, override, packageFixture, provide, response, slot, SuiteTreeError, token } from "@autometa/suite-tree";
export type { AnyNode, NamedToken, AttachOptions, DurationString, EnvOf, EnvSchema, EnvVar, FacetChain, FacetContext, GroupNode, MatcherVerdict, ModuleNode, NodeDecl, Narrowing, Provided, RootNode, RunData, StepHandlerWorld, StepPack, StepWorld, WorldOf, RunInfo, Unique, Cleanup } from "@autometa/suite-tree";
/** Every type of the suite tree, under one name: `SuiteTree.ParameterType`, `SuiteTree.NodeKind`, ... */
export type * as SuiteTree from "@autometa/suite-tree";

type DefineBuilder = typeof defineBuilderParameterType;
type DefineTree = typeof defineTreeParameterType;

/**
 * Both ways to define a parameter type live under one name. One argument shaped like Cucumber's
 * (`{ name, regexp, transformer }`) defines a parameter type for a suite-tree node; the builder's own call,
 * `defineParameterType(registry, { name, pattern, transform })`, works as it did, `.many` included.
 */
export const defineParameterType: DefineTree & DefineBuilder = Object.assign(
  (...args: unknown[]) =>
    args.length === 1 && isTreeParameterTypeDefinition(args[0])
      ? defineTreeParameterType(args[0] as never)
      : (defineBuilderParameterType as (...all: unknown[]) => unknown)(...args),
  defineBuilderParameterType
) as DefineTree & DefineBuilder;
