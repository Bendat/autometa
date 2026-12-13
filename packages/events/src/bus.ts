import { sharedState } from "@autometa/errors";

import { EventDispatcher } from "./dispatcher.js";
import { EventEmitter } from "./emitter.js";

export interface EventBus {
  readonly dispatcher: EventDispatcher;
  readonly emitter: EventEmitter;
}

// Shared state (D-114): one bus per process, whichever copy of this package asks, and `@autometa/project` hides it
// while it loads a project.
const busState = sharedState<EventBus>("@autometa/events/bus", 1, "@autometa/events");

export function getEventBus(): EventBus {
  return busState.getOrCreate(() => {
    const dispatcher = EventDispatcher.create();
    const emitter = new EventEmitter(dispatcher);
    return { dispatcher, emitter } satisfies EventBus;
  });
}

export function getEventDispatcher(): EventDispatcher {
  return getEventBus().dispatcher;
}

export function getEventEmitter(): EventEmitter {
  return getEventBus().emitter;
}

export function resetEventBus(): void {
  busState.read()?.dispatcher.clear();
  busState.clear();
}
