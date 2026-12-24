/**
 * What of a server's spans is kept: attributes are allow-listed, every string is masked by the run's rules, and the
 * whole is capped. A provider's answer is never stored or printed.
 */
import { registeredMaskNames } from "@autometa/env";
import { MESSAGE_LIMIT, maskText, NAME_LIMIT } from "@autometa/tracing/internal";

import type { TraceLog, TraceSpan } from "./types";

/** The attributes a record keeps. `tracing.attributes` in the config adds to them. */
export const KEPT_ATTRIBUTES: readonly string[] = [
  "http.request.method",
  "http.response.status_code",
  "http.route",
  "server.address",
  "error.type",
  "exception.type",
  "db.system",
  "db.system.name",
  "db.operation",
  "db.operation.name",
  "db.collection.name",
  "db.namespace",
  "rpc.system",
  "rpc.system.name",
  "rpc.service",
  "rpc.method",
  "rpc.grpc.status_code",
  "messaging.system",
  "messaging.destination.name",
  "messaging.operation.type",
  "http.method",
  "http.status_code",
];

export const MAX_ATTRIBUTES = 32;
export const MAX_LOGS = 50;

const SPAN_ID = /^[0-9a-f]{16}$/;
const WARNING = /^(warn|warning|error|err|fatal|critical|alert|emergency)/i;

/** Whether a span is one the run exported itself: the report already shows the test's side. */
export const isOwnSpan = (span: TraceSpan): boolean => span.attributes["autometa.run"] !== undefined;

/** An attribute that holds a header or a query parameter, such as `http.request.header.x-api-key`. */
const CARRIES = /\.(header|query)\.([^.]+)$/i;

const ALWAYS_MASKED_HEADERS = ["authorization", "proxy-authorization", "cookie", "set-cookie"];

/** Whether `reporting.mask`, or the header itself, says an attribute's value is not to be shown. */
const isMaskedName = (attribute: string): boolean => {
  const [, kind, name] = CARRIES.exec(attribute) ?? [];
  if (kind === undefined || name === undefined) {
    return false;
  }
  const names = registeredMaskNames();
  const masked = kind.toLowerCase() === "header" ? [...ALWAYS_MASKED_HEADERS, ...names.headers] : names.query;
  return masked.some((each) => each.toLowerCase() === name.toLowerCase());
};

const attributesKept = (span: TraceSpan, names: readonly string[]): Record<string, string | number | boolean> => {
  const kept: Record<string, string | number | boolean> = {};
  for (const name of names) {
    const value = span.attributes[name];
    if (value === undefined || Object.keys(kept).length >= MAX_ATTRIBUTES) {
      continue;
    }
    kept[name] = isMaskedName(name) ? "‹masked›" : typeof value === "string" ? maskText(value) : value;
  }
  return kept;
};

const clean = (span: TraceSpan, names: readonly string[]): TraceSpan => ({
  spanId: span.spanId,
  ...(span.parentSpanId !== undefined && SPAN_ID.test(span.parentSpanId) ? { parentSpanId: span.parentSpanId } : {}),
  name: maskText(span.name, NAME_LIMIT),
  ...(span.service === undefined ? {} : { service: maskText(span.service) }),
  ...(span.kind === undefined ? {} : { kind: span.kind }),
  startMs: span.startMs,
  durationMs: span.durationMs,
  status: span.status,
  ...(span.statusMessage === undefined ? {} : { statusMessage: maskText(span.statusMessage) }),
  attributes: attributesKept(span, names),
});

const byStart = (a: TraceSpan, b: TraceSpan): number => a.startMs - b.startMs;

/** At most `max` spans: the failed ones and what they hang from first, then by start time, so the tree stays one. */
const capped = (spans: readonly TraceSpan[], max: number): TraceSpan[] => {
  if (spans.length <= max) {
    return [...spans];
  }
  const byId = new Map(spans.map((span) => [span.spanId, span]));
  const kept = new Set<TraceSpan>();
  for (const failed of spans.filter((span) => span.status === "error").sort(byStart)) {
    const chain: TraceSpan[] = [];
    for (let at: TraceSpan | undefined = failed; at && !chain.includes(at); at = byId.get(at.parentSpanId ?? "")) {
      if (!kept.has(at)) {
        chain.push(at);
      }
    }
    if (kept.size + chain.length <= max) {
      chain.forEach((span) => kept.add(span));
    }
  }
  for (const span of [...spans].sort(byStart)) {
    if (kept.size < max) {
      kept.add(span);
    }
  }
  return [...kept];
};

export interface KeptSpans {
  readonly spans: TraceSpan[];
  readonly omitted: number;
}

export const keptSpans = (
  spans: readonly TraceSpan[],
  options: { readonly attributes: readonly string[]; readonly maxSpans: number }
): KeptSpans => {
  const theirs = spans.filter((span) => SPAN_ID.test(span.spanId));
  const names = [...new Set([...KEPT_ATTRIBUTES, ...options.attributes])];
  const kept = capped(theirs, options.maxSpans)
    .sort(byStart)
    .map((span) => clean(span, names));
  return { spans: kept, omitted: theirs.length - kept.length };
};

/** Warnings and worse, capped and masked. A log line is free text that no allow-list protects, so logs are asked for. */
export const keptLogs = (logs: readonly TraceLog[]): { readonly logs: TraceLog[]; readonly omitted: number } => {
  const serious = logs.filter((log) => WARNING.test(log.severity ?? ""));
  const kept = serious.slice(0, MAX_LOGS).map((log) => ({
    timeMs: log.timeMs,
    ...(log.severity === undefined ? {} : { severity: log.severity }),
    message: maskText(log.message, MESSAGE_LIMIT),
    ...(log.service === undefined ? {} : { service: maskText(log.service) }),
    ...(log.spanId === undefined ? {} : { spanId: log.spanId }),
  }));
  return { logs: kept, omitted: serious.length - kept.length };
};
