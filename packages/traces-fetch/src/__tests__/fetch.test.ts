import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";

import { clearMaskNames, clearSecrets, registerMaskNames, registerSecrets } from "@autometa/env";
import { SCENARIO_OUTCOME_MEDIA_TYPE } from "@autometa/messages";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { startStubBackend, type StubBackend } from "../../../tracing/src/__tests__/stub-backend";
import { fetchTraces, loadTraceSource, otlpSource, type FetchTracesOptions, type TraceSource, type TraceSpan } from "../index";
import { spansOfOtlp } from "../otlp";
import { newCall, newTraceId, readBack, send, writeStream } from "./streams";

let stub: StubBackend;

beforeAll(async () => {
  stub = await startStubBackend();
});
beforeEach(async () => {
  await stub.settled();
  stub.spans.length = 0;
});
afterEach(() => {
  clearSecrets();
  clearMaskNames();
});
afterAll(async () => {
  await stub.close();
});

const source = (): TraceSource => otlpSource({ url: `${stub.url}/api/v3/traces/{traceId}` });

const run = (files: readonly string[], options: Partial<FetchTracesOptions> = {}) =>
  fetchTraces({ files, source: source(), waitMs: 400, backoffMs: [20], ...options });

const span = (spanId: string, extra: Partial<TraceSpan> = {}): TraceSpan => ({
  spanId,
  name: spanId,
  startMs: 0,
  durationMs: 1,
  status: "unset",
  attributes: {},
  ...extra,
});

/** A source that answers from a table, for what the stub's service does not make. */
const given = (spans: readonly TraceSpan[], more: Partial<TraceSource> = {}): TraceSource => ({
  name: "given",
  fetch: async () => ({ spans }),
  ...more,
});

const hex = (n: number): string => n.toString(16).padStart(16, "0");

describe("fetching the traces of a run", () => {
  it("writes the failed attempt's server spans into the stream, before the run's end", async () => {
    const failed = newCall(newTraceId());
    const passed = newCall(newTraceId());
    await send(stub.url, "/orders?work", failed);
    await send(stub.url, "/menu", passed);
    await stub.settled();
    const file = writeStream([
      { id: "a1", failed: true, calls: [failed] },
      { id: "a2", calls: [passed] },
    ]);

    const result = await run([file]);

    expect(result).toMatchObject({ counts: { found: 1 }, capped: 0, written: [file], exitCode: 0 });
    const read = readBack(file);
    expect([...read.traces.keys()]).toEqual([failed.traceId]);
    expect(read.kinds.at(-1)).toBe("testRunFinished");
    expect(read.summaries).toEqual([
      { version: 1, found: 1, partial: 0, notFound: 0, notSampled: 0, errors: 0, capped: 0 },
    ]);
    const record = read.traces.get(failed.traceId);
    expect(record).toMatchObject({ version: 1, source: "otlp", status: "found", testCaseStartedId: "a1" });
    expect(record?.spans.map((each) => [each.service, each.name, each.kind])).toEqual([
      ["orders-service", "handle /orders", "server"],
      ["orders-service", "SELECT orders", "client"],
    ]);
    expect(record?.spans[0]?.parentSpanId).toBe(failed.spanId);
    expect(record?.spans[1]?.parentSpanId).toBe(record?.spans[0]?.spanId);
  });

  it("keeps only the allow-listed attributes, and the ones the config adds", async () => {
    const call = newCall(newTraceId());
    await send(stub.url, "/orders?work&token=abc", call);
    await stub.settled();
    const file = writeStream([{ id: "a1", failed: true, calls: [call] }]);

    await run([file]);
    const spans = readBack(file).traces.get(call.traceId)?.spans ?? [];
    expect(spans.map((each) => each.attributes)).toEqual([
      { "http.request.method": "GET", "http.response.status_code": 200 },
      { "db.system.name": "postgresql" },
    ]);
    expect(readFileSync(file, "utf8")).not.toContain("token=abc");

    const again = writeStream([{ id: "a1", failed: true, calls: [call] }]);
    await run([again], { attributes: ["db.query.text"] });
    expect(readBack(again).traces.get(call.traceId)?.spans[1]?.attributes).toEqual({
      "db.system.name": "postgresql",
      "db.query.text": "SELECT * FROM orders",
    });
  });

  it("takes every attempt with scope all, failed ones first and then the slowest, up to the cap", async () => {
    const slow = newCall(newTraceId(), { durationMs: 900 });
    const quick = newCall(newTraceId(), { durationMs: 1 });
    const failed = newCall(newTraceId(), { durationMs: 1 });
    for (const call of [slow, quick, failed]) {
      await send(stub.url, "/orders", call);
    }
    await stub.settled();
    const file = writeStream([
      { id: "quick", calls: [quick] },
      { id: "slow", calls: [slow] },
      { id: "failed", failed: true, calls: [failed] },
    ]);

    const result = await run([file], { scope: "all", maxTraces: 2 });

    expect(result).toMatchObject({ counts: { found: 2 }, capped: 1 });
    expect([...readBack(file).traces.keys()].sort()).toEqual([failed.traceId, slow.traceId].sort());
    expect(readBack(file).summaries[0]).toMatchObject({ found: 2, capped: 1 });
  });

  it("leaves a trace it has, asks again for one it missed, and replaces its record", async () => {
    const found = newCall(newTraceId());
    const late = newCall(newTraceId());
    await send(stub.url, "/orders", found);
    await stub.settled();
    const file = writeStream([{ id: "a1", failed: true, calls: [found] }, { id: "a2", failed: true, calls: [late] }]);
    expect((await run([file], { waitMs: 100 })).counts).toMatchObject({ found: 1, "not-found": 1 });
    expect(readBack(file).traces.get(late.traceId)?.note).toContain("did not have it");

    await send(stub.url, "/orders", late);
    await stub.settled();
    const asked: string[] = [];
    const inner = source();
    const result = await run([file], {
      source: { name: "otlp", fetch: (traceId, query) => (asked.push(traceId), inner.fetch(traceId, query)) },
    });

    expect(new Set(asked)).toEqual(new Set([late.traceId]));
    expect(result).toMatchObject({ counts: { found: 1 }, kept: 1 });
    const read = readBack(file);
    expect(read.traces.get(late.traceId)?.status).toBe("found");
    expect(read.summaries).toEqual([expect.objectContaining({ found: 2, notFound: 0 })]);
    expect(readFileSync(file, "utf8").split("vnd.autometa.trace+json")).toHaveLength(3);
  });

  it("waits for a span that arrives after the first ask", async () => {
    const call = newCall(newTraceId());
    const file = writeStream([{ id: "a1", failed: true, calls: [call] }]);
    const fetching = run([file], { waitMs: 5000 });
    await new Promise((resolve) => setTimeout(resolve, 60));
    await send(stub.url, "/orders", call);
    expect((await fetching).counts.found).toBe(1);
  });

  it("never asks for a trace that was not sampled", async () => {
    const call = newCall(newTraceId(), { sampled: false });
    const file = writeStream([{ id: "a1", failed: true, calls: [call] }]);
    const ask = vi.fn(async () => undefined);

    const result = await run([file], { source: { name: "otlp", fetch: ask } });

    expect(ask).not.toHaveBeenCalled();
    expect(result.counts["not-sampled"]).toBe(1);
    expect(readBack(file).traces.get(call.traceId)).toMatchObject({ status: "not-sampled", spans: [] });
  });

  it("counts an attempt its outcome record says failed, with no failed step", async () => {
    const call = newCall(newTraceId());
    const file = writeStream([
      {
        id: "a1",
        calls: [call],
        more: [
          {
            attachment: {
              testCaseStartedId: "a1",
              body: JSON.stringify({ version: 1, status: "failed" }),
              contentEncoding: "IDENTITY",
              mediaType: SCENARIO_OUTCOME_MEDIA_TYPE,
            },
          },
        ],
      },
    ]);
    expect((await run([file], { source: given([span(hex(1), { parentSpanId: call.spanId })]) })).counts.found).toBe(1);
  });

  it("leaves out the spans the run exported itself", async () => {
    const call = newCall(newTraceId());
    const file = writeStream([{ id: "a1", failed: true, calls: [call] }]);
    await run([file], {
      source: given([
        span(call.spanId, { attributes: { "autometa.run": "run-1" } }),
        span(hex(2), { parentSpanId: call.spanId }),
      ]),
    });
    expect(readBack(file).traces.get(call.traceId)?.spans.map((each) => each.spanId)).toEqual([hex(2)]);
  });

  it("masks declared secrets and URL credentials in names, messages and attributes", async () => {
    registerSecrets({ CAFE_TOKEN: "s3cr3t-value-123" });
    registerMaskNames({ headers: ["x-cafe-key"], query: ["code"] });
    const call = newCall(newTraceId());
    const file = writeStream([{ id: "a1", failed: true, calls: [call] }]);
    await run([file], {
      source: given([
        span(hex(1), {
          parentSpanId: call.spanId,
          name: "call s3cr3t-value-123",
          service: "svc-s3cr3t-value-123",
          status: "error",
          statusMessage: "refused at https://user:pw@orders.example/x?X-Amz-Signature=zzz&code=qqq",
          attributes: {
            "server.address": "s3cr3t-value-123.example",
            "http.request.header.authorization": "Basic aGVsbG8=",
            "http.request.header.x-cafe-key": "k3y",
            "http.request.header.accept": "text/plain",
          },
        }),
      ]),
      attributes: ["http.request.header.authorization", "http.request.header.x-cafe-key", "http.request.header.accept"],
    });
    const text = readFileSync(file, "utf8");
    expect(text).not.toContain("s3cr3t-value-123");
    expect(text).not.toContain("user:pw");
    expect(text).not.toContain("zzz");
    expect(text).not.toContain("qqq");
    expect(text).not.toContain("aGVsbG8");
    expect(text).not.toContain("k3y");
    expect(text).toContain("text/plain\\");
    expect(text).toContain("‹CAFE_TOKEN›");
  });

  it("keeps a failed span and what it hangs from when it cuts, and says how many it cut", async () => {
    const call = newCall(newTraceId());
    const file = writeStream([{ id: "a1", failed: true, calls: [call] }]);
    const spans = [
      span(hex(1), { parentSpanId: call.spanId, startMs: 0 }),
      span(hex(2), { parentSpanId: hex(1), startMs: 1 }),
      span(hex(3), { parentSpanId: hex(1), startMs: 2 }),
      span(hex(4), { parentSpanId: hex(1), startMs: 3 }),
      span(hex(5), { parentSpanId: hex(4), startMs: 4, status: "error" }),
    ];
    await run([file], { source: given(spans), maxSpans: 3 });
    const record = readBack(file).traces.get(call.traceId);
    expect(record?.spans.map((each) => each.spanId)).toEqual([hex(1), hex(4), hex(5)]);
    expect(record?.omitted).toEqual({ spans: 2, logs: 0 });
  });

  it("keeps warnings and errors only, and only when logs are asked for", async () => {
    const call = newCall(newTraceId());
    const logs = [
      { timeMs: 1, severity: "INFO", message: "handled" },
      { timeMs: 2, severity: "ERROR", message: "boom" },
    ];
    const withLogs: TraceSource = {
      name: "given",
      fetch: async () => ({ spans: [span(hex(1), { parentSpanId: call.spanId })], logs }),
    };
    const off = writeStream([{ id: "a1", failed: true, calls: [call] }]);
    await run([off], { source: withLogs });
    expect(readBack(off).traces.get(call.traceId)?.logs).toBeUndefined();

    const on = writeStream([{ id: "a1", failed: true, calls: [call] }]);
    await run([on], { source: withLogs, logs: true });
    expect(readBack(on).traces.get(call.traceId)?.logs).toEqual([{ timeMs: 2, severity: "ERROR", message: "boom" }]);
  });

  it("says partial for spans still arriving when the wait ends", async () => {
    const call = newCall(newTraceId());
    const file = writeStream([{ id: "a1", failed: true, calls: [call] }]);
    let count = 0;
    const growing: TraceSource = {
      name: "given",
      fetch: async () => {
        count += 1;
        return { spans: Array.from({ length: count }, (_, at) => span(hex(at + 1), { parentSpanId: call.spanId })) };
      },
    };
    expect((await run([file], { source: growing, waitMs: 100 })).counts.partial).toBe(1);
  });

  it("records a failing backend as an error, and exits 1 when every trace failed", async () => {
    const call = newCall(newTraceId());
    const file = writeStream([{ id: "a1", failed: true, calls: [call] }]);
    const result = await run([file], {
      source: given([], {
        fetch: async () => {
          throw new Error("the backend answered 500");
        },
      }),
      waitMs: 100,
    });
    expect(result).toMatchObject({ counts: { error: 1 }, exitCode: 1 });
    expect(readBack(file).traces.get(call.traceId)?.note).toBe("the backend answered 500");
  });

  it("stops at a refused credential, and changes no stream", async () => {
    const refusing = createServer((_, response) => response.writeHead(401).end());
    await new Promise<void>((resolve) => refusing.listen(0, "127.0.0.1", resolve));
    const file = writeStream([{ id: "a1", failed: true, calls: [newCall(newTraceId())] }]);
    const before = readFileSync(file, "utf8");

    await expect(
      run([file], {
        source: otlpSource({ url: `http://127.0.0.1:${(refusing.address() as AddressInfo).port}/{traceId}` }),
      })
    ).rejects.toMatchObject({ code: "AM4606", exitCode: 1 });
    expect(readFileSync(file, "utf8")).toBe(before);
    refusing.close();
  });

  it("refuses a file that is not a run's stream, before asking anything", async () => {
    const file = writeStream([]);
    writeFileSync(file, "not json\n");
    await expect(run([file])).rejects.toMatchObject({ code: "AM4605", exitCode: 2 });
    await expect(run([join(dirname(file), "missing.ndjson")])).rejects.toThrow("there is no such file");
  });

  it("touches no file when there is nothing to fetch", async () => {
    const file = writeStream([{ id: "a1", calls: [newCall(newTraceId())] }]);
    const before = readFileSync(file, "utf8");
    expect(await run([file])).toMatchObject({ written: [], capped: 0, exitCode: 0 });
    expect(readFileSync(file, "utf8")).toBe(before);
  });
});

describe("the OTLP answer", () => {
  const traceId = "0af7651916cd43dd8448eb211c80319c";
  const base64 = (value: string): string => Buffer.from(value, "hex").toString("base64");

  it("reads base64 ids, enum names, batches under trace, and typed values", () => {
    const spans = spansOfOtlp(
      {
        trace: {
          batches: [
            {
              resource: { attributes: [{ key: "service.name", value: { stringValue: "orders" } }] },
              scopeSpans: [
                {
                  spans: [
                    {
                      traceId: base64(traceId),
                      spanId: base64("00f067aa0ba902b7"),
                      parentSpanId: "",
                      name: "GET /orders",
                      kind: "SPAN_KIND_SERVER",
                      startTimeUnixNano: "1000000",
                      endTimeUnixNano: "3000000",
                      status: { code: "STATUS_CODE_ERROR", message: "boom" },
                      attributes: [
                        { key: "http.response.status_code", value: { intValue: "500" } },
                        { key: "cached", value: { boolValue: false } },
                      ],
                    },
                    { traceId: "f".repeat(32), spanId: "1111111111111111", name: "of another trace" },
                  ],
                },
              ],
            },
          ],
        },
      },
      traceId
    );
    expect(spans).toEqual([
      {
        spanId: "00f067aa0ba902b7",
        name: "GET /orders",
        service: "orders",
        kind: "server",
        startMs: 1,
        durationMs: 2,
        status: "error",
        statusMessage: "boom",
        attributes: { "http.response.status_code": 500, cached: false },
      },
    ]);
  });

  it("reads nothing from an answer that is not one", () => {
    expect(spansOfOtlp({ data: [] }, traceId)).toEqual([]);
    expect(spansOfOtlp("nope", traceId)).toEqual([]);
  });
});

describe("a source from the config", () => {
  it("loads a project file's default export with its options", async () => {
    const file = writeStream([]);
    const root = dirname(file);
    writeFileSync(join(root, "source.mjs"), `export default (options) => ({ name: options.name, fetch: async () => undefined });\n`);
    await expect(loadTraceSource({ use: "./source.mjs", options: { name: "mine" } }, root)).resolves.toMatchObject({ name: "mine" });
  });

  it("refuses one that is missing, or does not build a source", async () => {
    const root = dirname(writeStream([]));
    writeFileSync(join(root, "empty.mjs"), "export default () => ({});\n");
    await expect(loadTraceSource({ use: "./empty.mjs" }, root)).rejects.toMatchObject({ code: "AM4607", exitCode: 2 });
    await expect(loadTraceSource({ use: "@nowhere/at-all" }, root)).rejects.toMatchObject({ code: "AM4607" });
  });
});
