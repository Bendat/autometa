import { describe, expect, it } from "vitest";

import { appendBaggage, formatTraceparent, newSpanId, newTraceId, parseTraceparent, traceFor } from "../index";

const TRACE = "4bf92f3577b34da6a3ce929d0e0e4736";
const SPAN = "00f067aa0ba902b7";

describe("traceparent", () => {
  it("writes version 00 with the sampled flag", () => {
    expect(formatTraceparent({ traceId: TRACE, spanId: SPAN, sampled: true })).toBe(`00-${TRACE}-${SPAN}-01`);
    expect(formatTraceparent({ traceId: TRACE, spanId: SPAN, sampled: false })).toBe(`00-${TRACE}-${SPAN}-00`);
  });

  it("reads what it wrote, and a later version that starts the same way", () => {
    expect(parseTraceparent(` 00-${TRACE}-${SPAN}-01 `)).toEqual({ traceId: TRACE, spanId: SPAN, sampled: true });
    expect(parseTraceparent(`00-${TRACE}-${SPAN}-02`)).toEqual({ traceId: TRACE, spanId: SPAN, sampled: false });
    expect(parseTraceparent(`01-${TRACE}-${SPAN}-03-more`)).toEqual({ traceId: TRACE, spanId: SPAN, sampled: true });
  });

  it.each([
    ["", "empty"],
    [`ff-${TRACE}-${SPAN}-01`, "version ff"],
    [`00-${"0".repeat(32)}-${SPAN}-01`, "a zero trace id"],
    [`00-${TRACE}-${"0".repeat(16)}-01`, "a zero span id"],
    [`00-${TRACE.toUpperCase()}-${SPAN}-01`, "upper case"],
    [`00-${TRACE}-${SPAN}-01-more`, "more fields on version 00"],
    [`00-${TRACE}-${SPAN}-01, 00-${TRACE}-${SPAN}-01`, "two joined headers"],
  ])("refuses %s (%s)", (value) => {
    expect(parseTraceparent(value)).toBeUndefined();
  });

  it("makes ids of the W3C sizes that differ", () => {
    expect(newTraceId()).toMatch(/^[0-9a-f]{32}$/);
    expect(newSpanId()).toMatch(/^[0-9a-f]{16}$/);
    expect(newTraceId()).not.toBe(newTraceId());
  });
});

describe("baggage", () => {
  it("adds members, percent-encoded", () => {
    expect(appendBaggage(undefined, { "autometa.run": "abc12345", "autometa.scenario": "f.feature#Pay, now; ok" })).toBe(
      "autometa.run=abc12345,autometa.scenario=f.feature%23Pay%2C%20now%3B%20ok"
    );
  });

  it("keeps what is there and does not add a key twice", () => {
    expect(appendBaggage("tenant=7, autometa.run=theirs", { "autometa.run": "mine", "autometa.scenario": "a" })).toBe(
      "tenant=7, autometa.run=theirs,autometa.scenario=a"
    );
  });

  it("leaves out what would pass the W3C limits", () => {
    const full = Array.from({ length: 64 }, (_, at) => `k${at}=1`).join(",");
    expect(appendBaggage(full, { "autometa.run": "abc" })).toBe(full);
    const long = `k=${"x".repeat(8185)}`;
    expect(appendBaggage(long, { "autometa.run": "abc" })).toBe(long);
    expect(appendBaggage(undefined, { "autometa.scenario": "x".repeat(9000) })).toBeUndefined();
  });
});

describe("the trace of an attempt", () => {
  it("is one for the scope, and another for another scope", () => {
    const attempt = {};
    const first = traceFor(attempt, 1);
    expect(traceFor(attempt, 1)).toEqual(first);
    expect(traceFor({}, 1).traceId).not.toBe(first.traceId);
    expect(first.sampled).toBe(true);
  });

  it("is sampled or not once, by the ratio", () => {
    const attempt = {};
    expect(traceFor(attempt, 0).sampled).toBe(false);
    expect(traceFor(attempt, 1).sampled).toBe(false);
  });
});
