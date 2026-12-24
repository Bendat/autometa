/**
 * The fetch: which traces of the streams to ask for, how long to wait for a backend to have them, and the records that
 * go back into each stream.
 */
import { DiagnosticError } from "@autometa/errors";
import type { TraceOutcome, TraceRecord, TraceSummaryRecord } from "@autometa/messages";
import { maskText } from "@autometa/tracing/internal";

import { isOwnSpan, keptLogs, keptSpans } from "./keep";
import { readRunStream, writeRunStream, type Call, type RunStream, type StreamTrace } from "./stream";
import { TraceSourceError, type TraceLog, type TraceSource, type TraceSpan } from "./types";

/** The code for a source that refused the whole fetch. */
export const SOURCE_REFUSED_CODE = "AM4606";

export interface FetchTracesOptions {
  /** The streams to read and rewrite. */
  readonly files: readonly string[];
  readonly source: TraceSource;
  /**
   * The attempts to take: those with a failed step or hook, or every one.
   *
   * Default: `"failed"`.
   */
  readonly scope?: "failed" | "all" | undefined;
  /**
   * How long the whole command waits for the backend to have the traces, in milliseconds.
   *
   * Default: `60000`.
   */
  readonly waitMs?: number | undefined;
  /**
   * The most traces asked for. Failed attempts come first, then the slowest.
   *
   * Default: `20`.
   */
  readonly maxTraces?: number | undefined;
  /**
   * The most spans kept of one trace.
   *
   * Default: `200`.
   */
  readonly maxSpans?: number | undefined;
  /**
   * Whether log lines are asked for and kept.
   *
   * Default: `false`.
   */
  readonly logs?: boolean | undefined;
  /**
   * Attribute names kept beside the built-in ones.
   *
   * Default: none.
   */
  readonly attributes?: readonly string[] | undefined;
  /**
   * The waits between two asks for one trace, in milliseconds; the last one repeats.
   *
   * Default: `[1000, 2000, 4000, 5000]`.
   */
  readonly backoffMs?: readonly number[] | undefined;
}

export interface FetchTracesResult {
  /** The traces the streams' recorded requests carry, in any attempt. */
  readonly seen: number;
  /** The traces asked for or written off by this call, by what became of them. */
  readonly counts: Readonly<Record<TraceOutcome, number>>;
  /** Traces the cap left unfetched. */
  readonly capped: number;
  /** Traces a stream held already, which were not asked for again. */
  readonly kept: number;
  /** The streams that were rewritten. */
  readonly written: readonly string[];
  /** 0, or 1 when every trace asked for failed. */
  readonly exitCode: 0 | 1;
}

const PARALLEL = 4;
const BACKOFF = [1000, 2000, 4000, 5000] as const;
/** An ask gets at least this long, even as the wait ends. */
const MIN_REQUEST_MS = 1000;
/** How much earlier and later than the requests a backend that searches by time is asked to look. */
const BEFORE_MS = 60_000;
const AFTER_MS = 300_000;
/** Asks in a row with nothing new that settle a trace whose calls do not all have spans. */
const SETTLED_AFTER = 3;

interface Answer {
  readonly status: TraceOutcome;
  readonly spans: readonly TraceSpan[];
  readonly logs: readonly TraceLog[];
  readonly note?: string;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Whether each sampled call has at least one span under one of the ids it sent. */
const everyCallAnswered = (spans: readonly TraceSpan[], calls: readonly Call[]): boolean => {
  const parents = new Map(spans.map((span) => [span.spanId, span.parentSpanId]));
  const under = new Set<string>();
  for (const span of spans) {
    const seen = new Set<string>();
    for (let parent = span.parentSpanId; parent !== undefined && !seen.has(parent); parent = parents.get(parent)) {
      seen.add(parent);
      under.add(parent);
    }
  }
  return calls.filter((call) => call.sampled).every((call) => call.spanIds.some((id) => under.has(id)));
};

const ask = async (trace: StreamTrace, options: FetchTracesOptions, deadline: number, stopped: () => boolean): Promise<Answer> => {
  const starts = trace.calls.map((call) => call.startMs);
  const ends = trace.calls.map((call) => call.startMs + call.durationMs);
  const backoff = options.backoffMs ?? BACKOFF;
  let best: { spans: readonly TraceSpan[]; logs: readonly TraceLog[] } = { spans: [], logs: [] };
  let failure: string | undefined;
  let last = -1;
  let unchanged = 0;
  for (let round = 0; !stopped(); round += 1) {
    try {
      const found = await options.source.fetch(trace.traceId, {
        from: new Date(Math.min(...starts) - BEFORE_MS),
        to: new Date(Math.max(...ends) + AFTER_MS),
        logs: options.logs === true,
        signal: AbortSignal.timeout(Math.max(deadline - Date.now(), MIN_REQUEST_MS)),
      });
      failure = undefined;
      const spans = found?.spans.filter((span) => !isOwnSpan(span)) ?? [];
      if (spans.length > 0) {
        best = { spans, logs: found?.logs ?? [] };
        unchanged = spans.length === last ? unchanged + 1 : 0;
        if (spans.length === last && (everyCallAnswered(spans, trace.calls) || unchanged >= SETTLED_AFTER)) {
          return { status: "found", ...best };
        }
        last = spans.length;
      }
    } catch (error) {
      if (error instanceof TraceSourceError && error.fatal) {
        throw error;
      }
      failure = maskText(error instanceof Error ? error.message : String(error));
    }
    const left = deadline - Date.now();
    if (left <= 0) {
      break;
    }
    await sleep(Math.min(backoff[Math.min(round, backoff.length - 1)] ?? 0, left));
  }
  if (best.spans.length > 0) {
    return { status: "partial", ...best, note: "the wait ended while spans were still arriving" };
  }
  if (failure !== undefined) {
    return { status: "error", ...best, note: failure };
  }
  return { status: "not-found", ...best, note: "the backend did not have it when the wait ended" };
};

const recordOf = (trace: StreamTrace, answer: Answer, options: FetchTracesOptions): TraceRecord => {
  const { spans, omitted } = keptSpans(answer.spans, {
    attributes: options.attributes ?? [],
    maxSpans: options.maxSpans ?? 200,
  });
  const logs = options.logs === true ? keptLogs(answer.logs) : { logs: [], omitted: 0 };
  return {
    version: 1,
    traceId: trace.traceId,
    source: options.source.name,
    fetchedAt: new Date().toISOString(),
    status: answer.status,
    ...(answer.note === undefined ? {} : { note: answer.note }),
    spans,
    ...(logs.logs.length > 0 ? { logs: logs.logs } : {}),
    ...(omitted + logs.omitted > 0 ? { omitted: { spans: omitted, logs: logs.omitted } } : {}),
  };
};

const tally = (statuses: readonly TraceOutcome[]): Record<TraceOutcome, number> => {
  const counts: Record<TraceOutcome, number> = { found: 0, partial: 0, "not-found": 0, "not-sampled": 0, error: 0 };
  for (const status of statuses) {
    counts[status] += 1;
  }
  return counts;
};

const span = (trace: StreamTrace): number =>
  Math.max(...trace.calls.map((call) => call.startMs + call.durationMs)) - Math.min(...trace.calls.map((call) => call.startMs));

/** Failed attempts first, in the order they ran, then the rest, slowest first. */
const byInterest = (a: { trace: StreamTrace }, b: { trace: StreamTrace }): number =>
  a.trace.failed === b.trace.failed ? (a.trace.failed ? 0 : span(b.trace) - span(a.trace)) : a.trace.failed ? -1 : 1;

/**
 * Fetches the server spans of the traces the streams name, and writes them into the streams as records. A trace a stream
 * already holds as found is left as it is, so a second run fetches what the first missed or left over.
 *
 * @example
 * ```ts
 * import { fetchTraces, otlpSource } from "@autometa/traces-fetch";
 *
 * const result = await fetchTraces({
 *   files: ["reports/run.ndjson"],
 *   source: otlpSource({ url: "http://127.0.0.1:16686/api/v3/traces/{traceId}" }),
 *   scope: "failed",
 * });
 * ```
 */
export const fetchTraces = async (options: FetchTracesOptions): Promise<FetchTracesResult> => {
  const streams = options.files.map(readRunStream);
  const scope = options.scope ?? "failed";
  const wanted = streams.flatMap((stream) =>
    stream.traces
      .filter((trace) => scope === "all" || trace.failed)
      .filter((trace) => stream.records.get(trace.traceId)?.status !== "found")
      .map((trace) => ({ stream, trace }))
  );
  const kept = streams.reduce((total, stream) => total + [...stream.records.values()].filter((record) => record.status === "found").length, 0);
  const sampled = wanted.filter(({ trace }) => trace.calls.some((call) => call.sampled)).sort(byInterest);
  const max = options.maxTraces ?? 20;
  const asked = sampled.slice(0, max);
  const left = sampled.slice(max);

  const added = new Map<RunStream, { testCaseStartedId: string; record: TraceRecord }[]>();
  const add = (stream: RunStream, trace: StreamTrace, record: TraceRecord): void => {
    added.set(stream, [...(added.get(stream) ?? []), { testCaseStartedId: trace.testCaseStartedId, record }]);
  };
  for (const { stream, trace } of wanted.filter((each) => !each.trace.calls.some((call) => call.sampled))) {
    add(stream, trace, recordOf(trace, { status: "not-sampled", spans: [], logs: [] }, options));
  }

  const deadline = Date.now() + (options.waitMs ?? 60_000);
  let refused: TraceSourceError | undefined;
  const queue = [...asked];
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next && !refused; next = queue.shift()) {
      try {
        const answer = await ask(next.trace, options, deadline, () => refused !== undefined);
        add(next.stream, next.trace, recordOf(next.trace, answer, options));
      } catch (error) {
        refused = error as TraceSourceError;
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: PARALLEL }, worker));
  } finally {
    await options.source.close?.();
  }
  if (refused) {
    throw new DiagnosticError(
      SOURCE_REFUSED_CODE,
      `The trace source "${options.source.name}" refused: ${maskText(refused.message)}. No stream was changed.`,
      { exitCode: 1 }
    );
  }

  const written: string[] = [];
  for (const stream of streams) {
    const records = added.get(stream) ?? [];
    const capped = left.filter((each) => each.stream === stream).map((each) => each.trace.traceId);
    if (records.length === 0 && capped.length === 0) {
      continue;
    }
    const replaced = new Set(records.map(({ record }) => record.traceId));
    const counts = tally([
      ...records.map(({ record }) => record.status),
      ...[...stream.records].filter(([traceId]) => !replaced.has(traceId)).map(([, record]) => record.status),
    ]);
    writeRunStream(stream, records, {
      version: 1,
      found: counts.found,
      partial: counts.partial,
      notFound: counts["not-found"],
      notSampled: counts["not-sampled"],
      errors: counts.error,
      capped: capped.length,
      ...(capped.length > 0 ? { cappedTraceIds: capped } : {}),
    } satisfies TraceSummaryRecord);
    written.push(stream.file);
  }
  const counts = tally([...added.values()].flat().map(({ record }) => record.status));
  return {
    seen: streams.reduce((total, stream) => total + stream.traces.length, 0),
    counts,
    capped: left.length,
    kept,
    written,
    exitCode: asked.length > 0 && counts.error === asked.length ? 1 : 0,
  };
};
