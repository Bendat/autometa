/**
 * Core event types emitted by `@autometa/events`.
 */
import {
  SimplePickle,
  SimplePickleStep,
  SimplePickleFeatureRef,
  SimplePickleScenarioRef,
  SimplePickleRuleRef,
  SimpleScenarioOutline,
  SimpleExampleGroup,
  SimpleScenario,
} from "@autometa/gherkin";
import type { Token } from "@autometa/injection";
import { HookDescriptor } from "./hooks.js";
import { TestStatus } from "./status.js";

/** Any event published by a run. Narrow it by `type`. */
export type TestEvent =
  | LifecycleEvent
  | StepEvent
  | HookEvent
  | AttachmentEvent
  | StatusEvent
  | ErrorEvent;

/** What every event carries. */
export interface LifecycleEventBase {
  /** Unique identifier for the lifecycle instance. */
  id: string;
  /** Timestamp in milliseconds since epoch when the event was published. */
  timestamp: number;
  /** Extra data from the producer. Default: absent. */
  metadata?: Record<string, unknown>;
}

/**
 * Outcome of a single step as reported on `step.completed`.
 * Steps that never ran because an earlier step failed or the scenario went
 * pending are reported as `"skipped"`.
 */
export type StepEventStatus = "passed" | "failed" | "skipped";

/**
 * How one attempt of a scenario or example ended, as reported on `scenario.completed` and
 * `example.completed`.
 *
 * The first four are the ones a scenario always had. The last three say "no verdict" and each
 * says why: `"inconclusive"` (the evidence does not decide: a judge abstained), `"judge-error"`
 * (the grader failed, not the subject) and `"budget-exceeded"` (a cost, token or time budget ran
 * out first). None of them is green: each fails the run.
 *
 * The list is closed for 1.0. A `switch` over it with no `default` stops compiling when a
 * status is added, which is the point of closing it.
 */
export type ScenarioEventStatus =
  | "passed"
  | "failed"
  | "skipped"
  | "pending"
  | "inconclusive"
  | "judge-error"
  | "budget-exceeded";

/**
 * What a quarantine entry did to a scenario. Set on {@link ScenarioOutcome.quarantine}.
 *
 * The executor sets it when a scenario has an entry of `autometa.quarantine.json`; the shape is part of the
 * frozen event surface.
 */
export interface QuarantineUse {
  /**
   * `"held"`: the scenario's outcome would have failed the run, and the entry held it, so the run
   * does not fail for it. `"passed"`: the scenario passed cleanly, so the entry can be removed.
   */
  readonly state: "held" | "passed";
  /** Why the scenario was quarantined, as the entry says. */
  readonly reason: string;
  /** Who the entry says looks after it. */
  readonly owner: string;
  /** The day the entry was written, `YYYY-MM-DD`. */
  readonly since: string;
  /** The entry's expiry date, when it has one. */
  readonly expires?: string;
  /** The entry's issue reference, when it has one. */
  readonly issue?: string;
}

/**
 * What a run concludes about one scenario from all its attempts: a status and the qualifiers that
 * do not fit in one. Carried by the scenario's last `scenario.completed` event, and by no other.
 *
 * With no retries and no repeat that is every `scenario.completed`, and `outcome.status` equals the
 * event's `status`. For a repeated scenario it is the last repetition's last attempt, and `status` is the verdict
 * over every repetition: all of them must pass.
 */
export interface ScenarioOutcome {
  /** The scenario's status over every attempt of it in this run. */
  readonly status: ScenarioEventStatus;
  /** How many attempts it made in all, over every repetition. */
  readonly attempts: number;
  /**
   * The scenario passed, and an earlier attempt of it failed (`test.retries`), in any repetition. It never fails the
   * run.
   */
  readonly flaky?: true;
  /** The quarantine entry that matched it, and what came of it: `held` for a failure the run did not fail for, `passed` for an entry that holds nothing (AM7005). */
  readonly quarantine?: QuarantineUse;
  /**
   * Present when the scenario was repeated (`test.repeat` above 1). `of` is how many repetitions were planned and the
   * other three count how each of the ones that ran ended: they add up to `of` unless a repetition that ended
   * `skipped` or `pending` stopped the rest.
   */
  readonly repeat?: {
    readonly of: number;
    readonly passed: number;
    readonly failed: number;
    readonly other: number;
  };
}

/**
 * Metadata attached to `step.started` and `step.completed` events by the
 * executor. All keys are optional so events emitted by other producers (and
 * custom keys) remain valid; the executor always populates the keys
 * documented here.
 */
export type StepEventMetadata = {
  /** Zero-based index of the step within the scenario. */
  index?: number;
  /** Final status. Only present on `step.completed`. */
  status?: StepEventStatus;
  /**
   * Time spent in the step handler, in milliseconds (before/after step hooks
   * are excluded). Only present on `step.completed`; `0` for skipped steps.
   */
  durationMs?: number;
  /**
   * Arguments resolved from the step expression (after parameter-type
   * transforms) and passed to the handler. Empty for skipped steps and
   * steps without parameters.
   */
  args?: readonly unknown[];
  /** The error thrown by the step. Only present on a failed `step.completed`. */
  error?: unknown;
  /**
   * Id of the step definition that matched the step (`StepDefinition.id`), when the
   * executor resolved one. Present on `step.started` and `step.completed`.
   */
  definitionId?: string;
} & Record<string, unknown>;

/**
 * Outcome of a hook as reported on `hook.completed`.
 */
export type HookEventStatus = "passed" | "failed";

/**
 * Metadata attached to `hook.started` and `hook.completed` events by the
 * executor. All keys are optional; the executor populates the documented ones.
 */
export type HookEventMetadata = {
  /** Id of the hook definition (`HookDefinition.id`). Present on both events. */
  hookId?: string;
  /** `true` for a hook Autometa registered itself, such as the one that runs a suite's cleanups. Default: absent. */
  builtIn?: boolean;
  /** Final status. Only present on `hook.completed`. */
  status?: HookEventStatus;
  /** Time spent in the hook handler, in milliseconds. Only present on `hook.completed`. */
  durationMs?: number;
  /** The error thrown by the hook. Only present on a failed `hook.completed`. */
  error?: unknown;
} & Record<string, unknown>;

/**
 * Metadata attached to `scenario.completed`, `example.completed` and
 * `status.changed` events by the executor.
 */
export type ScenarioEventMetadata = {
  /** Final status of the attempt. */
  status?: ScenarioEventStatus;
  /** Wall-clock duration of the scenario in milliseconds, hooks included. */
  durationMs?: number;
  /** The error that failed the scenario, if any. */
  error?: unknown;
  /**
   * Why the scenario did not run. Only present when `status` is `"skipped"`
   * and the executor skipped the scenario itself:
   *
   * - `"tag-filter"`: the selection (`test.tagFilter`, `--tags`, `test.exclude`) left it out: it was not selected.
   * - `"skip-tag"`: it was selected, and `test.skipTag` (`@skip` unless the config says otherwise) matches its tags.
   * - `"skip-mode"`: it is in skip mode, or inside a feature, rule or outline in
   *   skip mode (`Feature.skip`, `Scenario.skip` and so on).
   * - `"no-steps"`: it has no steps of its own, so it checks nothing. Its hooks do not
   *   run and the Background is not added to it.
   *
   * The list can grow: treat a reason you do not know as a reason.
   *
   * A scenario that ran and ended `"skipped"` (a `Pending(...)` step, for
   * example) has no `reason`.
   */
  reason?: ScenarioSkipReason;
  /** Raw execution result (retained for backwards compatibility). */
  result?: unknown;
  /**
   * Zero-based number of this attempt, within its repetition. Absent unless the executor retries or
   * repeats scenarios (`test.retries`, `test.repeat`): read an absent `attempt` as `0`.
   */
  attempt?: number;
  /**
   * Which repetition this is, when the scenario is repeated (`test.repeat` above 1): `index` is zero-based and
   * `of` is how many there are. Absent otherwise.
   */
  repeat?: { readonly index: number; readonly of: number };
  /**
   * On `scenario.completed` and `example.completed`: this attempt failed and another attempt of the same
   * repetition follows it (`test.retries`). Absent reads as `false`.
   */
  willBeRetried?: boolean;
  /**
   * What the run concludes about the scenario. Present on the scenario's last `scenario.completed`
   * (and `example.completed`) and on no other. A listener that wants one result per scenario reads
   * the event that has it.
   */
  outcome?: ScenarioOutcome;
} & Record<string, unknown>;

/**
 * Why the executor skipped a scenario without running it. See
 * `ScenarioEventMetadata.reason`.
 */
export type ScenarioSkipReason = "tag-filter" | "skip-tag" | "skip-mode" | "no-steps";

/** An event that marks the start or end of a feature, rule, scenario, outline, example or background. */
export type LifecycleEvent =
  | FeatureLifecycleEvent
  | RuleLifecycleEvent
  | ScenarioLifecycleEvent
  | ScenarioOutlineLifecycleEvent
  | ExampleLifecycleEvent
  | BackgroundLifecycleEvent;

/** A feature started or completed. */
export interface FeatureLifecycleEvent extends LifecycleEventBase {
  /** Which of the two it is. */
  type: "feature.started" | "feature.completed";
  /** The feature. */
  feature: SimplePickleFeatureRef;
}

/** A rule started or completed. */
export interface RuleLifecycleEvent extends LifecycleEventBase {
  /** Which of the two it is. */
  type: "rule.started" | "rule.completed";
  /** The feature holding the rule. */
  feature: SimplePickleFeatureRef;
  /** The rule. */
  rule: SimplePickleRuleRef;
}

interface ScenarioLifecycleEventBase extends LifecycleEventBase {
  /**
   * Which attempt of a scenario this is from: one opaque object for every event of an attempt, and a new one for each
   * retry and repetition. It is the object an attachment context calls `attempt`. Compare it by identity and never read
   * into it. Default: absent, on an event made outside an attempt.
   */
  attemptScope?: object;
  /** The feature holding the scenario. */
  feature: SimplePickleFeatureRef;
  /** The scenario. */
  scenario: SimplePickleScenarioRef;
  /** The compiled scenario, with its steps and tags. */
  pickle: SimplePickle;
  /** The rule holding the scenario, when it is in one. */
  rule?: SimplePickleRuleRef;
}

/** An attempt of a scenario is starting. */
export interface ScenarioStartedEvent extends ScenarioLifecycleEventBase {
  /** Always `scenario.started`. */
  type: "scenario.started";
  /**
   * Which attempt, of which repetition, is starting: `attempt` when the scenario is retried or repeated, and `repeat`
   * when it is repeated. Absent for a scenario that is run once and not retried.
   */
  metadata?: Pick<ScenarioEventMetadata, "attempt" | "repeat">;
}

/** An attempt of a scenario ended. */
export interface ScenarioCompletedEvent extends ScenarioLifecycleEventBase {
  /** Always `scenario.completed`. */
  type: "scenario.completed";
  /** The attempt's status, duration, error and, on the last attempt, outcome. */
  metadata?: ScenarioEventMetadata;
}

/** A scenario started or completed. */
export type ScenarioLifecycleEvent =
  | ScenarioStartedEvent
  | ScenarioCompletedEvent;

/** A scenario outline started or completed. */
export interface ScenarioOutlineLifecycleEvent extends LifecycleEventBase {
  /** Which of the two it is. */
  type: "scenarioOutline.started" | "scenarioOutline.completed";
  /** The feature holding the outline. */
  feature: SimplePickleFeatureRef;
  /** The outline. */
  scenarioOutline: SimpleScenarioOutline;
  /** The rule holding the outline, when it is in one. */
  rule?: SimplePickleRuleRef;
}

interface ExampleLifecycleEventBase extends LifecycleEventBase {
  /** The feature holding the outline. */
  feature: SimplePickleFeatureRef;
  /** The outline the example row belongs to. */
  scenarioOutline: SimpleScenarioOutline;
  /** The examples group. */
  example: SimpleExampleGroup;
  /** The scenario compiled from the example row. */
  pickle: SimplePickle;
  /** The rule holding the outline, when it is in one. */
  rule?: SimplePickleRuleRef;
}

/** An attempt of an outline example is starting. */
export interface ExampleStartedEvent extends ExampleLifecycleEventBase {
  /** Always `example.started`. */
  type: "example.started";
}

/** An attempt of an outline example ended. */
export interface ExampleCompletedEvent extends ExampleLifecycleEventBase {
  /** Always `example.completed`. */
  type: "example.completed";
  /** The attempt's status, duration, error and, on the last attempt, outcome. */
  metadata?: ScenarioEventMetadata;
}

/** An outline example started or completed. */
export type ExampleLifecycleEvent = ExampleStartedEvent | ExampleCompletedEvent;

/** A background started or completed. */
export interface BackgroundLifecycleEvent extends LifecycleEventBase {
  /** Which of the two it is. */
  type: "background.started" | "background.completed";
  /** The feature holding the background. */
  feature: SimplePickleFeatureRef;
  /** The background. */
  background: SimpleScenario;
  /** The scenario the background runs for. */
  pickle: SimplePickle;
  /** The rule holding the background, when it is in one. */
  rule?: SimplePickleRuleRef;
}

interface StepEventBase extends LifecycleEventBase {
  /**
   * Which attempt of a scenario this is from: one opaque object for every event of an attempt, and a new one for each
   * retry and repetition. It is the object an attachment context calls `attempt`. Compare it by identity and never read
   * into it. Default: absent, on an event made outside an attempt.
   */
  attemptScope?: object;
  /** The step's index, status, duration, arguments and error. Default: absent. */
  metadata?: StepEventMetadata;
  /** The feature holding the step. */
  feature: SimplePickleFeatureRef;
  /** The scenario running the step. */
  scenario: SimplePickleScenarioRef;
  /** The step. */
  step: SimplePickleStep;
  /** The compiled scenario. */
  pickle: SimplePickle;
  /** The rule holding the scenario, when it is in one. */
  rule?: SimplePickleRuleRef;
}

/** A step is starting. */
export interface StepStartedEvent extends StepEventBase {
  /** Always `step.started`. */
  type: "step.started";
}

/** A step ended; `metadata.status` says how. */
export interface StepCompletedEvent extends StepEventBase {
  /** Always `step.completed`. */
  type: "step.completed";
}

/** A step started or completed. */
export type StepEvent = StepStartedEvent | StepCompletedEvent;

/** A hook started or completed. */
export interface HookEvent extends LifecycleEventBase {
  /**
   * Which attempt of a scenario this is from: one opaque object for every event of an attempt, and a new one for each
   * retry and repetition. It is the object an attachment context calls `attempt`. Compare it by identity and never read
   * into it. Default: absent, on an event made outside an attempt.
   */
  attemptScope?: object;
  /** Which of the two it is. */
  type: "hook.started" | "hook.completed";
  /** The hook's id and, once completed, status, duration and error. */
  metadata?: HookEventMetadata;
  /** The hook. */
  hook: HookDescriptor;
  /** The feature it happened in, when in one. */
  feature?: SimplePickleFeatureRef;
  /** The rule it happened in, when in one. */
  rule?: SimplePickleRuleRef;
  /** The scenario it happened in, when in one. */
  scenario?: SimplePickleScenarioRef;
  /** The scenario outline it happened in, when in one. */
  scenarioOutline?: SimpleScenarioOutline;
  /** The examples group it happened in, when in one. */
  example?: SimpleExampleGroup;
  /** The background it happened in, when in one. */
  background?: SimpleScenario;
  /** The step it happened in, when in one. */
  step?: SimplePickleStep;
  /** The compiled scenario it happened in, when in one. */
  pickle?: SimplePickle;
}

/**
 * How the `body` of an {@link AttachmentEvent} is encoded: `"identity"` for text
 * written as is, `"base64"` for binary data.
 */
export type AttachmentEncoding = "identity" | "base64";

/**
 * Something a step or hook attached to the run: a screenshot, a payload, a log
 * line. It belongs to the step or hook that was running (`step`, `hook`), or to
 * the scenario when neither is set. `mediaType` says what the body is; types
 * starting with `application/vnd.autometa.` are Autometa's own records.
 */
export interface AttachmentEvent extends LifecycleEventBase {
  /** Always `attachment`. */
  type: "attachment";
  /** The attached data: text as is, or base64 for binary. */
  body: string;
  /** How `body` is encoded. */
  encoding: AttachmentEncoding;
  /** The media type of the decoded body. */
  mediaType: string;
  /** A short name for display. */
  name?: string;
  /** A file name to use when the attachment is saved. */
  fileName?: string;
  /** The feature it happened in, when in one. */
  feature?: SimplePickleFeatureRef;
  /** The rule it happened in, when in one. */
  rule?: SimplePickleRuleRef;
  /** The scenario it happened in, when in one. */
  scenario?: SimplePickleScenarioRef;
  /** The compiled scenario it happened in, when in one. */
  pickle?: SimplePickle;
  /** The step that was running, when the attachment was made in one. */
  step?: SimplePickleStep;
  /** The hook that was running, when the attachment was made in one. */
  hook?: HookDescriptor;
}

/** The status of a feature, rule, scenario, outline or example changed. */
export interface StatusEvent extends LifecycleEventBase {
  /** Always `status.changed`. */
  type: "status.changed";
  /** Details of the attempt, when the producer has them. */
  metadata?: ScenarioEventMetadata;
  /** The new status. */
  status: TestStatus;
  /** The status before, when known. */
  previousStatus?: TestStatus;
  /** The feature it happened in, when in one. */
  feature?: SimplePickleFeatureRef;
  /** The rule it happened in, when in one. */
  rule?: SimplePickleRuleRef;
  /** The scenario it happened in, when in one. */
  scenario?: SimplePickleScenarioRef;
  /** The scenario outline it happened in, when in one. */
  scenarioOutline?: SimpleScenarioOutline;
  /** The examples group it happened in, when in one. */
  example?: SimpleExampleGroup;
  /** The compiled scenario it happened in, when in one. */
  pickle?: SimplePickle;
}

/**
 * Something threw: a part of the run, or a listener that was isolated (`metadata.source` is then
 * `"listener"` and `phase` is `"runner"`).
 */
export interface ErrorEvent extends LifecycleEventBase {
  /** Always `error`. */
  type: "error";
  /** What was thrown. */
  error: unknown;
  /** Which part of the run it was thrown from. */
  phase:
    | "feature"
    | "rule"
    | "scenario"
    | "scenarioOutline"
    | "example"
    | "background"
    | "step"
    | "hook"
    | "runner";
  /** The feature it happened in, when in one. */
  feature?: SimplePickleFeatureRef;
  /** The rule it happened in, when in one. */
  rule?: SimplePickleRuleRef;
  /** The scenario it happened in, when in one. */
  scenario?: SimplePickleScenarioRef;
  /** The scenario outline it happened in, when in one. */
  scenarioOutline?: SimpleScenarioOutline;
  /** The examples group it happened in, when in one. */
  example?: SimpleExampleGroup;
  /** The background it happened in, when in one. */
  background?: SimpleScenario;
  /** The compiled scenario it happened in, when in one. */
  pickle?: SimplePickle;
}

/**
 * Current execution scope within the test lifecycle.
 */
export type ExecutionScope =
  | "feature"
  | "rule"
  | "background"
  | "scenario"
  | "scenarioOutline"
  | "example"
  | "step"
  | "hook";

/**
 * Docstring attached to a step.
 */
export interface EnvelopeDocstring {
  /** The raw docstring content. */
  readonly content: string;
  /** Optional media type (e.g. "application/json", "text/markdown"). */
  readonly mediaType?: string;
}

/** What a subscriber receives: the event and where in the run it happened. */
export interface EventEnvelope<T extends TestEvent = TestEvent> {
  /** The order of dispatch on this dispatcher, counting from 1. `clear()` starts it again. */
  sequence: number;
  /** Event payload. */
  event: T;
  /** Resolve a token from the dispatcher's container. */
  resolve: <S>(token: Token<S>) => S;
  /** The tags the emitter passed with the event; empty when it passed none. */
  tags: string[];
  /**
   * The part of the run the event belongs to. Derived from the event's type unless the emitter says otherwise;
   * `status.changed` and `error` events, which no type prefix places, read `"step"`.
   */
  currentScope: ExecutionScope;
  /** The doc string of the step, on step events. Default: absent. */
  docstring?: EnvelopeDocstring;
  /** The data table of the step as rows of cells, on step events. Default: absent. */
  table?: readonly (readonly string[])[];
}

/** A function that receives the events of one type. The dispatcher awaits it before calling the next. */
export type EventSubscriber<T extends TestEvent = TestEvent> = (
  event: EventEnvelope<T>
) => void | Promise<void>;
