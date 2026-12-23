/**
 * Event dispatcher for Autometa lifecycle events.
 */
import {
  createContainer,
  createToken,
  Scope,
  type IContainer,
} from "@autometa/injection";
import { defaultIdFactory } from "./ids.js";
import type {
  EnvelopeDocstring,
  ErrorEvent,
  EventEnvelope,
  EventSubscriber,
  ExecutionScope,
  TestEvent,
} from "./types.js";

/**
 * Stable code of the warning emitted (once per listener) when an isolated
 * listener throws.
 */
export const LISTENER_FAILED_WARNING_CODE = "AM3101";

/**
 * Options for {@link EventDispatcher.subscribe}.
 */
export interface SubscribeOptions {
  /**
   * Name used in the warning when the subscriber throws. Defaults to the
   * function's own name.
   */
  name?: string;
  /**
   * When `true`, an error thrown by the subscriber propagates out of
   * `dispatch` (and fails the hook or test that emitted the event), and the
   * subscribers after it do not run. By default a throwing subscriber is
   * isolated: the error is reported once as a warning and as an `error`
   * event, and the other subscribers keep running.
   */
  strict?: boolean;
  /**
   * Groups several subscriptions into one listener, so the warning is emitted
   * once for all of them. `registerTestListener` passes the listener object.
   * Defaults to the subscriber function itself.
   */
  owner?: object;
}

interface Subscription {
  readonly subscriber: EventSubscriber;
  readonly name: string;
  readonly strict: boolean;
  readonly owner: object;
}

/** What {@link EventDispatcher.create} takes. */
export interface EventDispatcherOptions {
  /**
   * Optional container to use for resolving subscribers. If omitted a
   * standalone container is created per dispatcher instance.
   */
  container?: IContainer;
}

/**
 * Additional context attached to an event dispatch.
 */
export interface DispatchContext {
  /** Tags for categorization and filtering. Default: none. */
  tags?: string[] | undefined;
  /** The scope on the envelope. Default: derived from the event's type. */
  currentScope?: ExecutionScope | undefined;
  /** The doc string of the current step. Default: none. */
  docstring?: EnvelopeDocstring | undefined;
  /** The data table of the current step. Default: none. */
  table?: readonly (readonly string[])[] | undefined;
}

/** The token {@link EventDispatcher.create} registers a container's dispatcher under. */
export const EventDispatcherToken = createToken<EventDispatcher>(
  "@autometa/events/dispatcher"
);

/**
 * The key of the mark a strict listener's failure carries (`Symbol.for`, so a second copy of this package, or a bundle of it,
 * reads the same mark). Its value is `true`.
 */
export const STRICT_LISTENER_FAILURE: unique symbol = Symbol.for("@autometa/events/strict-listener-failure") as never;

/**
 * Marks the error a strict listener threw, where the dispatcher rethrows it, and returns what to throw. An object error is
 * marked in place with a non-enumerable property: it is the listener's own error, not a copy, so it shows as it was written.
 * A primitive (`throw "text"`) and a frozen or sealed object cannot carry a mark: they are wrapped in an `Error` whose message
 * is the text (or the error's message) and whose `cause` is what was thrown.
 */
function markStrictListenerFailure(error: unknown): unknown {
  if (typeof error === "object" && error !== null && Object.isExtensible(error)) {
    Object.defineProperty(error, STRICT_LISTENER_FAILURE, { value: true, enumerable: false, configurable: true });
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  const wrapped = new Error(message);
  Object.defineProperty(wrapped, "cause", { value: error, enumerable: false, configurable: true, writable: true });
  Object.defineProperty(wrapped, STRICT_LISTENER_FAILURE, { value: true, enumerable: false, configurable: true });
  return wrapped;
}

/**
 * Whether `error`, or an error in its `cause` chain, is the failure of a strict listener (`registerTestListener(..., { strict:
 * true })`): the harness failing, not the scenario. A step's error may wrap it, so the chain is walked; a chain that loops
 * is left after one lap. A host or a quarantine entry must not treat it as the scenario's own failure.
 *
 * @example
 * ```ts
 * import { isStrictListenerFailure } from "@autometa/events";
 *
 * isStrictListenerFailure(new Error("the till is closed")); // false
 * ```
 */
export function isStrictListenerFailure(error: unknown): boolean {
  const seen = new Set<unknown>();
  for (let current = error; typeof current === "object" && current !== null && !seen.has(current); ) {
    if ((current as Record<symbol, unknown>)[STRICT_LISTENER_FAILURE] === true) {
      return true;
    }
    seen.add(current);
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Delivers events to the subscribers of their type, one at a time in the order they subscribed, and isolates a
 * subscriber that throws unless it is strict.
 */
export class EventDispatcher {
  private readonly subscribers = new Map<
    string,
    Map<EventSubscriber, Subscription>
  >();
  private warnedOwners = new WeakSet<object>();
  private sequence = 0;

  constructor(private readonly container: IContainer = createContainer()) {}

  /**
   * The dispatcher registered in `options.container`, made and registered on the first call. Without a container, a new one.
   *
   * @example
   * ```ts
   * import { EventDispatcher } from "@autometa/events";
   *
   * const dispatcher = EventDispatcher.create();
   * ```
   */
  static create(options: EventDispatcherOptions = {}): EventDispatcher {
    const container = options.container ?? createContainer();
    if (!container.isRegistered(EventDispatcherToken)) {
      container.registerValue(
        EventDispatcherToken,
        new EventDispatcher(container),
        { scope: Scope.SINGLETON }
      );
    }
    return container.resolve(EventDispatcherToken);
  }

  /**
   * Calls `subscriber` with every event of `type`, and returns a function that unsubscribes it.
   *
   * A subscriber that throws (or rejects) is isolated by default: the error is reported once per listener as a
   * `process` warning with the code `AM3101`, published as an `error` event, and the other subscribers still receive
   * the event. Pass `{ strict: true }` to let the error propagate out of `dispatch` instead.
   *
   * @example
   * ```ts
   * import { getEventDispatcher, type ScenarioCompletedEvent } from "@autometa/events";
   *
   * const unsubscribe = getEventDispatcher().subscribe<ScenarioCompletedEvent>("scenario.completed", ({ event }) => {
   *   console.log(event.scenario.name, event.metadata?.status);
   * });
   * unsubscribe();
   * ```
   */
  subscribe<T extends TestEvent>(
    type: T["type"],
    subscriber: EventSubscriber<T>,
    options: SubscribeOptions = {}
  ): () => void {
    const map = this.subscribers.get(type) ?? new Map();
    const registered = subscriber as EventSubscriber;
    map.set(registered, {
      subscriber: registered,
      name: options.name ?? (registered.name || "anonymous subscriber"),
      strict: options.strict ?? false,
      owner: options.owner ?? registered,
    });
    this.subscribers.set(type, map);

    return () => {
      map.delete(registered);
      if (map.size === 0 && this.subscribers.get(type) === map) {
        this.subscribers.delete(type);
      }
    };
  }

  /**
   * Publishes an event to the subscribers of its type, awaiting each in turn.
   *
   * An error thrown by a subscriber is isolated (see `subscribe`) unless that subscriber is `strict`, in which case
   * it is rethrown immediately and the rest do not run.
   *
   * @example
   * ```ts
   * import { getEventDispatcher } from "@autometa/events";
   *
   * await getEventDispatcher().dispatch({ type: "error", id: "1", timestamp: Date.now(), phase: "runner", error: new Error("closed") });
   * ```
   */
  async dispatch<T extends TestEvent>(
    event: T,
    context: DispatchContext = {}
  ): Promise<void> {
    const envelope: EventEnvelope<T> = {
      sequence: ++this.sequence,
      event,
      resolve: (token) => this.container.resolve(token),
      tags: context.tags ?? [],
      currentScope: context.currentScope ?? deriveScope(event.type),
      ...(context.docstring !== undefined && { docstring: context.docstring }),
      ...(context.table !== undefined && { table: context.table }),
    };

    const listeners = this.subscribers.get(event.type);
    if (!listeners || listeners.size === 0) {
      return;
    }

    for (const subscription of listeners.values()) {
      try {
        await subscription.subscriber(envelope);
      } catch (error) {
        if (subscription.strict) {
          throw markStrictListenerFailure(error);
        }
        await this.isolate(subscription, envelope.event, error);
      }
    }
  }

  /**
   * Removes every subscriber, forgets which have been warned about, and restarts the sequence.
   *
   * @example
   * ```ts
   * import { getEventDispatcher } from "@autometa/events";
   *
   * getEventDispatcher().clear();
   * ```
   */
  clear(): void {
    this.subscribers.clear();
    this.warnedOwners = new WeakSet();
    this.sequence = 0;
  }

  /**
   * Report an error from an isolated subscriber: warn once per listener, then
   * publish an `error` event. A failure while handling an `error` event is
   * only warned about, so a failing `onError` listener cannot loop.
   */
  private async isolate(
    subscription: Subscription,
    event: TestEvent,
    error: unknown
  ): Promise<void> {
    if (!this.warnedOwners.has(subscription.owner)) {
      this.warnedOwners.add(subscription.owner);
      emitListenerWarning(subscription.name, event, error);
    }

    if (event.type === "error") {
      return;
    }

    await this.dispatch(createListenerErrorEvent(subscription.name, event, error));
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function describeLocation(event: TestEvent): string {
  const parts: string[] = [];
  const named = event as {
    pickle?: { name?: string };
    scenario?: { name?: string };
    feature?: { name?: string; uri?: string };
  };
  const scenario = named.pickle?.name ?? named.scenario?.name;
  if (scenario) {
    parts.push(`scenario "${scenario}"`);
  }
  const feature = named.feature;
  if (feature?.name) {
    parts.push(`feature "${feature.name}"${feature.uri ? ` (${feature.uri})` : ""}`);
  }
  return parts.length > 0 ? ` in ${parts.join(" of ")}` : "";
}

function emitListenerWarning(name: string, event: TestEvent, error: unknown): void {
  const message =
    `Listener ${name} threw while handling "${event.type}"${describeLocation(event)}: ` +
    `${describeError(error)}. The error was isolated and the run continues; ` +
    `further errors from this listener are not warned about again. ` +
    `Register it with { strict: true } to fail the run instead.`;
  if (typeof process !== "undefined" && typeof process.emitWarning === "function") {
    process.emitWarning(message, { code: LISTENER_FAILED_WARNING_CODE });
    return;
  }
  console.warn(`${LISTENER_FAILED_WARNING_CODE}: ${message}`);
}

function createListenerErrorEvent(
  name: string,
  source: TestEvent,
  error: unknown
): ErrorEvent {
  const context = source as Partial<
    Pick<
      ErrorEvent,
      | "feature"
      | "rule"
      | "scenario"
      | "scenarioOutline"
      | "example"
      | "background"
      | "pickle"
    >
  >;
  return {
    type: "error",
    id: defaultIdFactory(),
    timestamp: Date.now(),
    error,
    phase: "runner",
    ...(context.feature ? { feature: context.feature } : {}),
    ...(context.rule ? { rule: context.rule } : {}),
    ...(context.scenario ? { scenario: context.scenario } : {}),
    ...(context.scenarioOutline ? { scenarioOutline: context.scenarioOutline } : {}),
    ...(context.example ? { example: context.example } : {}),
    ...(context.background ? { background: context.background } : {}),
    ...(context.pickle ? { pickle: context.pickle } : {}),
    metadata: {
      source: "listener",
      listener: name,
      eventType: source.type,
      code: LISTENER_FAILED_WARNING_CODE,
    },
  };
}

/**
 * Derive the execution scope from an event type string.
 */
function deriveScope(eventType: string): ExecutionScope {
  if (eventType.startsWith("feature.")) {
    return "feature";
  }
  if (eventType.startsWith("rule.")) {
    return "rule";
  }
  if (eventType.startsWith("background.")) {
    return "background";
  }
  if (eventType.startsWith("scenarioOutline.")) {
    return "scenarioOutline";
  }
  if (eventType.startsWith("scenario.")) {
    return "scenario";
  }
  if (eventType.startsWith("example.")) {
    return "example";
  }
  if (eventType.startsWith("step.")) {
    return "step";
  }
  if (eventType.startsWith("hook.")) {
    return "hook";
  }
  // Default fallback for unknown event types (e.g. status.changed, error)
  return "step";
}
