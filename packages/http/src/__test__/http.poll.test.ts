import { afterEach, describe, expect, it, vi } from "vitest";
import { HTTP, HTTPPollTimeoutError, HTTPTransportError } from "../index";
import type { HTTPRequest } from "../http-request";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../types";

interface Job {
  status: "running" | "completed" | "failed";
}

function scriptedTransport(
  script: Array<{ status?: number; data?: unknown; throws?: Error }>
): HTTPTransport & { calls: HTTPRequest<unknown>[] } {
  const calls: HTTPRequest<unknown>[] = [];
  return {
    calls,
    async send<TRequest, TResponse>(
      request: HTTPRequest<TRequest>,
      _options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      const index = Math.min(calls.length, script.length - 1);
      calls.push(request as HTTPRequest<unknown>);
      const step = script[index];
      if (!step) {
        throw new Error("script exhausted");
      }
      if (step.throws) {
        throw step.throws;
      }
      return {
        status: (step.status ?? 200) as StatusCode,
        statusText: "OK",
        headers: {},
        data: step.data as TResponse,
      };
    },
  };
}

describe("HTTP.poll", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("re-sends the same request until the predicate passes", async () => {
    const transport = scriptedTransport([
      { data: { status: "running" } },
      { data: { status: "running" } },
      { data: { status: "completed" } },
    ]);
    const client = HTTP.create({ transport }).url("https://example.com").route("jobs", 7);

    const response = await client.returns<Job>().poll({
      until: (res) => res.data.status !== "running",
      interval: 1,
      attempts: 10,
    });

    expect(response.data.status).toBe("completed");
    expect(transport.calls).toHaveLength(3);
    expect(new Set(transport.calls.map((call) => `${call.method} ${call.url}`)).size).toBe(1);
    expect(transport.calls[0]?.method).toBe("GET");
  });

  it("returns immediately when the first response satisfies the predicate", async () => {
    const transport = scriptedTransport([{ data: { status: "completed" } }]);
    const client = HTTP.create({ transport }).url("https://example.com");
    const response = await client.returns<Job>().poll({
      until: (res) => res.data.status === "completed",
      attempts: 3,
    });
    expect(response.status).toBe(200);
    expect(transport.calls).toHaveLength(1);
  });

  it("supports async predicates and passes attempt/elapsed context", async () => {
    const transport = scriptedTransport([{ data: { status: "running" } }, { data: { status: "completed" } }]);
    const seen: number[] = [];
    const client = HTTP.create({ transport }).url("https://example.com");
    await client.returns<Job>().poll({
      until: async (res, context) => {
        seen.push(context.attempt);
        expect(context.elapsedMs).toBeGreaterThanOrEqual(0);
        return res.data.status === "completed";
      },
      interval: 1,
      attempts: 5,
    });
    expect(seen).toEqual([1, 2]);
  });

  it("supports other methods and request options", async () => {
    const transport = scriptedTransport([{ data: { status: "completed" } }]);
    const client = HTTP.create({ transport }).url("https://example.com");
    await client.returns<Job>().poll({
      method: "POST",
      until: () => true,
      attempts: 1,
      requestOptions: { custom: true },
    });
    expect(transport.calls[0]?.method).toBe("POST");
  });

  it("waits a fixed interval between requests (not multiplied by attempt)", async () => {
    const waits: number[] = [];
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
      waits.push(ms ?? 0);
      fn();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout);

    const transport = scriptedTransport([
      { data: { status: "running" } },
      { data: { status: "running" } },
      { data: { status: "running" } },
      { data: { status: "completed" } },
    ]);
    const client = HTTP.create({ transport }).url("https://example.com");
    await client.returns<Job>().poll({
      until: (res) => res.data.status === "completed",
      interval: 250,
      attempts: 10,
    });
    expect(waits).toEqual([250, 250, 250]);
  });

  it("accepts an interval function", async () => {
    const waits: number[] = [];
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
      waits.push(ms ?? 0);
      fn();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout);

    const transport = scriptedTransport([
      { data: { status: "running" } },
      { data: { status: "running" } },
      { data: { status: "completed" } },
    ]);
    const client = HTTP.create({ transport }).url("https://example.com");
    await client.returns<Job>().poll({
      until: (res) => res.data.status === "completed",
      interval: (attempt) => attempt * 10,
      attempts: 5,
    });
    expect(waits).toEqual([10, 20]);
  });

  it("throws a timeout error with the last response when attempts run out", async () => {
    const transport = scriptedTransport([{ data: { status: "running" } }]);
    const client = HTTP.create({ transport }).url("https://example.com");

    const error = await client
      .returns<Job>().poll({ until: (res) => res.data.status === "completed", interval: 1, attempts: 3 })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HTTPPollTimeoutError);
    const pollError = error as HTTPPollTimeoutError;
    expect(pollError.reason).toBe("attempts");
    expect(pollError.attempts).toBe(3);
    expect(pollError.response?.data).toEqual({ status: "running" });
    expect(pollError.request).toBeDefined();
    expect(pollError.message).toContain("3 attempt(s)");
    expect(pollError.message).toContain("200");
    expect(transport.calls).toHaveLength(3);
  });

  it("throws a timeout error once the time budget is spent", async () => {
    const transport = scriptedTransport([{ data: { status: "running" } }]);
    const client = HTTP.create({ transport }).url("https://example.com");

    const error = (await client
      .returns<Job>().poll({ until: () => false, interval: 10, timeout: 60 })
      .catch((e: unknown) => e)) as HTTPPollTimeoutError;

    expect(error).toBeInstanceOf(HTTPPollTimeoutError);
    expect(error.reason).toBe("timeout");
    expect(error.elapsedMs).toBeGreaterThanOrEqual(55);
    expect(error.attempts).toBeGreaterThan(1);
    expect(error.response?.status).toBe(200);
  });

  it("never sleeps past the deadline", async () => {
    const waits: number[] = [];
    const realSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
      waits.push(ms ?? 0);
      return realSetTimeout(fn, ms);
    }) as typeof setTimeout);

    const transport = scriptedTransport([{ data: {} }]);
    const client = HTTP.create({ transport }).url("https://example.com");
    await client.poll({ until: () => false, interval: 10_000, timeout: 40 }).catch(() => undefined);
    expect(waits.every((ms) => ms <= 40)).toBe(true);
  });

  it("reads string durations for the timeout and the interval", async () => {
    const waits: number[] = [];
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
      waits.push(ms ?? 0);
      fn();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout);

    const transport = scriptedTransport([
      { data: { status: "running" } },
      { data: { status: "completed" } },
    ]);
    const client = HTTP.create({ transport }).url("https://example.com");
    await client.returns<Job>().poll({
      until: (res) => res.data.status === "completed",
      interval: "250ms",
      timeout: "30s",
    });
    expect(waits).toEqual([250]);

    await expect(
      client.poll({ until: () => true, timeout: "30 seconds" as never })
    ).rejects.toThrow(/HTTP.poll `timeout` "30 seconds" is not a duration/);
  });

  it("requires a timeout or attempts budget", async () => {
    const client = HTTP.create({ transport: scriptedTransport([{ data: {} }]) }).url(
      "https://example.com"
    );
    await expect(client.poll({ until: () => true })).rejects.toThrow(/timeout.*attempts/);
    await expect(client.poll({ until: () => true, attempts: 0 })).rejects.toThrow(/attempts/);
    await expect(client.poll({ until: () => true, timeout: -1 })).rejects.toThrow(/timeout/);
  });

  it("propagates request errors", async () => {
    const transport = scriptedTransport([{ throws: new Error("network down") }]);
    const client = HTTP.create({ transport }).url("https://example.com");
    await expect(
      client.poll({ until: () => true, attempts: 3, interval: 1 })
    ).rejects.toBeInstanceOf(HTTPTransportError);
    expect(transport.calls).toHaveLength(1);
  });

  it("propagates errors thrown by the predicate", async () => {
    const transport = scriptedTransport([{ data: {} }]);
    const client = HTTP.create({ transport }).url("https://example.com");
    await expect(
      client.poll({
        until: () => {
          throw new Error("bad predicate");
        },
        attempts: 3,
      })
    ).rejects.toThrow("bad predicate");
  });

  it("composes with the retry policy for transient request failures", async () => {
    const transport = scriptedTransport([
      { data: { status: "running" } },
      { throws: new Error("blip") },
      { data: { status: "completed" } },
    ]);
    const client = HTTP.create({ transport })
      .url("https://example.com")
      .retry({ attempts: 1, delay: 0 });

    const response = await client.returns<Job>().poll({
      until: (res) => res.data.status === "completed",
      interval: 1,
      attempts: 5,
    });
    expect(response.data.status).toBe("completed");
    expect(transport.calls).toHaveLength(3);
  });
});
