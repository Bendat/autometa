import { describe, expect, it, vi } from "vitest";

import type { Span } from "../otlp";
import { SpanQueue } from "../queue";

const span = (name: string): Span => ({ traceId: "a".repeat(32), spanId: "b".repeat(16), name, kind: 1, startMs: 1, endMs: 2, attributes: {} });

const target = { endpoint: "http://127.0.0.1:4318/v1/traces", headers: {} };

const sentNames = (body: unknown): string[] =>
  (JSON.parse(body as string) as { resourceSpans: { scopeSpans: { spans: { name: string }[] }[] }[] }).resourceSpans.flatMap((resource) =>
    resource.scopeSpans.flatMap((scope) => scope.spans.map((entry) => entry.name))
  );

describe("the span queue", () => {
  it("sends in batches", async () => {
    const send = vi.fn(async (_url: unknown, _init: unknown) => new Response("{}"));
    const queue = new SpanQueue({ target, resource: {}, send, batch: 2 });
    for (const name of ["1", "2", "3"]) {
      queue.add(span(name));
    }
    await queue.flush();

    expect(send.mock.calls.map(([, init]) => sentNames((init as RequestInit).body))).toEqual([["1", "2"], ["3"]]);
  });

  it("sends a small batch by itself after a moment", async () => {
    const send = vi.fn(async () => new Response("{}"));
    const queue = new SpanQueue({ target, resource: {}, send, delayMs: 5 });
    queue.add(span("1"));

    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  });

  it("drops the newest past the limit, and counts them in its warning", async () => {
    const send = vi.fn(async (_url: unknown, _init: unknown) => new Response("{}"));
    const warn = vi.fn();
    const queue = new SpanQueue({ target, resource: {}, send, warn, limit: 2, batch: 10 });
    for (const name of ["1", "2", "3", "4"]) {
      queue.add(span(name));
    }
    await queue.flush();

    expect(sentNames((send.mock.calls[0]?.[1] as RequestInit).body)).toEqual(["1", "2"]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^AM4601: 2 spans .* queue was full/));
  });

  it("counts an answer that is not a success as lost", async () => {
    const warn = vi.fn();
    const queue = new SpanQueue({ target, resource: {}, send: async () => new Response("no", { status: 401 }), warn });
    queue.add(span("1"));
    await queue.flush();

    expect(warn).toHaveBeenCalledWith(expect.stringContaining("HTTP 401"));
  });

  it("gives up on a backend that does not answer, at the flush deadline", async () => {
    const warn = vi.fn();
    const send = (_url: unknown, init: unknown) =>
      new Promise<Response>((_resolve, reject) => {
        (init as RequestInit).signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    const queue = new SpanQueue({ target, resource: {}, send, warn, flushMs: 20 });
    queue.add(span("1"));
    await queue.flush();

    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^AM4601: 1 span /));
  });
});
