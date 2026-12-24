// The fetched server spans of a run's traces, placed under the requests that started them.
import type { TraceRecord, TraceRecordLog, TraceRecordSpan } from "@autometa/messages";

import type { Run } from "../model/types.js";
import { HTTP_EXCHANGE_MEDIA_TYPE } from "./media-types.js";
import { textOf } from "./text.js";

export interface SpanRow {
  span: TraceRecordSpan;
  depth: number;
  /** From the first of the spans shown with it. */
  offsetMs: number;
  logs: TraceRecordLog[];
}

/** What is said under one request, or of the spans no request can be given. */
export interface SpanList {
  rows: SpanRow[];
  /** From the first span's start to the last one's end. */
  totalMs: number;
  errors: number;
  /** Log lines of no span shown. */
  logs: TraceRecordLog[];
  /** One quiet line: why there are no spans, or what is missing from them. */
  note?: string | undefined;
}

export interface TraceViews {
  /** By the id of the exchange's attachment. */
  calls: ReadonlyMap<string, SpanList>;
  /** By trace id: the spans whose chain of parents reaches no request. */
  others: ReadonlyMap<string, SpanList>;
}

interface Call {
  id: string;
  spanIds: readonly string[];
}

/**
 * Each span under the request whose span id is its nearest ancestor. A span whose chain is broken goes to the trace's
 * only request, when it has one, and is otherwise one of the others.
 */
export const assignSpans = (
  spans: readonly TraceRecordSpan[],
  calls: readonly Call[]
): { byCall: Map<string, TraceRecordSpan[]>; others: TraceRecordSpan[] } => {
  const callOfSpan = new Map(calls.flatMap((call) => call.spanIds.map((spanId) => [spanId, call.id] as const)));
  const parents = new Map(spans.map((span) => [span.spanId, span.parentSpanId]));
  const byCall = new Map<string, TraceRecordSpan[]>(calls.map((call) => [call.id, []]));
  const others: TraceRecordSpan[] = [];
  for (const span of spans) {
    let call: string | undefined;
    const seen = new Set<string>();
    for (let at = span.parentSpanId; at !== undefined && call === undefined && !seen.has(at); at = parents.get(at)) {
      seen.add(at);
      call = callOfSpan.get(at);
    }
    const owner = call ?? (calls.length === 1 ? calls[0]?.id : undefined);
    (owner === undefined ? others : (byCall.get(owner) as TraceRecordSpan[])).push(span);
  }
  return { byCall, others };
};

/** The spans as a tree, each after its parent, siblings by when they started. */
export const rowsOf = (
  spans: readonly TraceRecordSpan[],
  logs: readonly TraceRecordLog[] = []
): { rows: SpanRow[]; totalMs: number } => {
  if (spans.length === 0) {
    return { rows: [], totalMs: 0 };
  }
  const first = Math.min(...spans.map((span) => span.startMs));
  const totalMs = Math.max(...spans.map((span) => span.startMs + span.durationMs)) - first;
  const sorted = [...spans].sort((a, b) => a.startMs - b.startMs);
  const ids = new Set(sorted.map((span) => span.spanId));
  const rows: SpanRow[] = [];
  const placed = new Set<TraceRecordSpan>();
  const place = (span: TraceRecordSpan, depth: number): void => {
    if (placed.has(span)) {
      return;
    }
    placed.add(span);
    rows.push({ span, depth, offsetMs: span.startMs - first, logs: logs.filter((log) => log.spanId === span.spanId) });
    for (const child of sorted.filter((each) => each.parentSpanId === span.spanId)) {
      place(child, depth + 1);
    }
  };
  for (const root of sorted.filter((span) => span.parentSpanId === undefined || !ids.has(span.parentSpanId))) {
    place(root, 0);
  }
  // Spans that name each other as parents have no root; they are still shown.
  sorted.forEach((span) => place(span, 0));
  return { rows, totalMs };
};

const listOf = (spans: readonly TraceRecordSpan[], logs: readonly TraceRecordLog[], note?: string): SpanList => ({
  ...rowsOf(spans, logs),
  errors: spans.filter((span) => span.status === "error").length,
  logs: [],
  note,
});

const whyNone = (record: TraceRecord): string => {
  if (record.status === "not-sampled") {
    return "No server spans: the trace was not sampled.";
  }
  if (record.status === "not-found") {
    return "No server spans: the backend did not have the trace when the wait ended.";
  }
  if (record.status === "error") {
    return `No server spans: the fetch failed${record.note ? ` (${record.note})` : ""}.`;
  }
  return "No server spans for this request.";
};

const missing = (record: TraceRecord): string | undefined => {
  const parts = [
    record.status === "partial" ? "Spans were still arriving when the fetch ended." : "",
    record.omitted?.spans ? `${record.omitted.spans} more spans of this trace were cut.` : "",
  ].filter(Boolean);
  return parts.length === 0 ? undefined : parts.join(" ");
};

const exchangesOf = (run: Run): Map<string, Call[]> => {
  const calls = new Map<string, Call[]>();
  for (const attachment of Object.values(run.attachments)) {
    if (attachment.mediaType !== HTTP_EXCHANGE_MEDIA_TYPE) {
      continue;
    }
    let trace: { traceId?: unknown; spanIds?: unknown } | undefined;
    try {
      trace = (JSON.parse(textOf(attachment)) as { trace?: typeof trace } | null)?.trace;
    } catch {
      continue;
    }
    if (typeof trace?.traceId !== "string") {
      continue;
    }
    const spanIds = Array.isArray(trace.spanIds) ? (trace.spanIds as string[]) : [];
    calls.set(trace.traceId, [...(calls.get(trace.traceId) ?? []), { id: attachment.id, spanIds }]);
  }
  return calls;
};

const views = new WeakMap<Run, TraceViews>();

const build = (run: Run): TraceViews => {
  const calls = new Map<string, SpanList>();
  const others = new Map<string, SpanList>();
  if (!run.traces && !run.tracesCapped) {
    return { calls, others };
  }
  const capped = new Set(run.tracesCapped);
  for (const [traceId, sent] of exchangesOf(run)) {
    const record = run.traces?.[traceId];
    if (!record) {
      if (capped.has(traceId)) {
        sent.forEach((call) => calls.set(call.id, listOf([], [], "No server spans: not fetched, over the cap on traces.")));
      }
      continue;
    }
    const assigned = assignSpans(record.spans, sent);
    const logs = record.logs ?? [];
    const shown = new Set(record.spans.map((span) => span.spanId));
    let loose = logs.filter((log) => log.spanId === undefined || !shown.has(log.spanId));
    for (const call of sent) {
      const spans = assigned.byCall.get(call.id) ?? [];
      const list = listOf(spans, logs, spans.length === 0 ? whyNone(record) : missing(record));
      if (spans.length > 0) {
        list.logs = loose;
        loose = [];
      }
      calls.set(call.id, list);
    }
    if (assigned.others.length > 0) {
      others.set(traceId, { ...listOf(assigned.others, logs), logs: loose });
    }
  }
  return { calls, others };
};

/** The run's spans by request, worked out once. */
export const traceViews = (run: Run): TraceViews => {
  let held = views.get(run);
  if (!held) {
    held = build(run);
    views.set(run, held);
  }
  return held;
};
