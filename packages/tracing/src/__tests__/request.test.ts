import { afterEach, describe, expect, it } from "vitest";

import { clearTracing, registerTracing, sentTraceparent, startRequestTrace, tracingSettings } from "../index";

const TRACE = "4bf92f3577b34da6a3ce929d0e0e4736";
const SPAN = "00f067aa0ba902b7";
const theirs = `00-${TRACE}-${SPAN}-01`;

afterEach(clearTracing);

const start = (over: Partial<Parameters<typeof startRequestTrace>[0]> = {}) => {
  const headers: Record<string, string> = {};
  const trace = startRequestTrace({ enabled: undefined, scope: undefined, call: {}, headers, overrides: undefined, ...over });
  return { trace, headers: over.headers ?? headers };
};

describe("settings", () => {
  it("are off until registered, and replaced by the next registration", () => {
    expect(tracingSettings()).toEqual({ propagate: false, sample: 1, baggage: false });
    registerTracing({ propagate: true, sample: 0.5, baggage: true }, { runId: "run0000001" });
    expect(tracingSettings()).toEqual({ propagate: true, sample: 0.5, baggage: true, runId: "run0000001" });
    registerTracing(undefined);
    expect(tracingSettings()).toEqual({ propagate: false, sample: 1, baggage: false });
  });
});

describe("startRequestTrace", () => {
  it("adds nothing when tracing is off", () => {
    const { trace, headers } = start();
    expect(trace).toBeUndefined();
    expect(headers).toEqual({});
  });

  it("adds a traceparent when the config says so, and not for a client that says no", () => {
    registerTracing({ propagate: true });
    const { trace, headers } = start();
    expect(headers["traceparent"]).toBe(`00-${trace?.traceId}-${trace?.spanId}-01`);
    expect(start({ enabled: false }).headers).toEqual({});
  });

  it("adds one for a client that says yes, whatever the config says", () => {
    expect(start({ enabled: true }).headers["traceparent"]).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  });

  it("keeps one trace for a scope, with a span id of its own for each request", () => {
    const scope = {};
    const one = start({ enabled: true, scope }).trace;
    const two = start({ enabled: true, scope }).trace;
    expect(two?.traceId).toBe(one?.traceId);
    expect(two?.spanId).not.toBe(one?.spanId);
  });

  it("without a scope, keeps one trace for the attempts of one call", () => {
    const call = {};
    const one = start({ enabled: true, call }).trace;
    expect(start({ enabled: true, call }).trace?.traceId).toBe(one?.traceId);
    expect(start({ enabled: true }).trace?.traceId).not.toBe(one?.traceId);
  });

  it("sends a traceparent the suite set, and reports its ids", () => {
    const { trace, headers } = start({ enabled: true, headers: { TraceParent: theirs } });
    expect(headers).toEqual({ TraceParent: theirs });
    expect(trace).toEqual({ traceId: TRACE, spanId: SPAN, sampled: true });
    const perCall = start({ enabled: true, overrides: { traceparent: theirs } });
    expect(perCall.headers).toEqual({});
    expect(perCall.trace?.traceId).toBe(TRACE);
  });

  it("sends none when the call takes the header out", () => {
    const { trace, headers } = start({ enabled: true, overrides: { Traceparent: null } });
    expect(trace).toBeUndefined();
    expect(headers).toEqual({});
  });

  it("adds baggage only when the config asks, and only inside a scenario", () => {
    registerTracing({ propagate: true, baggage: true }, { runId: "run0000001" });
    const scenario = { name: "Order a drink", uri: "features/orders.feature" };
    expect(start({ scenario }).headers["baggage"]).toBe(
      "autometa.run=run0000001,autometa.scenario=features%2Forders.feature%23Order%20a%20drink"
    );
    expect(start({ scenario, headers: { Baggage: "tenant=7" } }).headers).toMatchObject({
      Baggage: expect.stringContaining("tenant=7,autometa.run="),
    });
    expect(start({}).headers["baggage"]).toBeUndefined();
  });

  it("reads back what is on the request when it is sent", () => {
    expect(sentTraceparent({ Traceparent: ` ${theirs} ` }, undefined)).toBe(theirs);
    expect(sentTraceparent({ traceparent: theirs }, { traceparent: undefined })).toBeUndefined();
    expect(sentTraceparent({ traceparent: theirs }, { TraceParent: "other" })).toBe("other");
    expect(sentTraceparent({}, undefined)).toBeUndefined();
  });
});
