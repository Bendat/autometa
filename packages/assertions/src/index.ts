export { EnsureError } from "./assertion-error";
export { assertionChecks, type AssertionCheckVerdict, type TableCheckOptions } from "./checks";
export {
  ensure,
  extendEnsure,
  isReservedMatcherName,
  reservedMatcherNames,
  type CustomMatcher,
  type AssertionNotes,
  type CustomMatcherContext,
  type EnsureExtension,
  type Ensure,
  type EnsureChain,
  type EnsureEachOptions,
  type EnsureEitherChain,
  type EnsureNegatedChain,
  type EnsureOptions,
  type EnsureStatics,
  type ExpectedTable,
  type TableArgument,
  type TextTable,
  type EnsureTapContext,
  type SoftChain,
  type SoftNegatedChain,
  type SoftStatics,
  type AsyncMatchers,
  type ResolvesChain,
  type EventuallyChain,
  type EventuallyProducer,
  type ElementKey,
  type ElementOf,
  type SatisfyAnyCheck,
  type SatisfyCheck,
  type SortedOptionsOf,
  type UniqueOptionsOf,
} from "./ensure";
export type { LengthRange } from "./matchers/collections";
export type { DateLike, DateTolerance } from "./matchers/dates";
export type { ContainOptions } from "./matchers/string";
export type { LineExpectation } from "./matchers/text";
export {
  EventuallyError,
  type EventuallyOptions,
} from "./async/eventually";
export {
  UnawaitedAssertionError,
  UNAWAITED_ASSERTION_CODE,
  type UnawaitedAssertion,
} from "./async/tracking";
export {
  pollUntil,
  toMilliseconds,
  type Duration,
  type DurationUnit,
  type PollBudget,
  type PollContext,
  type PollOptions,
  type PollResult,
  type PollStopReason,
  type PollVerdict,
} from "./poll";
export {
  is,
  type AnyInstance,
  type ArrayOfOptions,
  type DeepExpected,
  type DeepPartialExpected,
  type Matcher,
  type StandardSchemaLike,
} from "./is";
export { insideAll } from "./soft/scope";
export { INVALID_MATCHER_CODE, MatcherDefinitionError } from "./matcher-error";
export {
  EnsureAggregateError,
  type SoftFailure,
} from "./soft/failures";
export {
	createDefaultEnsureFactory,
	createEnsureFactory,
	type EnsurePluginFacets,
	type AssertionPlugin,
	type AssertionPluginContext,
	type EnsureFacade,
	type EnsureFactory,
	type EnsureInvoke,
	type EnsureInvokeWithAlways,
	type EnsureInvoker,
} from "./plugins";

export {
	runtimeAssertionsPlugin,
	type RuntimeAssertions,
} from "./plugins/runtime-assertions-plugin";
