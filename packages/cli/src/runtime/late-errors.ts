// A promise nobody awaited that rejects, or an error thrown in a callback, after the step or hook that made it: nothing of
// the run is waiting for it, so Node hands it to the process. A standalone run takes it while it goes, and it fails the run
// (AM5003), as it does under Vitest.
import { setImmediate as nextTurn } from "node:timers/promises";
import { inspect } from "node:util";

import { redact } from "@autometa/env";
import { DiagnosticError } from "@autometa/errors";
import { toViewError } from "@autometa/messages/view";

import { errorContextFor } from "./cli-runtime";
import type { LateFailure } from "./types";

/** The code of a rejection or an error nothing handled. */
export const AM5003 = "AM5003";

type LateKind = "rejection" | "exception";

const HEADLINE: Readonly<Record<LateKind, string>> = {
  rejection: "A promise rejected and nothing handled it",
  exception: "An error was thrown and nothing caught it",
};

const ADVICE: Readonly<Record<LateKind, string>> = {
  rejection: "Await the promise, return it from the step or hook that makes it, or catch it where it is made.",
  exception:
    "A callback threw with no step or hook waiting on it: reject the promise the step waits for, or listen for the emitter's `error` event.",
};

/** The longest a thrown value that is not an `Error` is written. */
const VALUE_LIMIT = 500;

export interface DescribeLateFailureOptions {
  readonly kind: LateKind;
  /** What was rejected or thrown. */
  readonly reason: unknown;
  /** The folder the file of the failure is written from. */
  readonly projectRoot: string;
  /** The scenario that was running when Node noticed it. */
  readonly surfacedDuring?: string | undefined;
}

/** The words for a value that is not an `Error`. */
const valueText = (reason: unknown): string => {
  const text = typeof reason === "string" ? reason : inspect(reason, { depth: 1, breakLength: Number.POSITIVE_INFINITY });
  return text.length > VALUE_LIMIT ? `${text.slice(0, VALUE_LIMIT)}...` : text;
};

/** A failure of the run for a rejection or an error nothing handled, with every registered secret masked. */
export function describeLateFailure(options: DescribeLateFailureOptions): LateFailure {
  const { kind, reason, surfacedDuring } = options;
  let what: string;
  let where: string | undefined;
  if (reason instanceof Error) {
    const view = toViewError(reason, errorContextFor(options.projectRoot));
    what = `${view.name}: ${view.message}`;
    where = view.location ? `${view.location.file}:${view.location.line}` : undefined;
  } else {
    what = redact(valueText(reason));
  }
  const during = surfacedDuring === undefined ? undefined : redact(surfacedDuring);
  const message = [
    `${HEADLINE[kind]}: ${what.split("\n").join("\n    ")}`,
    ...(where === undefined ? [] : [`    raised at ${where}`]),
    during === undefined
      ? "    surfaced while no scenario was running"
      : `    surfaced during "${during}" (where Node noticed it, which is not always what caused it)`,
    `    ${ADVICE[kind]}`,
  ].join("\n");
  const error = new DiagnosticError(AM5003, message, { exitCode: 1 });
  return { error, ...(during !== undefined ? { surfacedDuring: during } : {}) };
}

export interface LateErrorOptions {
  readonly projectRoot: string;
  /** The scenario that is running now, when one is. */
  readonly during: () => string | undefined;
  /**
   * Takes each failure as it happens, for a process that hands them to another. The watch then keeps none of them, and
   * writes none.
   */
  readonly onFailure?: ((failure: LateFailure, kind: LateKind) => void) | undefined;
}

export interface LateErrors {
  /** Adds a failure another process of the run took. */
  add(failure: LateFailure): void;
  /**
   * Waits a turn of the event loop, so that a rejection already made has been noticed, then returns every failure so far.
   * The caller reports what it is given.
   */
  collect(): Promise<readonly LateFailure[]>;
  /** Removes the handlers. A failure nobody collected is written to standard error, and the process fails. */
  close(): void;
}

/** Writes failures nothing else is going to report, and makes the process fail. */
const writeUnreported = (failures: readonly LateFailure[], note: string): void => {
  for (const failure of failures) {
    process.stderr.write(`${failure.error.message}\n    ${note}\n`);
  }
  if (!process.exitCode) {
    process.exitCode = 1;
  }
};

/**
 * Takes the rejections and the errors nothing handles, until `close`. While it does, Node does not end the process for them
 * and prints no stack of its own.
 */
export function watchLateErrors(options: LateErrorOptions): LateErrors {
  const failures: LateFailure[] = [];
  /** How many of them a caller has been given. */
  let collected = 0;

  const take = (kind: LateKind, reason: unknown): void => {
    const failure = describeLateFailure({ kind, reason, projectRoot: options.projectRoot, surfacedDuring: options.during() });
    if (options.onFailure) {
      options.onFailure(failure, kind);
      return;
    }
    failures.push(failure);
  };
  const onRejection = (reason: unknown): void => take("rejection", reason);
  const onException = (error: unknown): void => take("exception", error);
  // The event loop ran out of work, or something called `process.exit`, while the run was still going: a step waiting on
  // what a callback that threw would have done, say. The run reports nothing then, so what was taken is written here.
  const onExit = (): void => {
    const unreported = failures.slice(collected);
    if (unreported.length > 0) {
      writeUnreported(unreported, "The run ended before it finished.");
    }
  };

  process.on("unhandledRejection", onRejection);
  process.on("uncaughtException", onException);
  process.on("exit", onExit);

  return {
    add(failure) {
      failures.push(failure);
    },
    async collect() {
      await nextTurn();
      collected = failures.length;
      return failures.slice(0, collected);
    },
    close() {
      process.off("unhandledRejection", onRejection);
      process.off("uncaughtException", onException);
      process.off("exit", onExit);
      const unreported = failures.slice(collected);
      collected = failures.length;
      if (unreported.length > 0) {
        writeUnreported(unreported, "It surfaced after the run was reported.");
      }
    },
  };
}

let afterRun = false;

/**
 * For the `autometa` command, which owns its process: after its run is reported, a rejection or an error nothing handles
 * still ends the process, as Node's own default does, but in the run's words and with no stack. Installed once.
 */
export function failOnErrorsAfterRun(projectRoot: string): void {
  if (afterRun) {
    return;
  }
  afterRun = true;
  const end = (kind: LateKind) => (reason: unknown): void => {
    const { error } = describeLateFailure({ kind, reason, projectRoot });
    process.exitCode = 1;
    process.stderr.write(`${error.message}\n    It surfaced after the run's summary, which does not count it.\n`, () => process.exit(1));
  };
  process.on("unhandledRejection", end("rejection"));
  process.on("uncaughtException", end("exception"));
}
