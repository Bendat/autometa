import type { EventDispatcher, SubscribeOptions } from "./dispatcher.js";
import { getEventDispatcher } from "./bus.js";
import type {
  AttachmentEvent,
  BackgroundLifecycleEvent,
  ErrorEvent,
  EventEnvelope,
  ExampleCompletedEvent,
  ExampleStartedEvent,
  FeatureLifecycleEvent,
  HookEvent,
  RuleLifecycleEvent,
  ScenarioCompletedEvent,
  ScenarioStartedEvent,
  ScenarioOutlineLifecycleEvent,
  StatusEvent,
  StepCompletedEvent,
  StepStartedEvent,
  TestEvent,
} from "./types.js";

/**
 * Callbacks for the events of a run; implement the ones you need. Each is awaited, with the listener as `this`.
 * Register it with {@link registerTestListener}.
 */
export interface TestListener {
  /** Called with every event, before the callback for its type. */
  onEvent?(envelope: EventEnvelope<TestEvent>): void | Promise<void>;
  /** Called on `feature.started`: a feature starts. */
  onFeatureStarted?(envelope: EventEnvelope<FeatureLifecycleEvent>): void | Promise<void>;
  /** Called on `feature.completed`: a feature ends. */
  onFeatureCompleted?(envelope: EventEnvelope<FeatureLifecycleEvent>): void | Promise<void>;
  /** Called on `rule.started`: a rule starts. */
  onRuleStarted?(envelope: EventEnvelope<RuleLifecycleEvent>): void | Promise<void>;
  /** Called on `rule.completed`: a rule ends. */
  onRuleCompleted?(envelope: EventEnvelope<RuleLifecycleEvent>): void | Promise<void>;
  /** Called on `scenario.started`: an attempt of a scenario starts. */
  onScenarioStarted?(envelope: EventEnvelope<ScenarioStartedEvent>): void | Promise<void>;
  /** Called on `scenario.completed`: an attempt of a scenario ends. */
  onScenarioCompleted?(envelope: EventEnvelope<ScenarioCompletedEvent>): void | Promise<void>;
  /** Called on `scenarioOutline.started`: a scenario outline starts. */
  onScenarioOutlineStarted?(
    envelope: EventEnvelope<ScenarioOutlineLifecycleEvent>
  ): void | Promise<void>;
  /** Called on `scenarioOutline.completed`: a scenario outline ends. */
  onScenarioOutlineCompleted?(
    envelope: EventEnvelope<ScenarioOutlineLifecycleEvent>
  ): void | Promise<void>;
  /** Called on `example.started`: an attempt of an outline example starts. */
  onExampleStarted?(envelope: EventEnvelope<ExampleStartedEvent>): void | Promise<void>;
  /** Called on `example.completed`: an attempt of an outline example ends. */
  onExampleCompleted?(envelope: EventEnvelope<ExampleCompletedEvent>): void | Promise<void>;
  /** Called on `background.started`: a background starts. */
  onBackgroundStarted?(envelope: EventEnvelope<BackgroundLifecycleEvent>): void | Promise<void>;
  /** Called on `background.completed`: a background ends. */
  onBackgroundCompleted?(envelope: EventEnvelope<BackgroundLifecycleEvent>): void | Promise<void>;
  /** Called on `step.started`: a step starts. */
  onStepStarted?(envelope: EventEnvelope<StepStartedEvent>): void | Promise<void>;
  /** Called on `step.completed`: a step ends. */
  onStepCompleted?(envelope: EventEnvelope<StepCompletedEvent>): void | Promise<void>;
  /** Called on `hook.started`: a hook starts. */
  onHookStarted?(envelope: EventEnvelope<HookEvent>): void | Promise<void>;
  /** Called on `hook.completed`: a hook ends. */
  onHookCompleted?(envelope: EventEnvelope<HookEvent>): void | Promise<void>;
  /** Called on `attachment`: something is attached to the run. */
  onAttachment?(envelope: EventEnvelope<AttachmentEvent>): void | Promise<void>;
  /** Called on `status.changed`: a status changes. */
  onStatusChanged?(envelope: EventEnvelope<StatusEvent>): void | Promise<void>;
  /** Called on `error`: something throws, an isolated listener included. */
  onError?(envelope: EventEnvelope<ErrorEvent>): void | Promise<void>;
}

/** What {@link registerTestListener} takes. */
export interface RegisterTestListenerOptions {
  /** Dispatcher to subscribe to. Defaults to the shared event bus. */
  dispatcher?: EventDispatcher;
  /**
   * Opt back in to failing the run. By default a listener that throws is
   * isolated: one `AM3101` warning per listener, an `error`
   * event, and the other listeners keep running. With `strict: true` the
   * listener's errors propagate into the hook or test that emitted the event,
   * and the listeners registered after it do not run for that event. Use it
   * for a listener that asserts.
   */
  strict?: boolean;
  /**
   * Name used in the warning. Defaults to the listener's constructor name, or
   * "anonymous listener" for a plain object.
   */
  name?: string;
}

function defaultListenerName(listener: TestListener): string {
  const constructorName = (listener as { constructor?: { name?: string } }).constructor
    ?.name;
  return constructorName && constructorName !== "Object"
    ? constructorName
    : "anonymous listener";
}

/**
 * Subscribes a listener's callbacks to a dispatcher, and returns a function that unsubscribes them all.
 *
 * @example
 * ```ts
 * import { registerTestListener } from "@autometa/events";
 *
 * const failed: string[] = [];
 * const unregister = registerTestListener({
 *   onScenarioCompleted({ event }) {
 *     if (event.metadata?.status === "failed") failed.push(event.scenario.name);
 *   },
 * });
 * unregister();
 * ```
 */
export function registerTestListener(
  listener: TestListener,
  options: RegisterTestListenerOptions = {}
): () => void {
  const dispatcher = options.dispatcher ?? getEventDispatcher();
  const subscribeOptions: SubscribeOptions = {
    name: options.name ?? defaultListenerName(listener),
    strict: options.strict ?? false,
    owner: listener,
  };
  const unsubscribers: Array<() => void> = [];

  const subscribe = <T extends TestEvent>(
    type: T["type"],
    handler?: (envelope: EventEnvelope<T>) => void | Promise<void>
  ) => {
    if (!handler && !listener.onEvent) {
      return;
    }

    unsubscribers.push(
      dispatcher.subscribe(
        type,
        async (envelope) => {
          if (listener.onEvent) {
            await listener.onEvent.call(listener, envelope as EventEnvelope<TestEvent>);
          }
          if (handler) {
            await handler.call(listener, envelope);
          }
        },
        subscribeOptions
      )
    );
  };

  subscribe<FeatureLifecycleEvent>("feature.started", listener.onFeatureStarted);
  subscribe<FeatureLifecycleEvent>("feature.completed", listener.onFeatureCompleted);
  subscribe<RuleLifecycleEvent>("rule.started", listener.onRuleStarted);
  subscribe<RuleLifecycleEvent>("rule.completed", listener.onRuleCompleted);
  subscribe<ScenarioStartedEvent>("scenario.started", listener.onScenarioStarted);
  subscribe<ScenarioCompletedEvent>("scenario.completed", listener.onScenarioCompleted);
  subscribe<ScenarioOutlineLifecycleEvent>(
    "scenarioOutline.started",
    listener.onScenarioOutlineStarted
  );
  subscribe<ScenarioOutlineLifecycleEvent>(
    "scenarioOutline.completed",
    listener.onScenarioOutlineCompleted
  );
  subscribe<ExampleStartedEvent>("example.started", listener.onExampleStarted);
  subscribe<ExampleCompletedEvent>("example.completed", listener.onExampleCompleted);
  subscribe<BackgroundLifecycleEvent>("background.started", listener.onBackgroundStarted);
  subscribe<BackgroundLifecycleEvent>("background.completed", listener.onBackgroundCompleted);
  subscribe<StepStartedEvent>("step.started", listener.onStepStarted);
  subscribe<StepCompletedEvent>("step.completed", listener.onStepCompleted);
  subscribe<HookEvent>("hook.started", listener.onHookStarted);
  subscribe<HookEvent>("hook.completed", listener.onHookCompleted);
  subscribe<AttachmentEvent>("attachment", listener.onAttachment);
  subscribe<StatusEvent>("status.changed", listener.onStatusChanged);
  subscribe<ErrorEvent>("error", listener.onError);

  return () => {
    for (const unsubscribe of unsubscribers) {
      unsubscribe();
    }
  };
}
