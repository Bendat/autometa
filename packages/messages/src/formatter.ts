import { registerTestListener } from "@autometa/events";
import type { Envelope, Meta } from "@cucumber/messages";

import {
  MessagesMapper,
  type DefinitionCatalogue,
  type FeatureFailure,
  type MapperOptions,
  type WorkerContext,
} from "./mapper.js";
import type { EnvelopeSink } from "./ndjson.js";

/**
 * The code at the start of the warning given when the end of the stream cannot be written or the
 * sink cannot be closed. Match it rather than the wording.
 */
export const FINISH_FAILED_WARNING_CODE = "AM3106";

export interface MessagesFormatterOptions extends MapperOptions {
  readonly sink: EnvelopeSink;
  readonly meta: Meta;
  /** Feature files (uris) to load before the run starts. */
  readonly features?: readonly string[];
  readonly catalogue?: DefinitionCatalogue;
  /**
   * Features that failed before their scenarios ran (no suite tree, a feature that cannot be
   * placed). Each is written as a failed test-run hook, so the stream shows it.
   */
  readonly featureFailures?: readonly FeatureFailure[];
  /** Milliseconds since the epoch. Defaults to `Date.now`. */
  readonly now?: () => number;
}

export interface MessagesFormatter {
  /** Stops listening, writes `testRunFinished`, and closes the sink. Safe to call twice. */
  finish(result: { readonly success: boolean; readonly message?: string }): void;
  /**
   * What a worker process needs to write messages that fit this stream (D-149). Plain data. Give it to
   * `startWorkerMessages` in the worker.
   */
  workerContext(): WorkerContext;
  /** The `source`, `gherkinDocument` and `pickle` envelopes this stream has for a feature, to give the worker that runs it. */
  featureEnvelopes(uri: string): readonly Envelope[];
  /**
   * Writes what a worker sent, in one write, so a batch is never broken by another's. A `hook` or `stepDefinition` that
   * is already in the stream (two workers each found the same one) is left out. A batch written after `finish` is dropped.
   */
  append(envelopes: readonly Envelope[]): void;
}

/**
 * Starts writing the Messages stream for this process: writes everything up to `testRunStarted`
 * now, then listens to the event bus and writes each scenario as it completes. Call `finish` after
 * the run.
 *
 * It registers as an isolated listener (see `registerTestListener`): if writing fails, one
 * `AM3101` warning is printed and the run goes on.
 */
export function startMessagesFormatter(options: MessagesFormatterOptions): MessagesFormatter {
  const now = options.now ?? Date.now;
  const mapper = new MessagesMapper(options);
  // A definition is written once: two workers that each found the same hook (or the main process and a worker) both send it.
  const definitions = new Set<string>();
  const write = (envelopes: readonly Envelope[]): void => {
    options.sink.write(
      envelopes.filter((envelope) => {
        const definition = envelope.hook ?? envelope.stepDefinition;
        if (definition === undefined) {
          return true;
        }
        const key = `${envelope.hook ? "hook" : "stepDefinition"}:${definition.id}`;
        if (definitions.has(key)) {
          return false;
        }
        definitions.add(key);
        return true;
      })
    );
  };
  write(
    mapper.start({
      timestamp: now(),
      meta: options.meta,
      ...(options.features ? { features: options.features } : {}),
      ...(options.catalogue ? { catalogue: options.catalogue } : {}),
      ...(options.featureFailures ? { featureFailures: options.featureFailures } : {}),
    })
  );
  const stop = registerTestListener(
    {
      onEvent({ event }) {
        write(mapper.handle(event));
      },
    },
    { name: "messages formatter" }
  );
  const where = options.sink.path !== undefined ? ` "${options.sink.path}"` : "";
  const warn = (text: string): void => {
    const message = `${FINISH_FAILED_WARNING_CODE}: ${text}`;
    if (options.onWarning) {
      options.onWarning(message);
    } else if (typeof process !== "undefined" && typeof process.emitWarning === "function") {
      process.emitWarning(text, { code: FINISH_FAILED_WARNING_CODE });
    }
  };
  let finished = false;
  let appendFailed = false;
  return {
    workerContext: () => mapper.workerContext(),
    featureEnvelopes: (uri) => mapper.featureEnvelopes(uri),
    append(envelopes) {
      if (finished || appendFailed) {
        return;
      }
      // The same policy as the listener: a failure to write is a warning, once, and never reaches the run.
      try {
        write(envelopes);
      } catch (error) {
        appendFailed = true;
        warn(`Could not write what a worker sent to the Messages stream${where}: ${describe(error)}. The file is missing the scenarios from here on.`);
      }
    },
    finish(result) {
      if (finished) {
        return;
      }
      finished = true;
      stop();
      // The same policy as the listener: a failure to write is a warning, never an error that
      // reaches the caller, and the sink is closed whatever happened.
      try {
        write(
          mapper.finish({
            timestamp: now(),
            success: result.success,
            ...(result.message !== undefined ? { message: result.message } : {}),
          })
        );
      } catch (error) {
        warn(`Could not write the end of the Messages stream${where}: ${describe(error)}. The file may be missing its last messages.`);
      } finally {
        try {
          options.sink.close();
        } catch (error) {
          warn(`Could not close the Messages file${where}: ${describe(error)}.`);
        }
      }
    },
  };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
