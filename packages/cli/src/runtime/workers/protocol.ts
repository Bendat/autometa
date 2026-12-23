import type { Envelope, WorkerContext } from "@autometa/messages";
import type { ViewError, ScenarioView } from "@autometa/messages/view";
import type { ProjectModel } from "@autometa/project/runtime";
import type { RunFixtureAddress } from "@autometa/suite-tree";

import type { HookFailure, LateFailure, ScenarioReport } from "../types";

/**
 * What a main process and its worker processes say to each other (D-144 item 5). Plain JSON over Node's IPC channel.
 * Internal: it is not API, and two copies of `@autometa/cli` that disagree on `PROTOCOL_VERSION` refuse each other
 * (AM3503).
 */
export const PROTOCOL_VERSION = 3;

/** An error as it crosses the channel: what the other side needs to print it. */
export interface SerializedError {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
  readonly code?: string;
  readonly exitCode?: number;
  /** The errors a combined failure holds, or the one error that caused this one. Read back as a list. */
  readonly cause?: readonly SerializedError[];
}

const MAX_DEPTH = 4;

/** An error for the channel. A value that is not an `Error` is carried as its text. */
export function serializeError(error: unknown, depth = 0): SerializedError {
  if (!(error instanceof Error)) {
    return { name: "Error", message: String(error) };
  }
  const { code, exitCode, cause } = error as { code?: unknown; exitCode?: unknown; cause?: unknown };
  const causes = depth >= MAX_DEPTH || cause === undefined ? [] : (Array.isArray(cause) ? cause : [cause]);
  return {
    name: error.name,
    message: error.message,
    ...(error.stack !== undefined ? { stack: error.stack } : {}),
    ...(typeof code === "string" ? { code } : {}),
    ...(typeof exitCode === "number" ? { exitCode } : {}),
    ...(causes.length > 0 ? { cause: causes.map((entry) => serializeError(entry, depth + 1)) } : {}),
  };
}

/**
 * An error from the channel: an `Error` with the original's name, message, stack and code (D-148 item 6), not an
 * instance of its class. A combined failure keeps its list of causes.
 */
export function reviveError(error: SerializedError): Error {
  const revived = new Error(error.message);
  revived.name = error.name;
  if (error.stack !== undefined) {
    revived.stack = error.stack;
  }
  if (error.code !== undefined) {
    Object.defineProperty(revived, "code", { value: error.code, enumerable: true, configurable: true, writable: true });
  }
  if (error.exitCode !== undefined) {
    Object.defineProperty(revived, "exitCode", { value: error.exitCode, enumerable: true, configurable: true, writable: true });
  }
  if (error.cause !== undefined && error.cause.length > 0) {
    Object.defineProperty(revived, "cause", {
      value: error.cause.map(reviveError),
      enumerable: false,
      configurable: true,
      writable: true,
    });
  }
  return revived;
}

export type SerializedReport = Omit<ScenarioReport, "error"> & { readonly error?: SerializedError };

export const serializeReport = (report: ScenarioReport): SerializedReport => {
  const { error, ...rest } = report;
  return error === undefined ? rest : { ...rest, error: serializeError(error) };
};

export const reviveReport = (report: SerializedReport): ScenarioReport => {
  const { error, ...rest } = report;
  return error === undefined ? rest : { ...rest, error: reviveError(error) };
};

export type SerializedHookFailure = Omit<HookFailure, "error"> & { readonly error: SerializedError };

export const serializeHookFailure = (failure: HookFailure): SerializedHookFailure => ({
  ...failure,
  error: serializeError(failure.error),
});

export const reviveHookFailure = (failure: SerializedHookFailure): HookFailure => ({
  ...failure,
  error: reviveError(failure.error),
});

export type SerializedLateFailure = Omit<LateFailure, "error"> & { readonly error: SerializedError };

export const serializeLateFailure = (failure: LateFailure): SerializedLateFailure => ({
  ...failure,
  error: serializeError(failure.error),
});

export const reviveLateFailure = (failure: SerializedLateFailure): LateFailure => ({
  ...failure,
  error: reviveError(failure.error),
});

/** What became of a `BeforeRun` hook in the main process: `hook` is its key, the same in every process of the run. */
export interface SerializedBeforeRun {
  readonly hook: string;
  /**
   * The hook as a person names it, when it failed. The main process reports what it threw, once; a worker only fails the
   * scenarios the hook reaches.
   */
  readonly failed?: string;
}

/** The answer to a worker's read of a run fixture: its value, encoded (`run-data.ts`), or why there is none. */
export type FixtureReply = { readonly value: string } | { readonly error: SerializedError };

/** The scenario a worker is about to run: enough for the main process to draw it if the worker dies while it runs. */
export interface StartedScenario {
  readonly name: string;
  readonly fullName: string;
}

/** What the main process hands a worker once, when it starts. */
export interface WorkerInit {
  /** The worker's number, from 1: the prefix of what it writes. */
  readonly number: number;
  readonly cwd: string;
  readonly projectRoot: string;
  readonly cacheDir: string;
  readonly environment: string;
  /** The config resolved under the profile, as JSON: functions (the builder's hooks) are not in it. */
  readonly executorConfig: unknown;
  /** The project model the main process resolved, so a worker resolves nothing. */
  readonly model: ProjectModel;
  /** The main process's bundle, which a worker imports instead of compiling the project again. */
  readonly bundle?: { readonly path: string; readonly outDir: string };
  /** Whether anything in the whole run is focused (`only`): a focus in one file skips the scenarios of every other. */
  readonly focused: boolean;
  readonly dryRun?: boolean;
  readonly retries?: number;
  readonly repeat?: number;
  readonly strict?: boolean;
  /** The names of the variables `reporting.redact` lists, which the worker registers as secrets. */
  readonly redactNames: readonly string[];
  /** What the run's Messages stream gives the worker to map its scenarios (D-149), when the run writes one. */
  readonly messages?: WorkerContext;
  /** The `BeforeRun` hooks, which ran in the main process before any worker was started (D-147 item 3). */
  readonly beforeRun: readonly SerializedBeforeRun[];
}

/** A feature file as the main process wrote it into the Messages stream: the worker maps its scenarios against these pickles. */
export interface FeatureMessages {
  readonly uri: string;
  readonly envelopes: readonly Envelope[];
}

export type MainMessage =
  | { readonly type: "hello"; readonly version: number; readonly init: WorkerInit }
  | { readonly type: "run"; readonly index: number; readonly file: string; readonly messages?: FeatureMessages }
  | { readonly type: "abort" }
  | { readonly type: "end" }
  /** Answers the `fixture-read` with the same `id`. */
  | ({ readonly type: "fixture"; readonly id: number } & FixtureReply);

export type WorkerMessage =
  | { readonly type: "ready"; readonly version: number; readonly startupMs: number }
  /** Asks for a run fixture's value, which the main process builds (D-155 item 1). */
  | { readonly type: "fixture-read"; readonly id: number; readonly fixture: RunFixtureAddress }
  | { readonly type: "scenario-started"; readonly index: number; readonly scenario: StartedScenario }
  | { readonly type: "view"; readonly index: number; readonly view: ScenarioView }
  | { readonly type: "failure"; readonly index: number; readonly name: string; readonly error: ViewError }
  | { readonly type: "scenario"; readonly index: number; readonly report: SerializedReport }
  /** What the worker's Messages mapper wrote: a scenario as one batch, a run hook as it happens, the rest at the end (D-149). */
  | { readonly type: "envelopes"; readonly envelopes: readonly Envelope[] }
  /** A rejection or an error nothing handled in the worker (AM5003), sent as it happens. */
  | { readonly type: "late"; readonly failure: SerializedLateFailure }
  | { readonly type: "file-done"; readonly index: number; readonly hookFailures: readonly SerializedHookFailure[] }
  | { readonly type: "ended"; readonly hookFailures: readonly SerializedHookFailure[] }
  | { readonly type: "load-error"; readonly index: number; readonly error: SerializedError };
