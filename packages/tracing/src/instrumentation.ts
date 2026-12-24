/**
 * One rule when the suite's process is instrumented too: while Autometa traces a request, Autometa's `traceparent` is the
 * one sent. Node's `fetch` is `undici`, and an instrumentation such as `@opentelemetry/instrumentation-undici` appends its
 * own `traceparent` on the `undici:request:create` diagnostics channel without looking for one that is there. A server
 * joins two such headers into a value it cannot read, so both traces are lost. This subscriber runs after it and takes
 * the other one out, with the `tracestate` that was appended with it.
 *
 * It acts only on a request that carries a `traceparent` Autometa is sending, and is subscribed only while one is in
 * flight. A transport that does not go through `undici` (one over `node:http`) is not covered.
 */
import { subscribe, unsubscribe } from "node:diagnostics_channel";

const CHANNEL = "undici:request:create";

/** The values being sent now, each with how many requests carry it. */
const inFlight = new Map<string, number>();

/** `request.headers` in undici 6 and later: names and values, in turn. */
const keepOurs = (message: unknown): void => {
  const headers = (message as { request?: { headers?: unknown } } | undefined)?.request?.headers;
  if (!Array.isArray(headers)) {
    return;
  }
  const named = (at: number): string => String(headers[at]).toLowerCase();
  let ours = false;
  const others: number[] = [];
  for (let at = 0; at < headers.length; at += 2) {
    if (named(at) === "traceparent") {
      if (inFlight.has(String(headers[at + 1]))) {
        ours = true;
      } else {
        others.push(at);
      }
    }
  }
  const first = others[0];
  if (!ours || first === undefined) {
    return;
  }
  // An instrumentation appends its state after its traceparent; a state the suite set comes with the request, before it.
  for (let at = headers.length - 2; at >= first; at -= 2) {
    if (named(at) === "tracestate" || others.includes(at)) {
      headers.splice(at, 2);
    }
  }
};

/**
 * Keeps `traceparent` the only one of its request while it is being sent. Call the returned function when the request has
 * been sent or has failed.
 */
export function keepTraceparent(traceparent: string): () => void {
  inFlight.set(traceparent, (inFlight.get(traceparent) ?? 0) + 1);
  // Subscribers run in the order they subscribed: subscribing again puts this one after an instrumentation set up since.
  unsubscribe(CHANNEL, keepOurs);
  subscribe(CHANNEL, keepOurs);
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    const left = (inFlight.get(traceparent) ?? 1) - 1;
    if (left > 0) {
      inFlight.set(traceparent, left);
    } else {
      inFlight.delete(traceparent);
    }
    if (inFlight.size === 0) {
      unsubscribe(CHANNEL, keepOurs);
    }
  };
}
