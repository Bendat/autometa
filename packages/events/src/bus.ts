import { sharedState } from "@autometa/errors";

import { EventDispatcher } from "./dispatcher.js";
import { EventEmitter } from "./emitter.js";

/** A dispatcher and the emitter that publishes to it. */
export interface EventBus {
  /** Where subscribers register. */
  readonly dispatcher: EventDispatcher;
  /** Publishes to `dispatcher`. */
  readonly emitter: EventEmitter;
}

// Shared state (D-114): one bus per process, whichever copy of this package asks, and `@autometa/project` hides it
// while it loads a project.
const busState = sharedState<EventBus>("@autometa/events/bus", 1, "@autometa/events");

/**
 * The bus of this process, made on the first call. Copies of this package share it.
 *
 * @example
 * ```ts
 * import { getEventBus } from "@autometa/events";
 *
 * const { dispatcher, emitter } = getEventBus();
 * ```
 */
export function getEventBus(): EventBus {
  return busState.getOrCreate(() => {
    const dispatcher = EventDispatcher.create();
    const emitter = new EventEmitter(dispatcher);
    return { dispatcher, emitter } satisfies EventBus;
  });
}

/**
 * The dispatcher of {@link getEventBus}.
 *
 * @example
 * ```ts
 * import { getEventDispatcher } from "@autometa/events";
 *
 * getEventDispatcher().subscribe("error", ({ event }) => console.log(event.type));
 * ```
 */
export function getEventDispatcher(): EventDispatcher {
  return getEventBus().dispatcher;
}

/**
 * The emitter of {@link getEventBus}.
 *
 * @example
 * ```ts
 * import { getEventEmitter } from "@autometa/events";
 *
 * await getEventEmitter().errorRaised({ phase: "runner", error: new Error("closed") });
 * ```
 */
export function getEventEmitter(): EventEmitter {
  return getEventBus().emitter;
}

/**
 * Unsubscribes everything on the bus and discards it; the next {@link getEventBus} makes a new one.
 *
 * Not supported: it may change or go in any release.
 *
 * @example
 * ```ts
 * import { resetEventBus } from "@autometa/events";
 *
 * resetEventBus();
 * ```
 */
export function resetEventBus(): void {
  busState.read()?.dispatcher.clear();
  busState.clear();
}
