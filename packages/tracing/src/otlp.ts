/**
 * Spans as OTLP/HTTP JSON (`POST /v1/traces`), written by hand: ids are hex text, times are nanoseconds as text, and
 * 64-bit integers are text.
 */

/** A span's kind, as OTLP numbers them. */
export const SpanKind = { internal: 1, client: 3 } as const;

export type SpanAttributes = Record<string, string | number | readonly string[]>;

/** A finished span, masked and capped. */
export interface Span {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly name: string;
  readonly kind: number;
  /** Milliseconds since the epoch. */
  readonly startMs: number;
  readonly endMs: number;
  readonly attributes: SpanAttributes;
  /** Present when what the span is of failed. */
  readonly error?: { readonly message?: string };
}

const STATUS_ERROR = 2;

const nanos = (ms: number): string => `${Math.round(ms)}000000`;

const valueOf = (value: string | number | readonly string[]): unknown => {
  if (typeof value === "string") {
    return { stringValue: value };
  }
  if (typeof value === "number") {
    return { intValue: String(value) };
  }
  return { arrayValue: { values: value.map((entry) => ({ stringValue: entry })) } };
};

const keyValues = (attributes: SpanAttributes): unknown[] =>
  Object.entries(attributes).map(([key, value]) => ({ key, value: valueOf(value) }));

const encodeSpan = (span: Span): unknown => ({
  traceId: span.traceId,
  spanId: span.spanId,
  ...(span.parentSpanId === undefined ? {} : { parentSpanId: span.parentSpanId }),
  name: span.name,
  kind: span.kind,
  startTimeUnixNano: nanos(span.startMs),
  endTimeUnixNano: nanos(Math.max(span.startMs, span.endMs)),
  attributes: keyValues(span.attributes),
  ...(span.error === undefined
    ? {}
    : { status: { code: STATUS_ERROR, ...(span.error.message === undefined ? {} : { message: span.error.message }) } }),
});

/** The body of one export: every span under one resource. */
export const encodeTraces = (spans: readonly Span[], resource: SpanAttributes): string =>
  JSON.stringify({
    resourceSpans: [
      {
        resource: { attributes: keyValues(resource) },
        scopeSpans: [{ scope: { name: "@autometa/tracing" }, spans: spans.map(encodeSpan) }],
      },
    ],
  });
