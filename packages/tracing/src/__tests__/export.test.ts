import { clearMaskNames, clearSecrets, registerMaskNames, registerSecrets } from "@autometa/env";
import { getEventEmitter, resetEventBus } from "@autometa/events";
import type { SimplePickle, SimplePickleStep } from "@autometa/gherkin";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { flushTracing, startRequestSpan } from "../recorder";
import { startRequestTrace } from "../request";
import { clearTracing, registerTracing, tracingSettings } from "../settings";
import { startStubBackend, type StubBackend, type StubSpan } from "./stub-backend";

const feature = { id: "f", name: "Orders", uri: "features/orders.feature", location: { line: 1, column: 1 }, tags: [] };

const stepOf = (id: string, text: string): SimplePickleStep =>
  ({ id, keyword: "When ", text, astNodeIds: [], type: "Action" }) as unknown as SimplePickleStep;

const pickleOf = (name: string): SimplePickle =>
  ({
    id: name,
    name,
    language: "en",
    steps: [],
    tags: ["@smoke"],
    uri: feature.uri,
    feature,
    scenario: { id: name, name },
  }) as unknown as SimplePickle;

/** One attempt as the executor reports it: the same scope object on every event of it. */
const attemptOf = (name: string) => {
  const attemptScope = {};
  const pickle = pickleOf(name);
  const base = { feature, scenario: pickle.scenario, pickle, attemptScope };
  const emitter = () => getEventEmitter();
  return {
    attemptScope,
    base,
    start: () => emitter().scenarioStarted(base),
    step: (step: SimplePickleStep) => emitter().stepStarted({ ...base, step }),
    stepDone: (step: SimplePickleStep, error?: unknown) =>
      emitter().stepCompleted({
        ...base,
        step,
        metadata: { index: 0, args: [], status: error === undefined ? "passed" : "failed", ...(error === undefined ? {} : { error }) },
      }),
    end: (status: "passed" | "failed" = "passed") => emitter().scenarioCompleted({ ...base, metadata: { status } }),
  };
};

/** A request as `@autometa/http` traces it, sent to the stub's service. */
const request = async (
  stub: StubBackend,
  scope: object | undefined,
  path = "/orders/7",
  template = "/orders/{id}",
  headers: Record<string, string> = {}
): Promise<void> => {
  const context = startRequestTrace({ enabled: undefined, scope, call: {}, headers, overrides: undefined });
  const end = context && startRequestSpan({ scope, context, method: "GET", url: () => `${stub.url}${path}`, template: () => template });
  const response = await fetch(`${stub.url}${path}`, { headers });
  await response.text();
  end?.({ status: response.status });
};

const featureDone = () => getEventEmitter().featureCompleted({ feature });

const byName = (stub: StubBackend, name: string): StubSpan => {
  const found = stub.spans.find((span) => span.name === name);
  expect(found, `no span "${name}" in ${stub.spans.map((span) => span.name).join(", ")}`).toBeDefined();
  return found as StubSpan;
};

describe("export", () => {
  let stub: StubBackend;

  beforeAll(async () => {
    stub = await startStubBackend();
  });
  afterAll(async () => {
    await stub.close();
  });
  beforeEach(async () => {
    // The stub service sends its own span a moment after it answers: one from the test before must not land in this one.
    await stub.settled();
    stub.spans.length = 0;
    stub.exports.length = 0;
    resetEventBus();
    clearSecrets();
    clearMaskNames();
  });
  afterEach(() => {
    clearTracing();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const on = (extra: Record<string, unknown> = {}) =>
    registerTracing({ export: { endpoint: `${stub.url}/v1/traces` }, ...extra }, { runId: "run1", environment: "staging" });

  it("nests the server's spans under the request, the step and the scenario", async () => {
    on();
    const attempt = attemptOf("Refund an order");
    const step = stepOf("s1", "I ask for the order");
    await attempt.start();
    await attempt.step(step);
    await request(stub, attempt.attemptScope);
    await attempt.stepDone(step);
    await attempt.end();
    await featureDone();
    await stub.settled();

    const scenario = byName(stub, "Refund an order");
    const stepSpan = byName(stub, "When I ask for the order");
    const call = byName(stub, "GET /orders/{id}");
    const server = byName(stub, "handle /orders/7");
    expect(scenario.parentSpanId).toBeUndefined();
    expect(stepSpan.parentSpanId).toBe(scenario.spanId);
    expect(call.parentSpanId).toBe(stepSpan.spanId);
    expect(server.parentSpanId).toBe(call.spanId);
    expect(new Set([scenario, stepSpan, call, server].map((span) => span.traceId)).size).toBe(1);
    expect(scenario).toMatchObject({
      kind: 1,
      service: "autometa",
      attributes: {
        "autometa.feature": "Orders",
        "autometa.feature.uri": "features/orders.feature",
        "autometa.tags": ["@smoke"],
        "autometa.environment": "staging",
        "autometa.run": "run1",
        "autometa.attempt": 0,
        "autometa.status": "passed",
      },
    });
    expect(call).toMatchObject({
      kind: 3,
      attributes: {
        "http.request.method": "GET",
        "http.response.status_code": 200,
        "url.template": "/orders/{id}",
        "server.address": "127.0.0.1",
      },
    });
  });

  it("keeps concurrent attempts apart", async () => {
    on();
    const first = attemptOf("first");
    const second = attemptOf("second");
    const one = stepOf("s1", "I order tea");
    const two = stepOf("s2", "I order coffee");
    await first.start();
    await second.start();
    await first.step(one);
    await second.step(two);
    await request(stub, second.attemptScope, "/coffee", "/coffee");
    await request(stub, first.attemptScope, "/tea", "/tea");
    await second.stepDone(two);
    await first.stepDone(one);
    await first.end();
    await second.end();
    await featureDone();

    expect(byName(stub, "GET /tea").parentSpanId).toBe(byName(stub, "When I order tea").spanId);
    expect(byName(stub, "GET /coffee").parentSpanId).toBe(byName(stub, "When I order coffee").spanId);
    expect(byName(stub, "GET /tea").traceId).toBe(byName(stub, "first").traceId);
    expect(byName(stub, "first").traceId).not.toBe(byName(stub, "second").traceId);
  });

  it("makes a request outside any scenario the root of its own trace", async () => {
    on();
    await request(stub, undefined);
    await featureDone();

    expect(byName(stub, "GET /orders/{id}").parentSpanId).toBeUndefined();
  });

  it("sends nothing for a trace that is not sampled", async () => {
    on({ sample: 0 });
    const attempt = attemptOf("quiet");
    await attempt.start();
    await request(stub, attempt.attemptScope);
    await attempt.end();
    await featureDone();

    expect(stub.exports).toHaveLength(0);
  });

  it("marks what failed, with a masked and capped message", async () => {
    registerSecrets({ CAFE_TOKEN: "s3cr3t-value" });
    registerMaskNames({ query: ["api_token"] });
    on();
    const attempt = attemptOf("broken s3cr3t-value");
    const step = stepOf("s1", "I use s3cr3t-value");
    class TillClosedError extends Error {
      override name = "TillClosedError";
    }
    const error = new TillClosedError(
      `closed: s3cr3t-value Bearer abcdefghijklmnop https://me:pw@cafe.test/a?sig=abc&api_token=xyz ${"x".repeat(600)}`
    );
    await attempt.start();
    await attempt.step(step);
    await attempt.stepDone(step, error);
    await attempt.end("failed");
    await featureDone();

    const failed = byName(stub, "When I use ‹CAFE_TOKEN›");
    expect(failed.status?.code).toBe(2);
    expect(failed.attributes["error.type"]).toBe("TillClosedError");
    expect(failed.status?.message).toHaveLength(500);
    for (const leaked of ["s3cr3t-value", "abcdefghijklmnop", "me:pw", "sig=abc", "api_token=xyz"]) {
      expect(JSON.stringify(stub.spans)).not.toContain(leaked);
    }
    expect(byName(stub, "broken ‹CAFE_TOKEN›").status?.code).toBe(2);
  });

  it("caps a name at 200 characters", async () => {
    on();
    const attempt = attemptOf("n".repeat(300));
    await attempt.start();
    await attempt.end();
    await featureDone();

    expect(stub.spans[0]?.name).toHaveLength(200);
  });

  it("leaves out a hook of Autometa's own that did nothing, and keeps one with a request or a failure", async () => {
    on();
    const attempt = attemptOf("tidying");
    const emitter = getEventEmitter();
    const hook = async (hookId: string, builtIn: boolean, run: () => Promise<void> = async () => undefined, error?: Error) => {
      const event = { ...attempt.base, hook: { kind: "afterScenario" as const, name: hookId } };
      await emitter.hookStarted({ ...event, metadata: { hookId, ...(builtIn ? { builtIn } : {}) } });
      await run();
      const outcome = error === undefined ? { status: "passed" as const } : { status: "failed" as const, error };
      await emitter.hookCompleted({ ...event, metadata: { hookId, ...(builtIn ? { builtIn } : {}), ...outcome } });
    };
    await attempt.start();
    await hook("idle", true);
    await hook("the suite's own", false);
    await hook("cleanup with a request", true, () => request(stub, attempt.attemptScope, "/orders/7", "/orders/{id}"));
    await hook("cleanup that failed", true, undefined, new Error("could not delete"));
    await attempt.end();
    await featureDone();

    const names = stub.spans.filter((span) => span.service === "autometa").map((span) => span.name);
    expect(names.sort()).toEqual(["GET /orders/{id}", "cleanup that failed", "cleanup with a request", "the suite's own", "tidying"]);
    expect(byName(stub, "GET /orders/{id}").parentSpanId).toBe(byName(stub, "cleanup with a request").spanId);
  });

  it("closes a step that never completed, when its scenario ends", async () => {
    on();
    const attempt = attemptOf("timed out");
    await attempt.start();
    await attempt.step(stepOf("s1", "I wait for ever"));
    await attempt.end("failed");
    await featureDone();

    expect(byName(stub, "When I wait for ever").status?.code).toBe(2);
  });

  it("exports no request span for a traceparent the suite set itself", async () => {
    on();
    const attempt = attemptOf("own header");
    await attempt.start();
    await request(stub, attempt.attemptScope, "/own", "/own", { traceparent: `00-${"a".repeat(32)}-${"b".repeat(16)}-01` });
    await attempt.end();
    await featureDone();

    expect(stub.spans.filter((span) => span.service === "autometa").map((span) => span.name)).toEqual(["own header"]);
  });

  it("turns propagation on unless the config says not to", () => {
    on();
    expect(tracingSettings().propagate).toBe(true);
    on({ propagate: false });
    expect(tracingSettings().propagate).toBe(false);
  });

  it.each([
    ["OTEL_EXPORTER_OTLP_ENDPOINT", (url: string) => url],
    ["OTEL_EXPORTER_OTLP_ENDPOINT", (url: string) => `${url}/`],
    ["OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", (url: string) => `${url}/v1/traces`],
  ])("export: true takes %s", async (variable, endpoint) => {
    vi.stubEnv(variable, endpoint(stub.url));
    vi.stubEnv("OTEL_EXPORTER_OTLP_HEADERS", "authorization=Basic%20abc, x-team=orders");
    vi.stubEnv("OTEL_SERVICE_NAME", "cafe-suite");
    registerTracing({ export: true });
    const attempt = attemptOf("from the environment");
    await attempt.start();
    await attempt.end();
    await featureDone();

    expect(byName(stub, "from the environment").service).toBe("cafe-suite");
    expect(stub.exports[0]).toMatchObject({ authorization: "Basic abc", "x-team": "orders" });
  });

  it("takes the config's endpoint and headers before the environment's", async () => {
    vi.stubEnv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://127.0.0.1:1");
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_HEADERS", "x-team=env,x-keep=1");
    registerTracing({ export: { endpoint: `${stub.url}/v1/traces`, headers: { "x-team": "config" } } });
    const attempt = attemptOf("configured");
    await attempt.start();
    await attempt.end();
    await featureDone();

    expect(stub.exports[0]).toMatchObject({ "x-team": "config", "x-keep": "1" });
  });

  it("merges the variables for spans alone over the general ones", async () => {
    vi.stubEnv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://127.0.0.1:1");
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", `${stub.url}/v1/traces`);
    vi.stubEnv("OTEL_EXPORTER_OTLP_HEADERS", "x-team=all,x-keep=1");
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_HEADERS", "x-team=spans");
    registerTracing({ export: true });
    const attempt = attemptOf("both set");
    await attempt.start();
    await attempt.end();
    await featureDone();

    expect(stub.exports[0]).toMatchObject({ "x-team": "spans", "x-keep": "1" });
  });

  it("warns once about a credential written in the config's headers", () => {
    const warned = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
    const config = { export: { headers: { "x-team": "orders", Authorization: "Basic abc", "x-api-key": "k-123" } } };
    registerTracing(config);
    registerTracing(config);

    expect(warned).toHaveBeenCalledTimes(1);
    const [message, options] = warned.mock.calls[0] as unknown as [string, { code: string }];
    expect(options.code).toBe("AM4602");
    expect(message).toContain("Authorization, x-api-key");
    expect(message).not.toMatch(/Basic|k-123|x-team/);
  });

  it("does not warn about other headers, or where another process has", () => {
    const warned = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
    registerTracing({ export: { headers: { "x-team": "orders" } } });
    registerTracing({ export: { headers: { authorization: "Basic abc" } } }, { warnings: false });

    expect(warned).not.toHaveBeenCalled();
  });

  it("never fails a run: a backend that is down is one warning, with no header in it", async () => {
    vi.stubEnv("OTEL_EXPORTER_OTLP_HEADERS", "authorization=Basic%20abc");
    const warned = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
    registerTracing({ export: { endpoint: "http://user:pw@127.0.0.1:1/v1/traces?k=v" } });
    for (const name of ["one", "two"]) {
      const attempt = attemptOf(name);
      await attempt.start();
      await attempt.end();
      await expect(featureDone()).resolves.toBeUndefined();
    }

    expect(warned).toHaveBeenCalledTimes(1);
    const [message, options] = warned.mock.calls[0] as unknown as [string, { code: string }];
    expect(options.code).toBe("AM4601");
    expect(message).toContain("http://127.0.0.1:1/v1/traces");
    expect(message).toMatch(/\b1 span\b/);
    expect(message).not.toMatch(/Basic|user:pw|k=v/);
  });

  it("sends what is queued when asked to flush, without a feature ending", async () => {
    on();
    await request(stub, undefined, "/late", "/late");
    await flushTracing();

    expect(byName(stub, "GET /late")).toBeDefined();
  });

  it("stops listening when the config no longer exports", async () => {
    on();
    registerTracing(undefined);
    const attempt = attemptOf("off");
    await attempt.start();
    await attempt.end();
    await featureDone();

    expect(stub.spans).toHaveLength(0);
  });
});
