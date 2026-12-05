import { registerTestListener } from "@autometa/events";
import type { Meta } from "@cucumber/messages";

import {
  MessagesMapper,
  type DefinitionCatalogue,
  type MapperOptions,
} from "./mapper.js";
import type { EnvelopeSink } from "./ndjson.js";

export interface MessagesFormatterOptions extends MapperOptions {
  readonly sink: EnvelopeSink;
  readonly meta: Meta;
  /** Feature files (uris) to load before the run starts. */
  readonly features?: readonly string[];
  readonly catalogue?: DefinitionCatalogue;
  /** Milliseconds since the epoch. Defaults to `Date.now`. */
  readonly now?: () => number;
}

export interface MessagesFormatter {
  /** Stops listening, writes `testRunFinished`, and closes the sink. Safe to call twice. */
  finish(result: { readonly success: boolean; readonly message?: string }): void;
}

/**
 * Starts writing the Messages stream for this process: writes everything up to `testRunStarted`
 * now, then listens to the event bus and writes each scenario as it completes. Call `finish` after
 * the run.
 *
 * It registers as an isolated listener (see `registerTestListener`): if writing fails, one
 * `AUTOMETA_LISTENER_FAILED` warning is printed and the run goes on.
 */
export function startMessagesFormatter(options: MessagesFormatterOptions): MessagesFormatter {
  const now = options.now ?? Date.now;
  const mapper = new MessagesMapper(options);
  options.sink.write(
    mapper.start({
      timestamp: now(),
      meta: options.meta,
      ...(options.features ? { features: options.features } : {}),
      ...(options.catalogue ? { catalogue: options.catalogue } : {}),
    })
  );
  const stop = registerTestListener(
    {
      onEvent({ event }) {
        options.sink.write(mapper.handle(event));
      },
    },
    { name: "messages formatter" }
  );
  let finished = false;
  return {
    finish(result) {
      if (finished) {
        return;
      }
      finished = true;
      stop();
      options.sink.write(
        mapper.finish({
          timestamp: now(),
          success: result.success,
          ...(result.message !== undefined ? { message: result.message } : {}),
        })
      );
      options.sink.close();
    },
  };
}
