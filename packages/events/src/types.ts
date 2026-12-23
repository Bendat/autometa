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

export type TestEvent =
  | LifecycleEvent
  | StepEvent
  | HookEvent
  | AttachmentEvent
  | StatusEvent
  | ErrorEvent;

export interface LifecycleEventBase {
  /** Unique identifier for the lifecycle instance. */
  id: string;
  /** Timestamp in milliseconds since epoch when the event was published. */
  timestamp: number;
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
  readonly reason: string;
  readonly owner: string;
  /** The day the entry was written, `YYYY-MM-DD`. */
  readonly since: string;
  readonly expires?: string;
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

export type LifecycleEvent =
  | FeatureLifecycleEvent
  | RuleLifecycleEvent
  | ScenarioLifecycleEvent
  | ScenarioOutlineLifecycleEvent
  | ExampleLifecycleEvent
  | BackgroundLifecycleEvent;

export interface FeatureLifecycleEvent extends LifecycleEventBase {
  type: "feature.started" | "feature.completed";
  feature: SimplePickleFeatureRef;
}

export interface RuleLifecycleEvent extends LifecycleEventBase {
  type: "rule.started" | "rule.completed";
  feature: SimplePickleFeatureRef;
  rule: SimplePickleRuleRef;
}

interface ScenarioLifecycleEventBase extends LifecycleEventBase {
  feature: SimplePickleFeatureRef;
  scenario: SimplePickleScenarioRef;
  pickle: SimplePickle;
  rule?: SimplePickleRuleRef;
}

export interface ScenarioStartedEvent extends ScenarioLifecycleEventBase {
  type: "scenario.started";
  /**
   * Which attempt, of which repetition, is starting: `attempt` when the scenario is retried or repeated, and `repeat`
   * when it is repeated. Absent for a scenario that is run once and not retried.
   */
  metadata?: Pick<ScenarioEventMetadata, "attempt" | "repeat">;
}

export interface ScenarioCompletedEvent extends ScenarioLifecycleEventBase {
  type: "scenario.completed";
  metadata?: ScenarioEventMetadata;
}

export type ScenarioLifecycleEvent =
  | ScenarioStartedEvent
  | ScenarioCompletedEvent;

export interface ScenarioOutlineLifecycleEvent extends LifecycleEventBase {
  type: "scenarioOutline.started" | "scenarioOutline.completed";
  feature: SimplePickleFeatureRef;
  scenarioOutline: SimpleScenarioOutline;
  rule?: SimplePickleRuleRef;
}

interface ExampleLifecycleEventBase extends LifecycleEventBase {
  feature: SimplePickleFeatureRef;
  scenarioOutline: SimpleScenarioOutline;
  example: SimpleExampleGroup;
  pickle: SimplePickle;
  rule?: SimplePickleRuleRef;
}

export interface ExampleStartedEvent extends ExampleLifecycleEventBase {
  type: "example.started";
}

export interface ExampleCompletedEvent extends ExampleLifecycleEventBase {
  type: "example.completed";
  metadata?: ScenarioEventMetadata;
}

export type ExampleLifecycleEvent = ExampleStartedEvent | ExampleCompletedEvent;

export interface BackgroundLifecycleEvent extends LifecycleEventBase {
  type: "background.started" | "background.completed";
  feature: SimplePickleFeatureRef;
  background: SimpleScenario;
  pickle: SimplePickle;
  rule?: SimplePickleRuleRef;
}

interface StepEventBase extends LifecycleEventBase {
  metadata?: StepEventMetadata;
  feature: SimplePickleFeatureRef;
  scenario: SimplePickleScenarioRef;
  step: SimplePickleStep;
  pickle: SimplePickle;
  rule?: SimplePickleRuleRef;
}

export interface StepStartedEvent extends StepEventBase {
  type: "step.started";
}

export interface StepCompletedEvent extends StepEventBase {
  type: "step.completed";
}

export type StepEvent = StepStartedEvent | StepCompletedEvent;

export interface HookEvent extends LifecycleEventBase {
  type: "hook.started" | "hook.completed";
  metadata?: HookEventMetadata;
  hook: HookDescriptor;
  feature?: SimplePickleFeatureRef;
  rule?: SimplePickleRuleRef;
  scenario?: SimplePickleScenarioRef;
  scenarioOutline?: SimpleScenarioOutline;
  example?: SimpleExampleGroup;
  background?: SimpleScenario;
  step?: SimplePickleStep;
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
  type: "attachment";
  /** The attached data: text as is, or base64 for binary. */
  body: string;
  encoding: AttachmentEncoding;
  mediaType: string;
  /** A short name for display. */
  name?: string;
  /** A file name to use when the attachment is saved. */
  fileName?: string;
  feature?: SimplePickleFeatureRef;
  rule?: SimplePickleRuleRef;
  scenario?: SimplePickleScenarioRef;
  pickle?: SimplePickle;
  /** The step that was running, when the attachment was made in one. */
  step?: SimplePickleStep;
  /** The hook that was running, when the attachment was made in one. */
  hook?: HookDescriptor;
}

export interface StatusEvent extends LifecycleEventBase {
  type: "status.changed";
  metadata?: ScenarioEventMetadata;
  status: TestStatus;
  previousStatus?: TestStatus;
  feature?: SimplePickleFeatureRef;
  rule?: SimplePickleRuleRef;
  scenario?: SimplePickleScenarioRef;
  scenarioOutline?: SimpleScenarioOutline;
  example?: SimpleExampleGroup;
  pickle?: SimplePickle;
}

export interface ErrorEvent extends LifecycleEventBase {
  type: "error";
  error: unknown;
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
  feature?: SimplePickleFeatureRef;
  rule?: SimplePickleRuleRef;
  scenario?: SimplePickleScenarioRef;
  scenarioOutline?: SimpleScenarioOutline;
  example?: SimpleExampleGroup;
  background?: SimpleScenario;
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

export interface EventEnvelope<T extends TestEvent = TestEvent> {
  /** Sequence number for deterministic ordering. */
  sequence: number;
  /** Event payload. */
  event: T;
  /** Resolve a dependency from the container. */
  resolve: <S>(token: Token<S>) => S;
  /** Optional tags for categorization and filtering. */
  tags: string[];
  /** Current execution scope (feature, scenario, step, etc.). */
  currentScope: ExecutionScope;
  /** Docstring attached to the current step, if any. */
  docstring?: EnvelopeDocstring;
  /** Data table attached to the current step, if any. Raw 2D string array. */
  table?: readonly (readonly string[])[];
}

export type EventSubscriber<T extends TestEvent = TestEvent> = (
  event: EventEnvelope<T>
) => void | Promise<void>;
