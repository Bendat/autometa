import { getEventListeners } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { HTTPServerError, HTTPTransportError } from "../errors";
import { HTTP } from "../http";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { StatusCode } from "../types";

/** How many `abort` listeners a signal is holding. */
const listeners = (signal: AbortSignal) => getEventListeners(signal, "abort").length;

const CALLS = 25;

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = request.url ?? "/";
    if (path.startsWith("/drop")) {
      request.socket.destroy();
    } else if (path.startsWith("/slow")) {
      // Never answered: only the client can end this call.
    } else if (path.startsWith("/endless")) {
      response.writeHead(200, { "content-type": "text/plain" });
      response.write("latte");
    } else {
      response.writeHead(path.startsWith("/missing") ? 404 : path.startsWith("/boom") ? 500 : 200, {
        "content-type": "text/plain",
      });
      response.end("latte");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** A client whose calls all hang off one long-lived signal, as a worker's client does. */
const worker = () => {
  const lifetime = new AbortController();
  return { lifetime, http: HTTP.create({ baseUrl, signal: lifetime.signal }) };
};

const repeat = <T>(call: () => Promise<T>) => Promise.allSettled(Array.from({ length: CALLS }, call));

const outcomes = (results: PromiseSettledResult<unknown>[]) => [...new Set(results.map((result) => result.status))];

/** A transport that records each call's signal and answers as told. */
const recording = (answer: () => unknown = () => "latte") => {
  const signals: AbortSignal[] = [];
  const transport: HTTPTransport = {
    async send<_TRequest, TResponse>(_request: unknown, options: Record<string, unknown>): Promise<HTTPTransportResponse<TResponse>> {
      signals.push(options["signal"] as AbortSignal);
      return { status: 200 as StatusCode, statusText: "OK", headers: {}, data: answer() as TResponse };
    },
  };
  return { signals, transport };
};

describe("abort listeners on a long-lived signal", () => {
  it.each<[string, string, (http: HTTP) => HTTP, "fulfilled" | "rejected"]>([
    ["answered calls", "menu", (http) => http, "fulfilled"],
    ["a status the call returns", "missing", (http) => http, "fulfilled"],
    ["a status the call throws on", "boom", (http) => http.throwOnServerError(true), "rejected"],
    ["a transport error", "drop", (http) => http, "rejected"],
    ["a timeout", "slow", (http) => http.timeout(20), "rejected"],
    ["a retried call", "boom", (http) => http.throwOnServerError(true).retry({ attempts: 2, delay: 0 }), "rejected"],
    ["a plugin that fails the call", "menu", (http) => http.use({ name: "refuse", onRequest: () => Promise.reject(new Error("no")) }), "rejected"],
  ])("are all removed after %s", async (_, route, configure, outcome) => {
    const { lifetime, http } = worker();

    const results = await repeat(() => configure(http).route(route).get());

    expect(outcomes(results)).toEqual([outcome]);
    expect(listeners(lifetime.signal)).toBe(0);
  });

  it("are all removed from a signal given with abortSignal, the only one the call has", async () => {
    const closing = new AbortController();
    const http = HTTP.create({ baseUrl }).abortSignal(closing.signal);

    await repeat(() => http.route("menu").get());

    expect(listeners(closing.signal)).toBe(0);
  });

  it("are all removed from a per-call signal option", async () => {
    const closing = new AbortController();
    const http = HTTP.create({ baseUrl });

    await repeat(() => http.route("menu").get({ signal: closing.signal }));

    expect(listeners(closing.signal)).toBe(0);
  });

  it("are all removed when a call is aborted by its own signal", async () => {
    const { lifetime, http } = worker();
    const own = new AbortController();

    const pending = repeat(() => http.abortSignal(own.signal).route("slow").get());
    setTimeout(() => own.abort(new Error("changed my mind")), 20);
    const results = await pending;

    expect(outcomes(results)).toEqual(["rejected"]);
    expect(listeners(lifetime.signal)).toBe(0);
    expect(listeners(own.signal)).toBe(0);
  });

  it("still abort the calls in flight, with the reason of the lifetime", async () => {
    const { lifetime, http } = worker();
    const reason = new Error("the worker is closing");

    const pending = repeat(() => http.route("slow").get());
    setTimeout(() => lifetime.abort(reason), 20);
    const results = await pending;

    for (const result of results) {
      const error = (result as PromiseRejectedResult).reason as HTTPTransportError;
      expect(error).toBeInstanceOf(HTTPTransportError);
      expect(error.originalError).toBe(reason);
    }
    expect(listeners(lifetime.signal)).toBe(0);
  });

  it("refuse a call made after the lifetime aborted, with its reason and without sending", async () => {
    const { signals, transport } = recording();
    const lifetime = new AbortController();
    const reason = new Error("the worker is closed");
    lifetime.abort(reason);

    const error = await HTTP.create({ baseUrl, transport, signal: lifetime.signal })
      .get()
      .catch((thrown: HTTPTransportError) => thrown);

    expect(error).toMatchObject({ originalError: reason });
    expect(signals).toEqual([]);
  });
});

describe("the signal a transport is given", () => {
  it("is the call's own, and a new one for every call", async () => {
    const { signals, transport } = recording();
    const lifetime = new AbortController();
    const http = HTTP.create({ baseUrl, transport, signal: lifetime.signal });

    await http.get();
    await http.get();

    expect(signals[0]).toBeInstanceOf(AbortSignal);
    expect(signals[0]).not.toBe(lifetime.signal);
    expect(signals[1]).not.toBe(signals[0]);
    expect(listeners(lifetime.signal)).toBe(0);
  });

  it("is there for a call with nothing that could abort it", async () => {
    const { signals, transport } = recording();

    await HTTP.create({ baseUrl, transport }).get();

    expect(signals[0]).toBeInstanceOf(AbortSignal);
    expect(signals[0]?.aborted).toBe(false);
  });

  it("aborts with the reason of the signal that aborted, while the call is in flight", async () => {
    const lifetime = new AbortController();
    const reason = new Error("the worker is closing");
    let given: AbortSignal | undefined;
    const transport: HTTPTransport = {
      send(_request, options) {
        given = (options as { signal?: AbortSignal }).signal;
        return new Promise((_, reject) => given?.addEventListener("abort", () => reject(given?.reason)));
      },
    };

    const pending = HTTP.create({ baseUrl, transport, signal: lifetime.signal })
      .get()
      .catch((thrown: HTTPTransportError) => thrown);
    await vi.waitFor(() => expect(given).toBeDefined());
    lifetime.abort(reason);

    expect(await pending).toMatchObject({ originalError: reason });
    expect(given?.reason).toBe(reason);
    expect(listeners(lifetime.signal)).toBe(0);
  });
});

describe("a streamed body", () => {
  const streaming = (route: string) => {
    const { lifetime, http } = worker();
    return { lifetime, call: () => http.route(route).asStream().get() };
  };

  it("is still aborted by the lifetime while it is being read", async () => {
    const { lifetime, call } = streaming("endless");
    const reason = new Error("the worker is closing");

    const response = await call();
    const read = new Response(response.data as ReadableStream).text().catch((thrown: unknown) => thrown);
    lifetime.abort(reason);

    expect(await read).toBe(reason);
    expect(listeners(lifetime.signal)).toBe(0);
  });

  it("leaves no listener once it has been read", async () => {
    const { lifetime, call } = streaming("menu");

    const results = await repeat(async () => new Response((await call()).data as ReadableStream).text());

    expect(outcomes(results)).toEqual(["fulfilled"]);
    await vi.waitFor(() => expect(listeners(lifetime.signal)).toBe(0));
  });

  it("leaves no listener once it has been cancelled", async () => {
    const { lifetime, call } = streaming("endless");

    const response = await call();
    await (response.data as ReadableStream).cancel();

    await vi.waitFor(() => expect(listeners(lifetime.signal)).toBe(0));
  });

  it("leaves no listener when the call throws and the client lets go of it", async () => {
    const lifetime = new AbortController();
    const http = HTTP.create({ baseUrl, signal: lifetime.signal }).route("boom").asStream().throwOnServerError(true);

    const results = await repeat(() => http.get());

    expect(results.map((result) => (result as PromiseRejectedResult).reason)).toEqual(
      results.map(() => expect.any(HTTPServerError))
    );
    await vi.waitFor(() => expect(listeners(lifetime.signal)).toBe(0));
  });

  it("is followed to its end when it is a Node stream", async () => {
    const bodies: Readable[] = [];
    const { signals, transport } = recording(() => {
      const body = new Readable({ read: () => undefined });
      bodies.push(body);
      return body;
    });
    const lifetime = new AbortController();
    const http = HTTP.create({ baseUrl, transport, signal: lifetime.signal }).asStream();

    await http.get();
    await http.get();
    expect(listeners(lifetime.signal)).toBe(2);

    bodies[0]?.resume();
    bodies[0]?.push(null);
    bodies[1]?.destroy();

    await vi.waitFor(() => expect(listeners(lifetime.signal)).toBe(0));
    expect(signals.map((signal) => signal.aborted)).toEqual([false, false]);
  });
});
