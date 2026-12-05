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

export interface TestListener {
  onEvent?(envelope: EventEnvelope<TestEvent>): void | Promise<void>;
  onFeatureStarted?(envelope: EventEnvelope<FeatureLifecycleEvent>): void | Promise<void>;
  onFeatureCompleted?(envelope: EventEnvelope<FeatureLifecycleEvent>): void | Promise<void>;
  onRuleStarted?(envelope: EventEnvelope<RuleLifecycleEvent>): void | Promise<void>;
  onRuleCompleted?(envelope: EventEnvelope<RuleLifecycleEvent>): void | Promise<void>;
  onScenarioStarted?(envelope: EventEnvelope<ScenarioStartedEvent>): void | Promise<void>;
  onScenarioCompleted?(envelope: EventEnvelope<ScenarioCompletedEvent>): void | Promise<void>;
  onScenarioOutlineStarted?(
    envelope: EventEnvelope<ScenarioOutlineLifecycleEvent>
  ): void | Promise<void>;
  onScenarioOutlineCompleted?(
    envelope: EventEnvelope<ScenarioOutlineLifecycleEvent>
  ): void | Promise<void>;
  onExampleStarted?(envelope: EventEnvelope<ExampleStartedEvent>): void | Promise<void>;
  onExampleCompleted?(envelope: EventEnvelope<ExampleCompletedEvent>): void | Promise<void>;
  onBackgroundStarted?(envelope: EventEnvelope<BackgroundLifecycleEvent>): void | Promise<void>;
  onBackgroundCompleted?(envelope: EventEnvelope<BackgroundLifecycleEvent>): void | Promise<void>;
  onStepStarted?(envelope: EventEnvelope<StepStartedEvent>): void | Promise<void>;
  onStepCompleted?(envelope: EventEnvelope<StepCompletedEvent>): void | Promise<void>;
  onHookStarted?(envelope: EventEnvelope<HookEvent>): void | Promise<void>;
  onHookCompleted?(envelope: EventEnvelope<HookEvent>): void | Promise<void>;
  onAttachment?(envelope: EventEnvelope<AttachmentEvent>): void | Promise<void>;
  onStatusChanged?(envelope: EventEnvelope<StatusEvent>): void | Promise<void>;
  onError?(envelope: EventEnvelope<ErrorEvent>): void | Promise<void>;
}

export interface RegisterTestListenerOptions {
  /** Dispatcher to subscribe to. Defaults to the shared event bus. */
  dispatcher?: EventDispatcher;
  /**
   * Opt back in to failing the run. By default a listener that throws is
   * isolated: one `AUTOMETA_LISTENER_FAILED` warning per listener, an `error`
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
