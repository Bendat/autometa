// Root, curated exports for common usage.

// Assertions
export {
  assertionChecks,
  ensure,
  is,
  EnsureError,
  EnsureAggregateError,
  EventuallyError,
  UnawaitedAssertionError,
  createDefaultEnsureFactory,
  createEnsureFactory,
  runtimeAssertionsPlugin,
} from "@autometa/assertions";
export type {
  AssertionCheckVerdict,
  ContainOptions,
  DateLike,
  DateTolerance,
  DeepExpected,
  DeepPartialExpected,
  EnsureChain,
  EnsureOptions,
  EnsureStatics,
  EventuallyChain,
  EventuallyOptions,
  ExpectedTable,
  LengthRange,
  LineExpectation,
  Matcher,
  ResolvesChain,
  SatisfyAnyCheck,
  SatisfyCheck,
  SoftChain,
  SoftFailure,
  TableCheckOptions,
  TextTable,
  EnsurePluginFacets,
  AssertionPlugin,
  AssertionPluginContext,
  EnsureFacade,
  EnsureFactory,
  EnsureInvoke,
  EnsureInvokeWithAlways,
  EnsureInvoker,
  RuntimeAssertions,
} from "@autometa/assertions";

// Config
export { Config, defineConfig, EnvironmentSelector } from "@autometa/config";
export {
  ExecutorConfigSchema,
  EventsSchema,
  PathSchema,
  PartialRootSchema,
  RootSchema,
  RunnerSchema,
  BuilderConfigSchema,
  ModuleFormatSchema,
  TagFilterSchema,
  TestSchema,
  TimeUnitSchema,
  TimeoutSchema,
  PartialExecutorConfigSchema,
  ReporterSchema,
} from "@autometa/config";
export type {
  ConfigDefinition,
  ConfigDefinitionInput,
  ExecutorConfig,
  ExecutorConfigInput,
  PartialExecutorConfig,
  PartialExecutorConfigInput,
  BuilderConfig,
  BuilderHooks,
  PartialRootsConfig,
  ResolveOptions,
  ResolvedConfig,
  RootsConfig,
  TestConfig,
  TimeoutSetting,
  ModuleFormat,
  BuildHook,
  BuildHookContext,
  SourceMapSetting,
  LoggingConfig,
  ReporterConfig,
} from "@autometa/config";

// Cucumber Expressions
export {
  createParameterTypes,
  createDefaultParameterTypes,
  defineDefaultParameterTypes,
  attachTransform,
  applyCucumberExtensions,
  resetCucumberExtensions,
} from "@autometa/cucumber-expressions";
export type {
  ParameterTransformContext,
  ParameterTransformer,
  ParameterTypeDefinition,
  ParameterTypeDefinitions,
  CreateParameterTypesOptions,
  ParameterRuntime,
  ParameterTransformFn,
  CachedStep,
  StepDiff,
  StepDiffList,
  LimitedStepDiffs,
} from "@autometa/cucumber-expressions";

// Suite tree (internal: @autometa/suite-tree). `defineParameterType` takes both shapes: the suite tree's
// `defineParameterType({ name, regexp, transformer })` and the builder's `defineParameterType(registry, definition)`.
export {
  defineEnv,
  defineFacet,
  defineParameterType,
  defineStepPack,
  defineSuite,
  defineMatcher,
  e,
  fixture,
  inject,
  injectable,
  named,
  need,
  override,
  packageFixture,
  provide,
  response,
  slot,
  SuiteTreeError,
  token,
} from "./suite-tree";
export type {
  AnyNode,
  AttachOptions,
  DurationString,
  EnvOf,
  EnvSchema,
  EnvVar,
  FacetChain,
  FacetContext,
  GroupNode,
  MatcherVerdict,
  ModuleNode,
  NamedToken,
  Narrowing,
  NodeDecl,
  Provided,
  RootNode,
  RunData,
  RunInfo,
  Cleanup,
  StepHandlerWorld,
  StepPack,
  StepWorld,
  SuiteTree,
  Unique,
  WorldOf,
} from "./suite-tree";

// Gherkin
export { 
  version as gherkinVersion,
  parseGherkin,
  astToSimple,
  GherkinParseError,
  simpleToAst,
  simpleToGherkin,
  QueryEngine,
  createQueryEngine,
  PickleGenerator,
  generatePickles,
  generatePickleById,
  generateId,
} from "@autometa/gherkin";
export type { DataTable, ParseOptions } from "@autometa/gherkin";

// Executor helpers
export {
  resolveTimeout,
  chooseTimeout,
  type TimeoutResolution,
  type TimeoutSource,
  collectScenarioHooks,
  type HookCollection,
  type ResolvedHook,
  runScenarioExecution,
  type ScenarioRunContext,
  registerFeaturePlan,
  type ExecuteFeatureOptions,
  ScopeLifecycle,
  selectSuiteByMode,
  selectTestByMode,
  resolveModeFromTags,
  createTagFilter,
  ScenarioPendingError,
  isScenarioPendingError,
  Pending,
  ToDo,
  markScenarioPending,
  ScenarioEndSignal,
  isScenarioEndSignal,
  endScenario,
  configureStepTables,
  resetStepTableConfig,
  configureStepDocstrings,
  resetStepDocstringConfig,
  setStepTable,
  clearStepTable,
  getTable,
  consumeTable,
  getRawTable,
  setStepDocstring,
  setStepDocstringInfo,
  clearStepDocstring,
  getDocstring,
  getDocstringMediaType,
  getDocstringInfo,
  consumeDocstring,
  setStepMetadata,
  clearStepMetadata,
  getStepMetadata,
  createStepRuntime,
} from "@autometa/executor";
export type {
  HookLifecycleMetadata,
  HookLifecycleScenarioMetadata,
  HookLifecycleStepMetadata,
  HookLifecycleTargetScopeMetadata,
  ScenarioEnd,
  TagFilter,
  RawTable,
  DocstringInfo,
  DocstringTransformer,
  DocstringTransformConfig,
  StepRuntimeHelpers,
  StepRuntimeMetadata,
} from "@autometa/executor";

// Scopes
export {
  createScopes,
  ScopeComposer,
  createExecutionAdapter,
  DecoratorScopeRegistry,
} from "@autometa/scopes";

// Injection
export * from "@autometa/injection";

// Utilities
// For comprehensive type and error utilities, use subpath imports
// e.g., import { ... } from "@autometa/autometa/types" or "@autometa/autometa/errors"
export * from "@autometa/status-codes";
export * from "@autometa/dto-builder";

// HTTP: everything `@autometa/http` and `@autometa/http/runner` export (D-139). The step packs are opt-in vocabularies
// and stay on `@autometa/autometa/http/steps`.
// The two lines of `./http`, written out: a bundler drops `export *` through a file whose own exports are all `export *`.
export * from "@autometa/http";
export * from "@autometa/http/runner";
// `StatusCode` is in both `@autometa/status-codes` (the union of the codes it names) and `@autometa/http` (any integer
// from 100 to 599). The root keeps the one it always had; the HTTP one is `HttpStatusCode` here and `StatusCode` on
// `@autometa/autometa/http`.
export type { StatusCode } from "@autometa/status-codes";
export type { StatusCode as HttpStatusCode } from "@autometa/http";

// The project's folder (D-142): `projectRoot()` and `fromProject(...segments)` work on every host, in a step file while it
// loads and in a step, and throw AM1111 outside a run. They take the root Autometa records before it imports a step file.
export { projectRoot, fromProject } from "@autometa/project";

// Note: the Runner DSL is available under the subpath export only.
