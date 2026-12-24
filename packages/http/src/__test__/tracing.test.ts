/**
 * Trace context on the client: the headers each request carries and what the ledger records of them. The run is stood in
 * for the way the other ledger tests do it, with the executor's `attempt` on the attachment context.
 */
import { AsyncLocalStorage } from "node:async_hooks";

import { sharedState } from "@autometa/errors";
import { validateRecord } from "@autometa/messages/testing";
import { clearTracing, flushTracing, registerTracing } from "@autometa/tracing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HTTP } from "../http";
import type { HTTPRequest } from "../http-request";
import { ledgerPlugin, scenarioExchanges } from "../ledger/ledger";
import { HTTP_EXCHANGE_STRICT_SCHEMA, type HttpExchangeRecord } from "../ledger/record";
import type { HTTPExchangeInfo, HTTPSettledContext } from "../plugins";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../types";

interface FakeContext {
  readonly pickle: { id: string; name: string; uri: string };
  readonly attempt: object;
  readonly step: { id: string; keyword: string; text: string };
}

const attachApi = sharedState<unknown>("@autometa/executor/attach-api", 1, "@autometa/http");
const storage = new AsyncLocalStorage<FakeContext>();
let records: HttpExchangeRecord[] = [];
let sent: Array<Record<string, string>> = [];

beforeEach(() => {
  records = [];
  sent = [];
  attachApi.set({
    tryGetAttachmentContext: () => storage.getStore(),
    attach: async (body: string) => {
      records.push(JSON.parse(body) as HttpExchangeRecord);
    },
  });
});

afterEach(() => {
  attachApi.clear();
  clearTracing();
  vi.unstubAllGlobals();
});

/** Runs `run` as a step of a new attempt of a scenario. */
const attempt = <T>(run: () => Promise<T>, name = "Order a drink"): Promise<T> =>
  storage.run(
    {
      pickle: { id: "pickle-1", name, uri: "features/orders.feature" },
      attempt: {},
      step: { id: "s", keyword: "When ", text: "I order" },
    },
    run
  );

const transport = (statuses: number[] = [200]): HTTPTransport => {
  let call = 0;
  return {
    async send<TRequest, TResponse>(
      request: HTTPRequest<TRequest>,
      _options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      sent.push({ ...request.headers });
      const status = statuses[Math.min(call, statuses.length - 1)] ?? 200;
      call += 1;
      await new Promise((resolve) => setTimeout(resolve, 1));
      return { status: status as StatusCode, statusText: "", headers: {}, data: undefined as TResponse };
    },
  };
};

const client = (options: Parameters<typeof HTTP.create>[0] = {}) =>
  HTTP.create({ baseUrl: "https://cafe.test", transport: transport(), plugins: [ledgerPlugin()], ...options });

const idsOf = (header: string | undefined) => {
  const [, traceId, spanId, flags] = (header ?? "").split("-");
  return { traceId, spanId, flags };
};

describe("trace context on the HTTP client", () => {
  it("sends nothing and records nothing by default", async () => {
    await attempt(() => client().get());
    expect(sent[0]?.["traceparent"]).toBeUndefined();
    expect(records[0]).not.toHaveProperty("trace");
  });

  it("gives an attempt one trace and each request a span id, and records both", async () => {
    const http = client({ tracing: true });
    await attempt(async () => {
      await http.route("orders").post();
      await http.route("menu").get();
    });
    await attempt(() => http.get());
    const [first, second, third] = sent.map((headers) => idsOf(headers["traceparent"]));
    expect(second?.traceId).toBe(first?.traceId);
    expect(second?.spanId).not.toBe(first?.spanId);
    expect(third?.traceId).not.toBe(first?.traceId);
    expect(records[0]?.trace).toEqual({
      traceId: first?.traceId,
      spanIds: [first?.spanId],
      sampled: true,
      startMs: expect.any(Number),
    });
    expect(records[1]?.trace?.spanIds).toEqual([second?.spanId]);
    expect(records[0]?.params.header).toContain("traceparent");
    expect(Math.abs((records[0]?.trace?.startMs ?? 0) - Date.now())).toBeLessThan(60_000);
  });

  it("writes a record the strict schema takes", async () => {
    await attempt(() => client({ tracing: true }).get());
    expect(validateRecord(HTTP_EXCHANGE_STRICT_SCHEMA, records[0])).toEqual([]);
  });

  it("follows the config, and a client that says no sends nothing", async () => {
    registerTracing({ propagate: true });
    await attempt(async () => {
      await client().get();
      await client({ tracing: false }).get();
      await client().with({ tracing: false }).get();
    });
    expect(sent.map((headers) => headers["traceparent"] !== undefined)).toEqual([true, false, false]);
  });

  it("keeps the setting on clients derived from one that says yes", async () => {
    await attempt(() => client({ tracing: true }).route("orders").header("x-till", "3").get());
    expect(sent[0]?.["traceparent"]).toBeDefined();
  });

  it("gives each retry a span id of its own, in the one trace and the one record", async () => {
    const http = client({ tracing: true, transport: transport([503, 503, 200]), retry: { attempts: 2, retryOn: () => true } });
    await attempt(() => http.get({ throwOnServerError: true } as never));
    const ids = sent.map((headers) => idsOf(headers["traceparent"]));
    expect(new Set(ids.map((id) => id.traceId)).size).toBe(1);
    expect(new Set(ids.map((id) => id.spanId)).size).toBe(ids.length);
    expect(records).toHaveLength(1);
    expect(records[0]?.trace?.spanIds).toEqual(ids.map((id) => id.spanId));
  });

  it("traces a call made outside a run, each in a trace of its own", async () => {
    const http = client({ tracing: true });
    await http.get();
    await http.get();
    const [one, two] = sent.map((headers) => idsOf(headers["traceparent"]));
    expect(one?.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(two?.traceId).not.toBe(one?.traceId);
  });

  it("records what was sent when a plugin writes its own traceparent", async () => {
    const theirs = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-00";
    const http = client({ tracing: true }).plugin({
      onRequest: ({ request }) => {
        request.headers["traceparent"] = theirs;
      },
    });
    await attempt(() => http.get());
    expect(records[0]?.trace).toMatchObject({
      traceId: "0af7651916cd43dd8448eb211c80319c",
      spanIds: ["b7ad6b7169203331"],
      sampled: false,
    });
  });

  it("shows the ids to plugins, on each attempt and when the call is over", async () => {
    const seen: Array<HTTPExchangeInfo["trace"]> = [];
    let settled: HTTPSettledContext["trace"];
    const http = client({ tracing: true }).plugin({
      onRequest: ({ exchange }) => {
        seen.push(exchange?.trace);
      },
      onSettled: (context) => {
        settled = context.trace;
      },
    });
    await attempt(() => http.get());
    expect(seen[0]).toEqual({ ...idsOf(sent[0]?.["traceparent"]), flags: undefined, sampled: true });
    expect(settled?.spanIds).toEqual([seen[0]?.spanId]);
  });

  it("sends an unsampled trace with its flag off, so its id is still in the logs", async () => {
    registerTracing({ propagate: true, sample: 0 });
    await attempt(() => client().get());
    expect(idsOf(sent[0]?.["traceparent"]).flags).toBe("00");
    expect(records[0]?.trace?.sampled).toBe(false);
  });

  it("names the run and the scenario in baggage when asked", async () => {
    registerTracing({ propagate: true, baggage: true }, { runId: "run0000001" });
    await attempt(() => client().get());
    expect(sent[0]?.["baggage"]).toBe("autometa.run=run0000001,autometa.scenario=features%2Forders.feature%23Order%20a%20drink");
  });

  it("keeps the traces of attempts that run at the same time apart", async () => {
    const http = client({ tracing: true });
    const run = (name: string) =>
      attempt(async () => {
        await http.route(name).get();
        await http.route(name).get();
        return scenarioExchanges().map((record) => record.trace?.traceId);
      }, name);
    const [one, two, three] = await Promise.all([run("a"), run("b"), run("c")]);
    for (const ids of [one, two, three]) {
      expect(new Set(ids).size).toBe(1);
    }
    expect(new Set([one?.[0], two?.[0], three?.[0]]).size).toBe(3);
  });
});

interface PostedSpan {
  readonly name: string;
  readonly spanId: string;
  readonly attributes: readonly { key: string; value: { stringValue?: string; intValue?: string } }[];
  readonly status?: { readonly code: number; readonly message?: string };
}

/** Turns export on against a collector of this test's own. Call the result for the spans it received. */
const collecting = () => {
  const spans: PostedSpan[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as { resourceSpans: { scopeSpans: { spans: PostedSpan[] }[] }[] };
    spans.push(...(body.resourceSpans[0]?.scopeSpans[0]?.spans ?? []));
    return new Response("{}");
  });
  registerTracing({ export: { endpoint: "http://collector.test/v1/traces" } });
  return async () => {
    await flushTracing();
    return spans.map((span) => ({
      name: span.name,
      spanId: span.spanId,
      failed: span.status?.code === 2,
      message: span.status?.message,
      attributes: Object.fromEntries(span.attributes.map(({ key, value }) => [key, value.stringValue ?? Number(value.intValue)])),
    }));
  };
};

describe("request spans", () => {
  it("has one for each attempt of a request, with the route and what came back", async () => {
    const spans = collecting();
    const http = client({ transport: transport([503, 200]), retry: { attempts: 1, retryOn: () => true } });
    await attempt(() => http.route("orders", 7).template("/orders/{id}").get({ throwOnServerError: true } as never));

    const received = await spans();
    expect(received.map((span) => span.spanId)).toEqual(sent.map((headers) => idsOf(headers["traceparent"]).spanId));
    expect(received.map((span) => [span.name, span.failed])).toEqual([
      ["GET /orders/{id}", true],
      ["GET /orders/{id}", false],
    ]);
    expect(received[0]?.attributes).toMatchObject({
      "http.request.method": "GET",
      "http.response.status_code": 503,
      "url.template": "/orders/{id}",
      "server.address": "cafe.test",
      "error.type": "HTTPServerError",
    });
    expect(received[1]?.attributes["http.response.status_code"]).toBe(200);
  });

  it("never names the concrete path or the query, in a failure either", async () => {
    const spans = collecting();
    const http = client({ transport: transport([503]) }).route("customers", "jane@cafe.test").param("sig", "abc123");
    await expect(attempt(() => http.get({ throwOnServerError: true } as never))).rejects.toThrow();

    const received = await spans();
    expect(received[0]).toMatchObject({ name: "GET", failed: true, message: undefined });
    expect(JSON.stringify(received)).not.toMatch(/jane|abc123|customers/);
  });

  it("marks a 404 as failed, as OpenTelemetry's client spans do", async () => {
    const spans = collecting();
    await attempt(() => client({ transport: transport([404]) }).get());

    expect((await spans())[0]).toMatchObject({ failed: true, attributes: { "error.type": "404" } });
  });
});
