/**
 * What the watch supervisor and the run it starts say to each other (D-152). The supervisor never loads the project: it starts
 * `autometa run` in a fresh process for every run, hands it a {@link WatchRequest} in the environment, and gets a
 * {@link WatchReport} back over the process's IPC channel when the run ends.
 */

/** The environment variable that tells a run it was started by a watch, and holds the request as JSON. Internal: not for users to set. */
export const WATCH_ENV = "AUTOMETA_WATCH";

/** The type of the message a run sends to the supervisor. */
export const WATCH_REPORT_TYPE = "autometa.watch.report";

/** What a run is asked to cover. Paths are from the project root, with forward slashes. */
export interface WatchRequest {
  /** Every feature in the command's selection. The first run, and the `a` key. */
  readonly all?: true;
  /** Files that changed: the run decides which features they reach. */
  readonly changed?: {
    readonly files: readonly string[];
    /** The subset of `files` that no longer exist. */
    readonly deleted: readonly string[];
  };
  /** Feature files to run as they are (the `f` key, Enter). Together with `changed`, both sets run. */
  readonly features?: readonly string[];
}

/** The counts of a run, as `RunCommandResult` has them. */
export type WatchCounts = Partial<
  Record<
    "total" | "passed" | "failed" | "skipped" | "pending" | "inconclusive" | "judgeError" | "budgetExceeded" | "flaky" | "held" | "durationMs",
    number
  >
>;

/** What a run says about itself when it ends. */
export interface WatchReport {
  /** The feature files that ran, from the project root. */
  readonly ran: readonly string[];
  /** The feature files with a scenario that failed or had no verdict, or that did not load. */
  readonly failed: readonly string[];
  /** The request reached no feature in the selection: nothing ran, and the run said why. */
  readonly nothing: boolean;
  readonly summary?: WatchCounts;
}

/** The request a run was started with, if it was started by a watch. */
export function readWatchRequest(env: NodeJS.ProcessEnv = process.env): WatchRequest | undefined {
  const text = env[WATCH_ENV];
  if (text === undefined || text.length === 0) {
    return undefined;
  }
  try {
    return JSON.parse(text) as WatchRequest;
  } catch {
    return { all: true };
  }
}

/** An environment variable cannot hold much; a request that is too long (a branch checked out) asks for everything instead. */
const MAX_ENV_LENGTH = 60_000;

/** The request as the environment variable holds it. */
export function encodeWatchRequest(request: WatchRequest): string {
  const text = JSON.stringify(request);
  return text.length <= MAX_ENV_LENGTH ? text : JSON.stringify({ all: true } satisfies WatchRequest);
}
