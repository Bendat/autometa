import type {
  SimpleExampleGroup,
  SimplePickle,
  SimplePickleFeatureRef,
  SimplePickleRuleRef,
  SimplePickleScenarioRef,
  SimplePickleStep,
  SimpleScenario,
  SimpleScenarioOutline,
} from "@autometa/gherkin";
import { EventDispatcher, type DispatchContext } from "./dispatcher.js";
import type { HookDescriptor } from "./hooks.js";
import type {
  AttachmentEncoding,
  AttachmentEvent,
  BackgroundLifecycleEvent,
  ErrorEvent,
  ExampleLifecycleEvent,
  FeatureLifecycleEvent,
  HookEvent,
  HookEventMetadata,
  RuleLifecycleEvent,
  ScenarioLifecycleEvent,
  ScenarioOutlineLifecycleEvent,
  StatusEvent,
  ScenarioEventMetadata,
  StepEvent,
  StepEventMetadata,
} from "./types.js";
import type { TestStatus } from "./status.js";
import { defaultIdFactory } from "./ids.js";

/** How an {@link EventEmitter} stamps its events. */
export interface EventEmitterOptions {
  /** Makes an event's id. Default: `crypto.randomUUID` where the runtime has it. */
  createId?: () => string;
  /** The clock, in milliseconds since the epoch. Default: `Date.now`. */
  now?: () => number;
}

interface BaseEmitOptions {
  /** The event's id. Default: one from {@link EventEmitterOptions.createId}. */
  id?: string;
  /** When it happened, in milliseconds since the epoch. Default: the emitter's clock. */
  timestamp?: number;
  /** Extra data carried on the event. Default: absent. */
  metadata?: Record<string, unknown>;
  /** Tags on the envelope. Default: none. */
  tags?: string[];
}

/** What {@link EventEmitter.featureStarted} and `featureCompleted` take. */
export interface FeatureLifecycleOptions extends BaseEmitOptions {
  /** The feature. */
  feature: SimplePickleFeatureRef;
}

/** What {@link EventEmitter.ruleStarted} and `ruleCompleted` take. */
export interface RuleLifecycleOptions extends FeatureLifecycleOptions {
  /** The rule. */
  rule: SimplePickleRuleRef;
}

/** What {@link EventEmitter.scenarioStarted} and `scenarioCompleted` take. */
export interface ScenarioLifecycleOptions extends BaseEmitOptions {
  /** The attempt's own object, the same on every event of it. Default: absent. */
  attemptScope?: object;
  /** The attempt's details. Default: absent. */
  metadata?: ScenarioEventMetadata;
  /** The feature. */
  feature: SimplePickleFeatureRef;
  /** The scenario. */
  scenario: SimplePickleScenarioRef;
  /** The compiled scenario. */
  pickle: SimplePickle;
  /** The rule, when there is one. Default: absent. */
  rule?: SimplePickleRuleRef;
}

/** What {@link EventEmitter.scenarioOutlineStarted} and `scenarioOutlineCompleted` take. */
export interface ScenarioOutlineLifecycleOptions extends BaseEmitOptions {
  /** The feature. */
  feature: SimplePickleFeatureRef;
  /** The outline. */
  scenarioOutline: SimpleScenarioOutline;
  /** The rule, when there is one. Default: absent. */
  rule?: SimplePickleRuleRef;
}

/** What {@link EventEmitter.exampleStarted} and `exampleCompleted` take. */
export interface ExampleLifecycleOptions extends BaseEmitOptions {
  /** The attempt's details. Default: absent. */
  metadata?: ScenarioEventMetadata;
  /** The feature. */
  feature: SimplePickleFeatureRef;
  /** The outline. */
  scenarioOutline: SimpleScenarioOutline;
  /** The examples group. */
  example: SimpleExampleGroup;
  /** The compiled scenario. */
  pickle: SimplePickle;
  /** The rule, when there is one. Default: absent. */
  rule?: SimplePickleRuleRef;
}

/** What {@link EventEmitter.backgroundStarted} and `backgroundCompleted` take. */
export interface BackgroundLifecycleOptions extends BaseEmitOptions {
  /** The feature. */
  feature: SimplePickleFeatureRef;
  /** The background. */
  background: SimpleScenario;
  /** The compiled scenario. */
  pickle: SimplePickle;
  /** The rule, when there is one. Default: absent. */
  rule?: SimplePickleRuleRef;
}

/**
 * What {@link EventEmitter.stepStarted} and `stepCompleted` take. The step's doc string and data table go on the
 * envelope.
 */
export interface StepLifecycleOptions
  extends Omit<ScenarioLifecycleOptions, "metadata"> {
  /** The step's details. Default: absent. */
  metadata?: StepEventMetadata;
  /** The step. */
  step: SimplePickleStep;
}

/** What {@link EventEmitter.hookStarted} and `hookCompleted` take. Where the hook ran is read from `hook`. */
export interface HookEmitOptions extends BaseEmitOptions {
  /** The attempt's own object, the same on every event of it. Default: absent. */
  attemptScope?: object;
  /** The hook's id, status, duration and error. Default: absent. */
  metadata?: HookEventMetadata;
  /** The hook. */
  hook: HookDescriptor;
}

/** What {@link EventEmitter.attachmentAdded} takes. */
export interface AttachmentEmitOptions extends BaseEmitOptions {
  /** Text as is, or base64 for binary. */
  body: string;
  /** How `body` is encoded. */
  encoding: AttachmentEncoding;
  /** The media type of the decoded body. */
  mediaType: string;
  /** A short name for display. Default: absent. */
  name?: string;
  /** A file name to save it under. Default: absent. */
  fileName?: string;
  /** The feature it happened in. Default: absent. */
  feature?: SimplePickleFeatureRef;
  /** The rule it happened in. Default: absent. */
  rule?: SimplePickleRuleRef;
  /** The scenario it happened in. Default: absent. */
  scenario?: SimplePickleScenarioRef;
  /** The compiled scenario it happened in. Default: absent. */
  pickle?: SimplePickle;
  /** The step that was running. Default: absent. */
  step?: SimplePickleStep;
  /** The hook that was running. Default: absent. */
  hook?: HookDescriptor;
}

/** What {@link EventEmitter.statusChanged} takes. */
export interface StatusEmitOptions extends BaseEmitOptions {
  /** The attempt's details. Default: absent. */
  metadata?: ScenarioEventMetadata;
  /** The new status. */
  status: TestStatus;
  /** The status before. Default: absent. */
  previousStatus?: TestStatus;
  /** The feature it happened in. Default: absent. */
  feature?: SimplePickleFeatureRef;
  /** The rule it happened in. Default: absent. */
  rule?: SimplePickleRuleRef;
  /** The scenario it happened in. Default: absent. */
  scenario?: SimplePickleScenarioRef;
  /** The scenario outline it happened in. Default: absent. */
  scenarioOutline?: SimpleScenarioOutline;
  /** The examples group it happened in. Default: absent. */
  example?: SimpleExampleGroup;
  /** The compiled scenario it happened in. Default: absent. */
  pickle?: SimplePickle;
}

/** What {@link EventEmitter.errorRaised} takes. */
export interface ErrorEmitOptions extends BaseEmitOptions {
  /** What was thrown. */
  error: unknown;
  /** Which part of the run threw. */
  phase: ErrorEvent["phase"];
  /** The feature it happened in. Default: absent. */
  feature?: SimplePickleFeatureRef;
  /** The rule it happened in. Default: absent. */
  rule?: SimplePickleRuleRef;
  /** The scenario it happened in. Default: absent. */
  scenario?: SimplePickleScenarioRef;
  /** The scenario outline it happened in. Default: absent. */
  scenarioOutline?: SimpleScenarioOutline;
  /** The examples group it happened in. Default: absent. */
  example?: SimpleExampleGroup;
  /** The background it happened in. Default: absent. */
  background?: SimpleScenario;
  /** The compiled scenario it happened in. Default: absent. */
  pickle?: SimplePickle;
}

/**
 * Builds events, stamps them with an id and a time, and dispatches them. Each method resolves once every
 * subscriber has run, and rejects only when a strict one throws.
 */
export class EventEmitter {
  private readonly createId: () => string;
  private readonly now: () => number;

  constructor(
    private readonly dispatcher: EventDispatcher,
    options: EventEmitterOptions = {}
  ) {
    this.createId = options.createId ?? defaultIdFactory;
    this.now = options.now ?? Date.now;
  }

  /**
   * Publishes `feature.started`: a feature is starting.
   *
   * @example
   * ```ts
   * import { getEventEmitter } from "@autometa/events";
   * import type { SimplePickleFeatureRef } from "@autometa/gherkin";
   *
   * declare const feature: SimplePickleFeatureRef;
   * await getEventEmitter().featureStarted({ feature });
   * ```
   */
  async featureStarted(options: FeatureLifecycleOptions): Promise<void> {
    const event: FeatureLifecycleEvent = {
      type: "feature.started",
      feature: options.feature,
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, { tags: options.tags ?? [] });
  }

  /**
   * Publishes `feature.completed`: a feature ended.
   *
   * @example
   * ```ts
   * import { getEventEmitter } from "@autometa/events";
   * import type { SimplePickleFeatureRef } from "@autometa/gherkin";
   *
   * declare const feature: SimplePickleFeatureRef;
   * await getEventEmitter().featureCompleted({ feature });
   * ```
   */
  async featureCompleted(options: FeatureLifecycleOptions): Promise<void> {
    const event: FeatureLifecycleEvent = {
      type: "feature.completed",
      feature: options.feature,
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, { tags: options.tags ?? [] });
  }

  /**
   * Publishes `rule.started`: a rule is starting.
   *
   * @example
   * ```ts
   * import { getEventEmitter } from "@autometa/events";
   * import type { SimplePickleFeatureRef, SimplePickleRuleRef } from "@autometa/gherkin";
   *
   * declare const feature: SimplePickleFeatureRef;
   * declare const rule: SimplePickleRuleRef;
   * await getEventEmitter().ruleStarted({ feature, rule });
   * ```
   */
  async ruleStarted(options: RuleLifecycleOptions): Promise<void> {
    const event: RuleLifecycleEvent = {
      type: "rule.started",
      feature: options.feature,
      rule: options.rule,
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, { tags: options.tags ?? [] });
  }

  /**
   * Publishes `rule.completed`: a rule ended.
   *
   * @example
   * ```ts
   * import { getEventEmitter } from "@autometa/events";
   * import type { SimplePickleFeatureRef, SimplePickleRuleRef } from "@autometa/gherkin";
   *
   * declare const feature: SimplePickleFeatureRef;
   * declare const rule: SimplePickleRuleRef;
   * await getEventEmitter().ruleCompleted({ feature, rule });
   * ```
   */
  async ruleCompleted(options: RuleLifecycleOptions): Promise<void> {
    const event: RuleLifecycleEvent = {
      type: "rule.completed",
      feature: options.feature,
      rule: options.rule,
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, { tags: options.tags ?? [] });
  }

  /**
   * Publishes `scenario.started`: an attempt of a scenario is starting.
   *
   * @example
   * ```ts
   * import { getEventEmitter } from "@autometa/events";
   * import type { SimplePickle, SimplePickleFeatureRef, SimplePickleScenarioRef } from "@autometa/gherkin";
   *
   * declare const feature: SimplePickleFeatureRef;
   * declare const scenario: SimplePickleScenarioRef;
   * declare const pickle: SimplePickle;
   * await getEventEmitter().scenarioStarted({ feature, scenario, pickle });
   * ```
   */
  async scenarioStarted(options: ScenarioLifecycleOptions): Promise<void> {
    const event: ScenarioLifecycleEvent = {
      type: "scenario.started",
      feature: options.feature,
      scenario: options.scenario,
      pickle: options.pickle,
      ...(options.rule ? { rule: options.rule } : {}),
      ...(options.metadata ? { metadata: options.metadata } : {}),
      ...(options.attemptScope ? { attemptScope: options.attemptScope } : {}),
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, { tags: options.tags ?? [] });
  }

  /**
   * Publishes `scenario.completed`: an attempt of a scenario ended.
   *
   * @example
   * ```ts
   * import { getEventEmitter } from "@autometa/events";
   * import type { SimplePickle, SimplePickleFeatureRef, SimplePickleScenarioRef } from "@autometa/gherkin";
   *
   * declare const feature: SimplePickleFeatureRef;
   * declare const scenario: SimplePickleScenarioRef;
   * declare const pickle: SimplePickle;
   * await getEventEmitter().scenarioCompleted({ feature, scenario, pickle, metadata: { status: "passed" } });
   * ```
   */
  async scenarioCompleted(options: ScenarioLifecycleOptions): Promise<void> {
    const event: ScenarioLifecycleEvent = {
      type: "scenario.completed",
      feature: options.feature,
      scenario: options.scenario,
      pickle: options.pickle,
      ...(options.rule ? { rule: options.rule } : {}),
      ...(options.attemptScope ? { attemptScope: options.attemptScope } : {}),
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, { tags: options.tags ?? [] });
  }

  /**
   * Publishes `scenarioOutline.started`: a scenario outline is starting.
   *
   * @example
   * ```ts
   * import { getEventEmitter } from "@autometa/events";
   * import type { SimplePickleFeatureRef, SimpleScenarioOutline } from "@autometa/gherkin";
   *
   * declare const feature: SimplePickleFeatureRef;
   * declare const scenarioOutline: SimpleScenarioOutline;
   * await getEventEmitter().scenarioOutlineStarted({ feature, scenarioOutline });
   * ```
   */
  async scenarioOutlineStarted(
    options: ScenarioOutlineLifecycleOptions
  ): Promise<void> {
    const event: ScenarioOutlineLifecycleEvent = {
      type: "scenarioOutline.started",
      feature: options.feature,
      scenarioOutline: options.scenarioOutline,
      ...(options.rule ? { rule: options.rule } : {}),
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, { tags: options.tags ?? [] });
  }

  /**
   * Publishes `scenarioOutline.completed`: a scenario outline ended.
   *
   * @example
   * ```ts
   * import { getEventEmitter } from "@autometa/events";
   * import type { SimplePickleFeatureRef, SimpleScenarioOutline } from "@autometa/gherkin";
   *
   * declare const feature: SimplePickleFeatureRef;
   * declare const scenarioOutline: SimpleScenarioOutline;
   * await getEventEmitter().scenarioOutlineCompleted({ feature, scenarioOutline });
   * ```
   */
  async scenarioOutlineCompleted(
    options: ScenarioOutlineLifecycleOptions
  ): Promise<void> {
    const event: ScenarioOutlineLifecycleEvent = {
      type: "scenarioOutline.completed",
      feature: options.feature,
      scenarioOutline: options.scenarioOutline,
      ...(options.rule ? { rule: options.rule } : {}),
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, { tags: options.tags ?? [] });
  }

  /**
   * Publishes `example.started`: an attempt of an outline example is starting.
   *
   * @example
   * ```ts
   * import { getEventEmitter } from "@autometa/events";
   * import type { SimpleExampleGroup, SimplePickle, SimplePickleFeatureRef, SimpleScenarioOutline } from "@autometa/gherkin";
   *
   * declare const feature: SimplePickleFeatureRef;
   * declare const scenarioOutline: SimpleScenarioOutline;
   * declare const example: SimpleExampleGroup;
   * declare const pickle: SimplePickle;
   * await getEventEmitter().exampleStarted({ feature, scenarioOutline, example, pickle });
   * ```
   */
  async exampleStarted(options: ExampleLifecycleOptions): Promise<void> {
    const event: ExampleLifecycleEvent = {
      type: "example.started",
      feature: options.feature,
      scenarioOutline: options.scenarioOutline,
      example: options.example,
      pickle: options.pickle,
      ...(options.rule ? { rule: options.rule } : {}),
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, { tags: options.tags ?? [] });
  }

  /**
   * Publishes `example.completed`: an attempt of an outline example ended.
   *
   * @example
   * ```ts
   * import { getEventEmitter } from "@autometa/events";
   * import type { SimpleExampleGroup, SimplePickle, SimplePickleFeatureRef, SimpleScenarioOutline } from "@autometa/gherkin";
   *
   * declare const feature: SimplePickleFeatureRef;
   * declare const scenarioOutline: SimpleScenarioOutline;
   * declare const example: SimpleExampleGroup;
   * declare const pickle: SimplePickle;
   * await getEventEmitter().exampleCompleted({ feature, scenarioOutline, example, pickle });
   * ```
   */
  async exampleCompleted(options: ExampleLifecycleOptions): Promise<void> {
    const event: ExampleLifecycleEvent = {
      type: "example.completed",
      feature: options.feature,
      scenarioOutline: options.scenarioOutline,
      example: options.example,
      pickle: options.pickle,
      ...(options.rule ? { rule: options.rule } : {}),
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, { tags: options.tags ?? [] });
  }

  /**
   * Publishes `background.started`: a background is starting.
   *
   * @example
   * ```ts
   * import { getEventEmitter } from "@autometa/events";
   * import type { SimplePickle, SimplePickleFeatureRef, SimpleScenario } from "@autometa/gherkin";
   *
   * declare const feature: SimplePickleFeatureRef;
   * declare const background: SimpleScenario;
   * declare const pickle: SimplePickle;
   * await getEventEmitter().backgroundStarted({ feature, background, pickle });
   * ```
   */
  async backgroundStarted(options: BackgroundLifecycleOptions): Promise<void> {
    const event: BackgroundLifecycleEvent = {
      type: "background.started",
      feature: options.feature,
      background: options.background,
      pickle: options.pickle,
      ...(options.rule ? { rule: options.rule } : {}),
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, { tags: options.tags ?? [] });
  }

  /**
   * Publishes `background.completed`: a background ended.
   *
   * @example
   * ```ts
   * import { getEventEmitter } from "@autometa/events";
   * import type { SimplePickle, SimplePickleFeatureRef, SimpleScenario } from "@autometa/gherkin";
   *
   * declare const feature: SimplePickleFeatureRef;
   * declare const background: SimpleScenario;
   * declare const pickle: SimplePickle;
   * await getEventEmitter().backgroundCompleted({ feature, background, pickle });
   * ```
   */
  async backgroundCompleted(
    options: BackgroundLifecycleOptions
  ): Promise<void> {
    const event: BackgroundLifecycleEvent = {
      type: "background.completed",
      feature: options.feature,
      background: options.background,
      pickle: options.pickle,
      ...(options.rule ? { rule: options.rule } : {}),
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, { tags: options.tags ?? [] });
  }

  /**
   * Publishes `step.started`: a step is starting. Its doc string and data table go on the envelope.
   *
   * @example
   * ```ts
   * import { getEventEmitter } from "@autometa/events";
   * import type { SimplePickle, SimplePickleFeatureRef, SimplePickleScenarioRef, SimplePickleStep } from "@autometa/gherkin";
   *
   * declare const feature: SimplePickleFeatureRef;
   * declare const scenario: SimplePickleScenarioRef;
   * declare const step: SimplePickleStep;
   * declare const pickle: SimplePickle;
   * await getEventEmitter().stepStarted({ feature, scenario, step, pickle });
   * ```
   */
  async stepStarted(options: StepLifecycleOptions): Promise<void> {
    const event: StepEvent = {
      type: "step.started",
      feature: options.feature,
      scenario: options.scenario,
      step: options.step,
      pickle: options.pickle,
      ...(options.rule ? { rule: options.rule } : {}),
      ...(options.attemptScope ? { attemptScope: options.attemptScope } : {}),
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, this.stepContext(options));
  }

  /**
   * Publishes `step.completed`: a step ended. Its doc string and data table go on the envelope.
   *
   * @example
   * ```ts
   * import { getEventEmitter } from "@autometa/events";
   * import type { SimplePickle, SimplePickleFeatureRef, SimplePickleScenarioRef, SimplePickleStep } from "@autometa/gherkin";
   *
   * declare const feature: SimplePickleFeatureRef;
   * declare const scenario: SimplePickleScenarioRef;
   * declare const step: SimplePickleStep;
   * declare const pickle: SimplePickle;
   * await getEventEmitter().stepCompleted({ feature, scenario, step, pickle, metadata: { status: "passed" } });
   * ```
   */
  async stepCompleted(options: StepLifecycleOptions): Promise<void> {
    const event: StepEvent = {
      type: "step.completed",
      feature: options.feature,
      scenario: options.scenario,
      step: options.step,
      pickle: options.pickle,
      ...(options.rule ? { rule: options.rule } : {}),
      ...(options.attemptScope ? { attemptScope: options.attemptScope } : {}),
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, this.stepContext(options));
  }

  /**
   * Publishes `hook.started`: a hook is starting.
   *
   * @example
   * ```ts
   * import { getEventEmitter, HookKind } from "@autometa/events";
   *
   * await getEventEmitter().hookStarted({ hook: { kind: HookKind.BEFORE_SCENARIO, name: "open the till" } });
   * ```
   */
  async hookStarted(options: HookEmitOptions): Promise<void> {
    const event: HookEvent = {
      type: "hook.started",
      hook: options.hook,
      ...(options.hook.feature ? { feature: options.hook.feature } : {}),
      ...(options.hook.rule ? { rule: options.hook.rule } : {}),
      ...(options.hook.scenario ? { scenario: options.hook.scenario } : {}),
      ...(options.hook.scenarioOutline
        ? { scenarioOutline: options.hook.scenarioOutline }
        : {}),
      ...(options.hook.example ? { example: options.hook.example } : {}),
      ...(options.hook.background ? { background: options.hook.background } : {}),
      ...(options.hook.step ? { step: options.hook.step } : {}),
      ...(options.hook.pickle ? { pickle: options.hook.pickle } : {}),
      ...(options.attemptScope ? { attemptScope: options.attemptScope } : {}),
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, { tags: options.tags ?? [] });
  }

  /**
   * Publishes `hook.completed`: a hook ended.
   *
   * @example
   * ```ts
   * import { getEventEmitter, HookKind } from "@autometa/events";
   *
   * await getEventEmitter().hookCompleted({ hook: { kind: HookKind.BEFORE_SCENARIO, name: "open the till" } });
   * ```
   */
  async hookCompleted(options: HookEmitOptions): Promise<void> {
    const event: HookEvent = {
      type: "hook.completed",
      hook: options.hook,
      ...(options.hook.feature ? { feature: options.hook.feature } : {}),
      ...(options.hook.rule ? { rule: options.hook.rule } : {}),
      ...(options.hook.scenario ? { scenario: options.hook.scenario } : {}),
      ...(options.hook.scenarioOutline
        ? { scenarioOutline: options.hook.scenarioOutline }
        : {}),
      ...(options.hook.example ? { example: options.hook.example } : {}),
      ...(options.hook.background ? { background: options.hook.background } : {}),
      ...(options.hook.step ? { step: options.hook.step } : {}),
      ...(options.hook.pickle ? { pickle: options.hook.pickle } : {}),
      ...(options.attemptScope ? { attemptScope: options.attemptScope } : {}),
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, { tags: options.tags ?? [] });
  }

  /**
   * Publishes `attachment`. The envelope's scope is `hook`, else `step`, else `scenario`, by what is passed.
   *
   * @example
   * ```ts
   * import { getEventEmitter } from "@autometa/events";
   *
   * await getEventEmitter().attachmentAdded({ body: "1 flat white", encoding: "identity", mediaType: "text/plain" });
   * ```
   */
  async attachmentAdded(options: AttachmentEmitOptions): Promise<void> {
    const event: AttachmentEvent = {
      type: "attachment",
      body: options.body,
      encoding: options.encoding,
      mediaType: options.mediaType,
      ...(options.name !== undefined ? { name: options.name } : {}),
      ...(options.fileName !== undefined ? { fileName: options.fileName } : {}),
      ...(options.feature ? { feature: options.feature } : {}),
      ...(options.rule ? { rule: options.rule } : {}),
      ...(options.scenario ? { scenario: options.scenario } : {}),
      ...(options.pickle ? { pickle: options.pickle } : {}),
      ...(options.step ? { step: options.step } : {}),
      ...(options.hook ? { hook: options.hook } : {}),
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, {
      tags: options.tags ?? [],
      currentScope: options.hook ? "hook" : options.step ? "step" : "scenario",
    });
  }

  /**
   * Publishes `status.changed`.
   *
   * @example
   * ```ts
   * import { getEventEmitter } from "@autometa/events";
   *
   * await getEventEmitter().statusChanged({ status: "failed", previousStatus: "running" });
   * ```
   */
  async statusChanged(options: StatusEmitOptions): Promise<void> {
    const event: StatusEvent = {
      type: "status.changed",
      status: options.status,
      ...(options.previousStatus ? { previousStatus: options.previousStatus } : {}),
      ...(options.feature ? { feature: options.feature } : {}),
      ...(options.rule ? { rule: options.rule } : {}),
      ...(options.scenario ? { scenario: options.scenario } : {}),
      ...(options.scenarioOutline
        ? { scenarioOutline: options.scenarioOutline }
        : {}),
      ...(options.example ? { example: options.example } : {}),
      ...(options.pickle ? { pickle: options.pickle } : {}),
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, { tags: options.tags ?? [] });
  }

  /**
   * Publishes `error`.
   *
   * @example
   * ```ts
   * import { getEventEmitter } from "@autometa/events";
   *
   * await getEventEmitter().errorRaised({ phase: "step", error: new Error("the till is closed") });
   * ```
   */
  async errorRaised(options: ErrorEmitOptions): Promise<void> {
    const event: ErrorEvent = {
      type: "error",
      error: options.error,
      phase: options.phase,
      ...(options.feature ? { feature: options.feature } : {}),
      ...(options.rule ? { rule: options.rule } : {}),
      ...(options.scenario ? { scenario: options.scenario } : {}),
      ...(options.scenarioOutline
        ? { scenarioOutline: options.scenarioOutline }
        : {}),
      ...(options.example ? { example: options.example } : {}),
      ...(options.background ? { background: options.background } : {}),
      ...(options.pickle ? { pickle: options.pickle } : {}),
      ...this.base(options),
    };
    await this.dispatcher.dispatch(event, { tags: options.tags ?? [] });
  }

  private base(options: BaseEmitOptions): {
    id: string;
    timestamp: number;
    metadata?: Record<string, unknown>;
  } {
    const base = {
      id: options.id ?? this.createId(),
      timestamp: options.timestamp ?? this.now(),
    } as {
      id: string;
      timestamp: number;
      metadata?: Record<string, unknown>;
    };

    if (options.metadata !== undefined) {
      base.metadata = options.metadata;
    }

    return base;
  }

  /**
   * Build dispatch context for step events, extracting docstring and table
   * from the step if present.
   */
  private stepContext(options: StepLifecycleOptions): DispatchContext {
    const { step, tags } = options;
    const context: DispatchContext = { tags: tags ?? [] };

    if (step.docString) {
      context.docstring = {
        content: step.docString,
        ...(step.docStringMediaType !== undefined && {
          mediaType: step.docStringMediaType,
        }),
      };
    }

    if (step.dataTable) {
      context.table = step.dataTable;
    }

    return context;
  }
}
