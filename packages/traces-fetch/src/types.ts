import type { TraceRecordLog, TraceRecordSpan } from "@autometa/messages";

/** One span as a source returns it. Every attribute may be given: the fetch keeps only the allow-listed ones. */
export type TraceSpan = TraceRecordSpan;

/** One log line as a source returns it. */
export type TraceLog = TraceRecordLog;

/** What a fetch asks a source for, beside the trace id. */
export interface TraceQuery {
  /** A little before the trace's first request was sent, for a backend that searches by time. */
  readonly from: Date;
  /** A little after its last one ended. */
  readonly to: Date;
  /** Whether log lines are wanted. A source that has none ignores it. */
  readonly logs: boolean;
  /** Aborted when the command's wait is over. */
  readonly signal: AbortSignal;
}

/**
 * Where traces are read from. `@autometa/traces-fetch` has one for backends that answer in OTLP JSON; an adapter for
 * another backend is a module whose default export builds one of these.
 */
export interface TraceSource {
  /** Kept in each record, such as `otlp`. */
  readonly name: string;
  /**
   * The spans of one trace, or `undefined` when the backend does not have it (yet). A throw is a failure; a
   * {@link TraceSourceError} whose `fatal` is set ends the whole fetch.
   */
  fetch(
    traceId: string,
    query: TraceQuery
  ): Promise<{ readonly spans: readonly TraceSpan[]; readonly logs?: readonly TraceLog[] | undefined } | undefined>;
  /** Called once, when the fetch is over. */
  close?(): Promise<void>;
}

/**
 * A failure of a source. Set `fatal` for one that no other trace would fare better with, such as refused credentials.
 *
 * @example
 * ```ts
 * import { TraceSourceError } from "@autometa/traces-fetch";
 *
 * const refused = new TraceSourceError("the backend refused the token", { fatal: true });
 * ```
 */
export class TraceSourceError extends Error {
  /** Whether the fetch stops here. */
  readonly fatal: boolean;

  constructor(message: string, options: { readonly fatal?: boolean | undefined } = {}) {
    super(message);
    this.name = "TraceSourceError";
    this.fatal = options.fatal === true;
  }
}
