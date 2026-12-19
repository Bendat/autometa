import { registerTestListener } from "@autometa/events";
import type { Envelope } from "@cucumber/messages";

import { MessagesMapper, type MapperOptions, type WorkerContext } from "./mapper.js";

export interface WorkerMessagesOptions extends Pick<MapperOptions, "newId" | "maxMessageLength" | "maxStackLength"> {
  /** What the main process's stream gave this worker (`MessagesFormatter.workerContext`). */
  readonly context: WorkerContext;
  /** The worker's number as a string: the `workerId` of its test cases and run hooks. */
  readonly workerId: string;
  /** Takes each batch of envelopes: the worker sends it to the main process, which appends it to the stream. */
  readonly send: (envelopes: readonly Envelope[]) => void;
  /** Milliseconds since the epoch. Defaults to `Date.now`. */
  readonly now?: () => number;
}

export interface WorkerMessages {
  /**
   * Takes a feature file as the main process wrote it (`MessagesFormatter.featureEnvelopes`), before the worker runs its
   * scenarios, so a scenario's `testCase` points at the pickle that is in the stream.
   */
  adoptFeature(uri: string, envelopes: readonly Envelope[]): void;
  /** Stops listening and sends what is left (a scenario still open, a run hook still open). Safe to call twice. */
  finish(): void;
}

/**
 * The worker's half of the Messages stream (D-149): a mapper in worker mode listening to this process's event bus. Each
 * scenario is sent as one batch when it completes, and a hook that belongs to no scenario is sent as it happens. It never
 * writes the head of the stream or `testRunFinished`: the main process does.
 *
 * It registers as an isolated listener (see `registerTestListener`): if mapping fails, one `AM3101` warning is printed and
 * the run goes on.
 */
export function startWorkerMessages(options: WorkerMessagesOptions): WorkerMessages {
  const now = options.now ?? Date.now;
  const mapper = new MessagesMapper({
    workerId: options.workerId,
    ...(options.newId ? { newId: options.newId } : {}),
    ...(options.maxMessageLength !== undefined ? { maxMessageLength: options.maxMessageLength } : {}),
    ...(options.maxStackLength !== undefined ? { maxStackLength: options.maxStackLength } : {}),
    // The main process read every feature file and warned about the ones it could not read.
    readSource: () => undefined,
    onWarning: () => undefined,
  });
  mapper.startWorker(options.context);
  const send = (envelopes: readonly Envelope[]): void => {
    if (envelopes.length > 0) {
      options.send(envelopes);
    }
  };
  const stop = registerTestListener(
    {
      onEvent({ event }) {
        send(mapper.handle(event));
      },
    },
    { name: "messages worker" }
  );
  let finished = false;
  return {
    adoptFeature: (uri, envelopes) => mapper.adoptFeature(uri, envelopes),
    finish() {
      if (finished) {
        return;
      }
      finished = true;
      stop();
      send(mapper.finishWorker({ timestamp: now() }));
    },
  };
}
