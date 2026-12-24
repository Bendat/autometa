/**
 * The built-in source: an HTTP `GET` of one trace from a backend that answers in OTLP JSON, such as Jaeger's
 * `/api/v3/traces/{traceId}`.
 */
import { TraceSourceError, type TraceSource, type TraceSpan } from "./types";

export interface OtlpSourceOptions {
  /** The address of one trace, holding `{traceId}`. */
  readonly url: string;
  /**
   * Headers sent with every request.
   *
   * Default: none.
   */
  readonly headers?: Readonly<Record<string, string>> | undefined;
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const listOf = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isObject) : []);
const textOf = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

const KINDS = [undefined, "internal", "server", "client", "producer", "consumer"] as const;
const STATUSES = ["unset", "ok", "error"] as const;

/** A span or trace id as hex: OTLP JSON writes hex, and protobuf's JSON mapping, which some backends use, base64. */
const idOf = (value: unknown, length: number): string | undefined => {
  const text = textOf(value);
  if (text === undefined) {
    return undefined;
  }
  const lower = text.toLowerCase();
  if (lower.length === length && /^[0-9a-f]+$/.test(lower)) {
    return lower;
  }
  const decoded = Buffer.from(text, "base64").toString("hex");
  return decoded.length === length ? decoded : undefined;
};

const valueOf = (value: unknown): string | number | boolean | undefined => {
  if (!isObject(value)) {
    return undefined;
  }
  if (typeof value["stringValue"] === "string") {
    return value["stringValue"];
  }
  if (typeof value["boolValue"] === "boolean") {
    return value["boolValue"];
  }
  const number = value["intValue"] ?? value["doubleValue"];
  if (number !== undefined) {
    return Number(number);
  }
  const array = value["arrayValue"];
  return isObject(array) ? JSON.stringify(listOf(array["values"]).map(valueOf)) : undefined;
};

const attributesOf = (pairs: unknown): Record<string, string | number | boolean> => {
  const attributes: Record<string, string | number | boolean> = {};
  for (const pair of listOf(pairs)) {
    const key = textOf(pair["key"]);
    const value = valueOf(pair["value"]);
    if (key !== undefined && value !== undefined) {
      attributes[key] = value;
    }
  }
  return attributes;
};

/** An enum written as its number or its name (`SPAN_KIND_SERVER`). */
const enumOf = <T>(value: unknown, names: readonly T[], prefix: string): T | undefined => {
  if (typeof value === "number") {
    return names[value];
  }
  const name = textOf(value)?.replace(prefix, "").toLowerCase();
  return names.find((each) => each === name);
};

const spanOf = (span: Json, service: string | undefined): TraceSpan | undefined => {
  const spanId = idOf(span["spanId"], 16);
  if (spanId === undefined) {
    return undefined;
  }
  const parentSpanId = idOf(span["parentSpanId"], 16);
  const kind = enumOf(span["kind"], KINDS, "SPAN_KIND_");
  const status = isObject(span["status"]) ? span["status"] : {};
  const statusMessage = textOf(status["message"]);
  const startMs = Number(span["startTimeUnixNano"] ?? 0) / 1e6;
  const endMs = Number(span["endTimeUnixNano"] ?? 0) / 1e6;
  return {
    spanId,
    ...(parentSpanId === undefined ? {} : { parentSpanId }),
    name: textOf(span["name"]) ?? "",
    ...(service === undefined ? {} : { service }),
    ...(kind === undefined ? {} : { kind }),
    startMs,
    durationMs: Math.max(0, endMs - startMs),
    status: enumOf(status["code"], STATUSES, "STATUS_CODE_") ?? "unset",
    ...(statusMessage === undefined ? {} : { statusMessage }),
    attributes: attributesOf(span["attributes"]),
  };
};

/**
 * The spans of one trace in an OTLP JSON answer: `resourceSpans` or `batches`, at the top level or under `result` or
 * `trace`.
 */
export const spansOfOtlp = (body: unknown, traceId: string): TraceSpan[] => {
  const top = isObject(body) ? body : {};
  const root = isObject(top["result"]) ? top["result"] : isObject(top["trace"]) ? top["trace"] : top;
  const spans: TraceSpan[] = [];
  for (const resource of listOf(root["resourceSpans"] ?? root["batches"])) {
    const about = isObject(resource["resource"]) ? resource["resource"] : {};
    const service = textOf(attributesOf(about["attributes"])["service.name"]);
    for (const scope of listOf(resource["scopeSpans"] ?? resource["instrumentationLibrarySpans"])) {
      for (const entry of listOf(scope["spans"])) {
        const span = idOf(entry["traceId"], 32);
        const read = span === undefined || span === traceId ? spanOf(entry, service) : undefined;
        if (read) {
          spans.push(read);
        }
      }
    }
  }
  return spans;
};

/** The source `tracing.source.otlp` in the config describes. */
export const otlpSource = (options: OtlpSourceOptions): TraceSource => ({
  name: "otlp",
  async fetch(traceId, query) {
    const url = options.url.split("{traceId}").join(traceId);
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { accept: "application/json", ...options.headers },
        signal: query.signal,
      });
    } catch (error) {
      const cause = (error as { cause?: unknown }).cause;
      throw new TraceSourceError(cause instanceof Error ? cause.message : (error as Error).message);
    }
    if (response.status === 404) {
      await response.text();
      return undefined;
    }
    if (!response.ok) {
      await response.text();
      // Refused credentials: no other trace would fare better.
      throw new TraceSourceError(`the backend answered ${response.status}`, {
        fatal: response.status === 401 || response.status === 403,
      });
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new TraceSourceError("the backend's answer is not JSON");
    }
    const spans = spansOfOtlp(body, traceId);
    return spans.length === 0 ? undefined : { spans };
  },
});
