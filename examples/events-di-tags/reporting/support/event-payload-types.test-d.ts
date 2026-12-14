/**
 * Type-level checks for the event payload types, compiled by this example's
 * `type-check` script (`tsc --noEmit`). A regression in the exported types
 * fails the build, not a test run.
 */
import {
  registerTestListener,
  type EventEnvelope,
  type ScenarioCompletedEvent,
  type ScenarioEventMetadata,
  type ScenarioEventStatus,
  type ScenarioSkipReason,
  type StepCompletedEvent,
  type StepEvent,
  type StepEventMetadata,
  type StepEventStatus,
  type TestListener,
} from "@autometa/autometa/events";

type Assert<T extends true> = T;
type Equal<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

// Status unions are closed: a step is never "pending"; a scenario can be, and can end with no verdict.
export type _stepStatus = Assert<Equal<StepEventStatus, "passed" | "failed" | "skipped">>;
export type _scenarioStatus = Assert<
  Equal<
    ScenarioEventStatus,
    "passed" | "failed" | "skipped" | "pending" | "inconclusive" | "judge-error" | "budget-exceeded"
  >
>;

// Listener handlers receive the typed metadata without casts.
type StepCompletedArg = Parameters<NonNullable<TestListener["onStepCompleted"]>>[0];
type ScenarioCompletedArg = Parameters<NonNullable<TestListener["onScenarioCompleted"]>>[0];
export type _stepHandler = Assert<Equal<StepCompletedArg, EventEnvelope<StepCompletedEvent>>>;
export type _scenarioHandler = Assert<
  Equal<ScenarioCompletedArg, EventEnvelope<ScenarioCompletedEvent>>
>;

// Skipped scenarios say why: the reason is a closed union, and absent for scenarios that ran.
export type _skipReason = Assert<Equal<ScenarioSkipReason, "tag-filter" | "skip-tag" | "skip-mode" | "no-steps">>;

type StepMeta = NonNullable<StepCompletedEvent["metadata"]>;
export type _stepMetaStatus = Assert<Equal<StepMeta["status"], StepEventStatus | undefined>>;
export type _stepMetaDuration = Assert<Equal<StepMeta["durationMs"], number | undefined>>;
export type _stepMetaArgs = Assert<Equal<StepMeta["args"], readonly unknown[] | undefined>>;
export type _stepMetaIndex = Assert<Equal<StepMeta["index"], number | undefined>>;

type ScenarioMeta = NonNullable<ScenarioCompletedEvent["metadata"]>;
export type _scenarioMetaStatus = Assert<
  Equal<ScenarioMeta["status"], ScenarioEventStatus | undefined>
>;
export type _scenarioMetaDuration = Assert<Equal<ScenarioMeta["durationMs"], number | undefined>>;
export type _scenarioMetaReason = Assert<Equal<ScenarioMeta["reason"], ScenarioSkipReason | undefined>>;

// `StepEvent` is a discriminated union: narrowing on `type` works.
export function describeStep(event: StepEvent): string {
  if (event.type === "step.completed") {
    const completed: StepCompletedEvent = event;
    return `${completed.step.text}: ${completed.metadata?.status ?? "unknown"}`;
  }
  return `${event.step.text}: started`;
}

// A typed listener as a user would write it.
export const unsubscribe = (): (() => void) =>
  registerTestListener({
    onStepCompleted({ event }) {
      const status: StepEventStatus | undefined = event.metadata?.status;
      const durationMs: number | undefined = event.metadata?.durationMs;
      const args: readonly unknown[] | undefined = event.metadata?.args;
      const error: unknown = event.metadata?.error;
      void [status, durationMs, args, error];
    },
    onScenarioCompleted({ event }) {
      const status: ScenarioEventStatus | undefined = event.metadata?.status;
      void status;
    },
    onExampleCompleted({ event }) {
      const durationMs: number | undefined = event.metadata?.durationMs;
      void durationMs;
    },
    onStatusChanged({ event }) {
      const status: ScenarioEventStatus | undefined = event.metadata?.status;
      void status;
    },
  });

// Negative cases: these must NOT compile.
export const invalidStepStatus: StepEventMetadata = {
  // @ts-expect-error "pending" is a scenario status, not a step status.
  status: "pending",
};
export const invalidReason: ScenarioEventMetadata = {
  // @ts-expect-error "wip" is not a skip reason.
  reason: "wip",
};
export const invalidDuration: ScenarioEventMetadata = {
  // @ts-expect-error durationMs is a number.
  durationMs: "12ms",
};
export const invalidArgs: StepEventMetadata = {
  // @ts-expect-error args is an array of resolved values.
  args: "2 apples",
};

// Producers may still attach their own keys.
export const customKeys: StepEventMetadata = { index: 0, retries: 2 };
