import { traceFor } from "./attempt";
import { tracingSettings } from "./settings";
import { appendBaggage, formatTraceparent, newSpanId, parseTraceparent, type TraceContext } from "./w3c";

/** What a client knows of a request it is about to send. */
export interface RequestTraceInput {
  /** The client's own setting. `undefined` follows the config. */
  readonly enabled: boolean | undefined;
  /** The attempt of the scenario the call is part of. Outside one, the call has a trace of its own. */
  readonly scope: object | undefined;
  /** One object for all the attempts of one call. */
  readonly call: object;
  /** The request's headers. Trace headers are added to it. */
  readonly headers: Record<string, string>;
  /** The call's own `headers` option, which a transport merges over the request's: `null` or `undefined` removes one. */
  readonly overrides: unknown;
  /** The scenario the call is part of, for baggage. */
  readonly scenario?: { readonly name: string; readonly uri?: string };
}

/** The contexts Autometa made, apart from those it read from a `traceparent` the suite set. */
const made = new WeakSet<TraceContext>();

/** Whether `context` is one `startRequestTrace` made, so its span is Autometa's to export. */
export const isAutometaContext = (context: TraceContext): boolean => made.has(context);

const keyOf = (headers: Readonly<Record<string, unknown>>, name: string): string | undefined =>
  Object.keys(headers).find((key) => key.toLowerCase() === name);

/** The value a header will have when sent, and whether the call's own option says so. */
const sentHeader = (
  headers: Readonly<Record<string, string>>,
  overrides: unknown,
  name: string
): { readonly value: string | undefined; readonly overridden: boolean } => {
  if (overrides !== null && typeof overrides === "object") {
    const key = keyOf(overrides as Record<string, unknown>, name);
    if (key !== undefined) {
      const value = (overrides as Record<string, unknown>)[key];
      return { value: value === undefined || value === null ? undefined : String(value), overridden: true };
    }
  }
  const key = keyOf(headers, name);
  return { value: key === undefined ? undefined : headers[key], overridden: false };
};

/**
 * The `traceparent` a request will be sent with, from its headers and the call's own `headers` option, or `undefined`
 * for none. A client reads it once every plugin and hook has run, so that what it records is what the server gets.
 */
export function sentTraceparent(headers: Readonly<Record<string, string>>, overrides: unknown): string | undefined {
  return sentHeader(headers, overrides, "traceparent").value?.trim();
}

/**
 * Adds `traceparent` (and `baggage`, when the config asks) to a request that is to be traced, and says where it is in
 * its trace. `undefined` when it is not traced. A `traceparent` the suite put on the request or the call is left as it
 * is, and its ids are the ones reported.
 */
export function startRequestTrace(input: RequestTraceInput): TraceContext | undefined {
  const settings = tracingSettings();
  if (!(input.enabled ?? settings.propagate)) {
    return undefined;
  }
  const own = sentHeader(input.headers, input.overrides, "traceparent");
  if (own.overridden || own.value !== undefined) {
    return own.value === undefined ? undefined : parseTraceparent(own.value);
  }
  const trace = traceFor(input.scope ?? input.call, settings.sample);
  const context = { traceId: trace.traceId, spanId: newSpanId(), sampled: trace.sampled };
  input.headers["traceparent"] = formatTraceparent(context);
  if (settings.baggage && input.scenario) {
    const key = keyOf(input.headers, "baggage") ?? "baggage";
    const { uri, name } = input.scenario;
    const header = appendBaggage(input.headers[key], {
      ...(settings.runId === undefined ? {} : { "autometa.run": settings.runId }),
      "autometa.scenario": uri === undefined ? name : `${uri}#${name}`,
    });
    if (header !== undefined) {
      input.headers[key] = header;
    }
  }
  made.add(context);
  return context;
}
