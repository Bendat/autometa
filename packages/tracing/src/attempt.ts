import { sharedState } from "@autometa/errors";

import { newTraceId } from "./w3c";

/** The trace a scope's requests belong to. */
export interface ScopeTrace {
  readonly traceId: string;
  readonly sampled: boolean;
}

/**
 * Shared state (D-114), keyed by the scope's own object (the attempt of a scenario), so two copies of a package give one
 * scenario one trace, and a `WeakMap` frees it with the attempt.
 */
const traces = sharedState<WeakMap<object, ScopeTrace>>("@autometa/tracing/scopes", 1, "@autometa/tracing");

/**
 * The trace of `scope`: made on the first call, the same ever after, and sampled or not once, by `sample` (0 to 1).
 * Everything that traces one attempt of a scenario asks here, so they agree on its id.
 */
export function traceFor(scope: object, sample: number): ScopeTrace {
  const known = traces.getOrCreate(() => new WeakMap());
  let trace = known.get(scope);
  if (!trace) {
    trace = Object.freeze({ traceId: newTraceId(), sampled: sample >= 1 || (sample > 0 && Math.random() < sample) });
    known.set(scope, trace);
  }
  return trace;
}
