/**
 * A load's Messages stream (PF30, D-208): the head as any run writes it, with the run record, then the smoke pass as
 * the stream's test cases (each scenario once, untimed, with its ordinary results), then the load summary as an
 * attachment of the test run, then `testRunFinished`. The warm-up's and the load's iterations never become test cases:
 * the stream's listener is closed while they run.
 */
import { readFileSync } from "node:fs";
import { resolve as resolvePath } from "node:path";

import { registerTestListener } from "@autometa/events";
import { MessagesMapper, NdjsonFileSink, detectMeta, type DefinitionCatalogue, type RecordAttachment } from "@autometa/messages";
import { toPosix } from "@autometa/project/pure";

import { warnMessagesOutput } from "../utils/messages-output";

export interface LoadStreamOptions {
  /** The file to write, as typed. */
  readonly path: string;
  /** Paths typed on the command line are relative to this folder, as a run's are. */
  readonly cwd: string;
  readonly projectRoot: string;
  /** The load's feature files, relative to the project root. */
  readonly features: readonly string[];
  readonly catalogue: DefinitionCatalogue;
  readonly environment: string;
  readonly version: string;
}

export interface LoadStream {
  /** Opens or closes the listener: open for set-up, the smoke pass and tear-down; closed for the warm-up and the load. */
  record(on: boolean): void;
  /** Writes the run-level records, then `testRunFinished`, and closes the file. Never throws; a failure is a warning. */
  finish(result: { readonly success: boolean; readonly attachments?: readonly RecordAttachment[] }): void;
}

/** Starts the stream. `undefined`, after a warning, when the file cannot be opened: a load never stops for its report. */
export function startLoadStream(options: LoadStreamOptions): LoadStream | undefined {
  const path = resolvePath(options.cwd, options.path);
  const shown = toPosix(path);
  let sink: NdjsonFileSink;
  try {
    sink = new NdjsonFileSink(path);
  } catch (error) {
    warnMessagesOutput(`Could not write "${shown}": ${describe(error)}. The load continues without a messages file.`);
    return undefined;
  }
  const mapper = new MessagesMapper({
    readSource: (uri) => {
      try {
        return readFileSync(resolvePath(options.projectRoot, uri), "utf8");
      } catch {
        return undefined;
      }
    },
    onWarning: warnMessagesOutput,
  });
  let failed = false;
  const write = (envelopes: () => Parameters<NdjsonFileSink["write"]>[0]): void => {
    if (failed) return;
    try {
      sink.write(envelopes());
    } catch (error) {
      failed = true;
      warnMessagesOutput(`Could not write to "${shown}": ${describe(error)}. The file is missing what came after.`);
    }
  };
  write(() =>
    mapper.start({
      timestamp: Date.now(),
      meta: detectMeta(options.version),
      features: options.features,
      catalogue: options.catalogue,
      environment: options.environment,
    })
  );
  let recording = true;
  const stop = registerTestListener(
    {
      onEvent({ event }) {
        if (recording) write(() => mapper.handle(event));
      },
    },
    { name: "load messages" }
  );
  let finished = false;
  return {
    record(on) {
      recording = on;
    },
    finish(result) {
      if (finished) return;
      finished = true;
      stop();
      write(() => mapper.finish({ timestamp: Date.now(), ...result }));
      try {
        sink.close();
      } catch (error) {
        warnMessagesOutput(`Could not finish "${shown}": ${describe(error)}. The file may be missing its last messages.`);
      }
    },
  };
}

const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));
