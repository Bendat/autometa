/**
 * Playbook: retry with explicit backoff against a real HTTP server.
 *
 * `retry(...)` re-sends a request that threw: a transport error (connection
 * refused or reset, aborted by `.timeout(ms)`), or a 5xx response when
 * `throwOnServerError(true)` is set. `backoff` decides how a numeric `delay`
 * grows between those re-sends.
 *
 * Timing assertions measure the gaps between requests as the server saw them.
 * Lower bounds are tight (a timer never fires early); upper bounds are loose
 * so that a busy CI machine does not cause failures, yet still tell the
 * strategies apart.
 */
import { afterEach, describe, expect, it } from "vitest";
import { HTTP, HTTPError, HTTPTransportError, type HTTPRetryBackoff } from "../src/index";
import {
  sendJson,
  startLocalServer,
  unusedLocalUrl,
  type LocalServer,
} from "./support/local-server";

const EARLY = 5;
const SLACK = 350;
const DELAY = 200;

let server: LocalServer | undefined;

afterEach(async () => {
  await server?.close();
  server = undefined;
});

/** Responds 503 to the first `failures` requests, then 200. */
async function startFlakyApi(failures: number) {
  server = await startLocalServer(({ count }, res) => {
    if (count <= failures) {
      sendJson(res, 503, { error: "warming up" });
      return;
    }
    sendJson(res, 200, { ok: true, servedOnRequest: count });
  });
  return server;
}

describe("retry backoff: how the delay between re-sends grows", () => {
  it.each<{ backoff: HTTPRetryBackoff | undefined; expected: [number, number, number] }>([
    { backoff: "fixed", expected: [DELAY, DELAY, DELAY] },
    { backoff: "linear", expected: [DELAY, DELAY * 2, DELAY * 3] },
    { backoff: undefined, expected: [DELAY, DELAY * 2, DELAY * 3] },
    { backoff: "exponential", expected: [DELAY, DELAY * 2, DELAY * 4] },
  ])("backoff $backoff waits $expected ms between re-sends", async ({ backoff, expected }) => {
    const api = await startFlakyApi(3);

    const response = await HTTP.create()
      .url(api.url)
      .route("status")
      .throwOnServerError(true)
      .retry({ attempts: 3, delay: DELAY, ...(backoff ? { backoff } : {}) })
      .returns<{ ok: boolean; servedOnRequest: number }>().get();

    expect(response.status).toBe(200);
    expect(response.data).toEqual({ ok: true, servedOnRequest: 4 });

    const gaps = api.gapsBetween("/status");
    expect(gaps).toHaveLength(3);
    gaps.forEach((gap, index) => {
      const wanted = expected[index] as number;
      expect(gap).toBeGreaterThanOrEqual(wanted - EARLY);
      expect(gap).toBeLessThan(wanted + SLACK);
    });
  });

  it("ignores backoff when delay is a function: the function returns the exact wait", async () => {
    const api = await startFlakyApi(2);
    const asked: number[] = [];

    await HTTP.create()
      .url(api.url)
      .route("status")
      .throwOnServerError(true)
      .retry({
        attempts: 2,
        backoff: "exponential",
        delay: (attempt) => {
          asked.push(attempt);
          return 60;
        },
      })
      .get();

    expect(asked).toEqual([1, 2]);
    for (const gap of api.gapsBetween("/status")) {
      expect(gap).toBeGreaterThanOrEqual(60 - EARLY);
    }
  });

  it("throws the last error once the attempts are used up", async () => {
    const api = await startFlakyApi(Number.POSITIVE_INFINITY);

    const error = await HTTP.create()
      .url(api.url)
      .route("status")
      .throwOnServerError(true)
      .retry({ attempts: 2, delay: 20, backoff: "fixed" })
      .get()
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HTTPError);
    expect((error as HTTPError).response?.status).toBe(503);
    expect((error as HTTPError).response?.data).toEqual({ error: "warming up" });
    // The original request plus two retries.
    expect(api.requests).toHaveLength(3);
  });
});

describe("retry: which failures are retried", () => {
  it("retries a connection that is reset mid-request", async () => {
    server = await startLocalServer(({ count }, res, req) => {
      if (count <= 2) {
        req.socket.destroy();
        return;
      }
      sendJson(res, 200, { ok: true });
    });

    const response = await HTTP.create()
      .url(server.url)
      .route("status")
      .retry({ attempts: 2, delay: 30, backoff: "fixed" })
      .returns<{ ok: boolean }>().get();

    expect(response.data).toEqual({ ok: true });
    expect(server.requests).toHaveLength(3);
  });

  it("retries a refused connection and then surfaces an HTTPTransportError", async () => {
    const url = await unusedLocalUrl();
    let sent = 0;

    const error = await HTTP.create()
      .url(url)
      .route("status")
      .onSend("count attempts", () => {
        sent += 1;
      })
      .retry({ attempts: 2, delay: 20, backoff: "exponential" })
      .get()
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HTTPTransportError);
    expect(sent).toBe(3);
  });

  it("does not retry a 5xx unless throwOnServerError is enabled: the response is returned", async () => {
    const api = await startFlakyApi(1);

    const response = await HTTP.create()
      .url(api.url)
      .route("status")
      .retry({ attempts: 3, delay: 20 })
      .get();

    expect(response.status).toBe(503);
    expect(api.requests).toHaveLength(1);
  });

  it.each([400, 404, 409, 422])("never retries a %i client error", async (status) => {
    server = await startLocalServer((_, res) => sendJson(res, status, { error: "client error" }));

    const response = await HTTP.create()
      .url(server.url)
      .route("orders")
      .throwOnServerError(true)
      .retry({ attempts: 3, delay: 20 })
      .post();

    expect(response.status).toBe(status);
    expect(server.requests).toHaveLength(1);
  });

  it("narrows what is retried with retryOn", async () => {
    // Retry only "503 Service Unavailable"; a 500 is treated as a real bug.
    server = await startLocalServer(({ count }, res) => {
      sendJson(res, count === 1 ? 503 : 500, { error: "server error" });
    });
    const seen: number[] = [];

    const error = await HTTP.create()
      .url(server.url)
      .route("status")
      .throwOnServerError(true)
      .retry({
        attempts: 5,
        delay: 20,
        backoff: "fixed",
        retryOn: ({ response }) => {
          seen.push(response?.status ?? 0);
          return response?.status === 503;
        },
      })
      .get()
      .catch((e: unknown) => e);

    expect((error as HTTPError).response?.status).toBe(500);
    expect(seen).toEqual([503, 500]);
    expect(server.requests).toHaveLength(2);
  });
});
