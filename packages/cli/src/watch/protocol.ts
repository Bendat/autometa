/**
 * What the watch supervisor and the run it starts say to each other (D-152). The supervisor never loads the project: it starts
 * `autometa run` in a fresh process for every run, hands it a {@link WatchRequest} in the environment, and gets a
 * {@link WatchReport} back over the process's IPC channel when the run ends.
 */

/** The environment variable that tells a run it was started by a watch, and holds the request as JSON. Internal: not for users to set. */
export const WATCH_ENV = "AUTOMETA_WATCH";

/**
 * The environment variable that holds the id of the watch a run belongs to. Internal: not for users to set. The supervisor makes
 * the id when the watch starts and gives it to every run; a run keeps what it leaves for the next one in a folder named by it,
 * so two watches of one project do not share a record. A run with no id is not part of a watch and leaves nothing.
 */
export const WATCH_SESSION_ENV = "AUTOMETA_WATCH_SESSION";

/** What an id looks like: lower-case base36, so it is safe as a folder name. */
export const WATCH_SESSION_PATTERN = /^[0-9a-z]{1,32}$/u;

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
    "total" | "passed" | "failed" | "skipped" | "pending" | "inconclusive" | "judgeError" | "budgetExceeded" | "flaky" | "held" | "notSelected" | "durationMs",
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

/** The id of the watch this run belongs to, if it was started by one and the id is well formed. */
export function readWatchSession(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const text = env[WATCH_SESSION_ENV];
  return text !== undefined && WATCH_SESSION_PATTERN.test(text) ? text : undefined;
}
