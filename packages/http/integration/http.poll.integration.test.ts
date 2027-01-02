/**
 * Playbook: polling with `HTTP.poll` against a real HTTP server.
 *
 * Each test starts a `node:http` server on an ephemeral loopback port and uses
 * the default fetch transport, so requests go through the whole client
 * pipeline (headers, hooks, retry, timeouts, response parsing) exactly as they
 * would against a real API.
 *
 * Timing assertions measure the gaps between requests as the server saw them.
 * Lower bounds are tight (a timer never fires early); upper bounds are loose
 * so that a busy CI machine does not cause failures.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { ServerResponse } from "node:http";
import { performance } from "node:perf_hooks";
import {
  HTTP,
  HTTPError,
  HTTPPollTimeoutError,
  HTTPTransportError,
  type HTTPPollContext,
  type HTTPPollOptions,
} from "../src/index";
import { sendJson, startLocalServer, type LocalServer } from "./support/local-server";

/** A timer may resolve up to a millisecond early relative to `performance.now()`. */
const EARLY = 5;
/** Allowance for scheduling and I/O on a loaded machine. */
const SLACK = 350;

type ExportStatus = "queued" | "running" | "completed" | "failed";

interface ExportJob {
  id: string;
  status: ExportStatus;
  downloadUrl?: string;
  error?: string;
}

let server: LocalServer | undefined;

afterEach(async () => {
  await server?.close();
  server = undefined;
});

/**
 * An export finishes `readyAfterMs` after its status is first read, so the
 * first read always reports it as still running.
 */
async function startExportApi(options: { readyAfterMs: number }) {
  const firstReadAt = new Map<string, number | undefined>();
  let nextId = 1;

  server = await startLocalServer(({ request }, res) => {
    if (request.method === "POST" && request.path === "/exports") {
      const id = `exp-${nextId++}`;
      firstReadAt.set(id, undefined);
      sendJson(res, 202, { id, status: "queued" } satisfies ExportJob, {
        location: `/exports/${id}`,
      });
      return;
    }

    const id = request.path.split("/")[2] ?? "";
    if (request.method === "GET" && firstReadAt.has(id)) {
      const started = firstReadAt.get(id) ?? request.at;
      firstReadAt.set(id, started);
      const done = request.at - started >= options.readyAfterMs;
      const job: ExportJob = done
        ? { id, status: "completed", downloadUrl: `/downloads/${id}.csv` }
        : { id, status: "running" };
      sendJson(res, 200, job);
      return;
    }

    sendJson(res, 404, { error: "not found" });
  });
  return server;
}

/** Answers GET requests for one path from a script, repeating the last entry. */
async function startScriptedJob(
  path: string,
  script: Array<(res: ServerResponse) => void>
) {
  server = await startLocalServer(({ count, request }, res) => {
    if (request.path !== path) {
      sendJson(res, 404, { error: "not found" });
      return;
    }
    const step = script[Math.min(count, script.length) - 1];
    step?.(res);
  });
  return server;
}

const job = (status: ExportStatus, extra: Partial<ExportJob> = {}) =>
  (res: ServerResponse) =>
    sendJson(res, 200, { id: "exp-1", status, ...extra } satisfies ExportJob);
const unavailable = (res: ServerResponse) =>
  sendJson(res, 503, { error: "status store unavailable" });
const hang = () => {
  // Never respond: the client must give up on its own.
};

describe("HTTP.poll: waiting for an eventually-consistent resource", () => {
  it("creates a job, then polls its status until the body says it is done", async () => {
    const api = await startExportApi({ readyAfterMs: 300 });
    const http = HTTP.create().url(api.url);
    const startedAt = performance.now();

    const created = await http.route("exports").returns<ExportJob>().post();
    expect(created.status).toBe(202);

    const seen: HTTPPollContext[] = [];
    const done = await http.route("exports", created.data.id).returns<ExportJob>().poll({
      until: (response, context) => {
        seen.push(context);
        return response.data.status === "completed";
      },
      interval: 100,
      timeout: 5_000,
    });

    // The resolved value is the response that satisfied the predicate.
    expect(done.status).toBe(200);
    expect(done.data).toEqual({
      id: "exp-1",
      status: "completed",
      downloadUrl: "/downloads/exp-1.csv",
    });

    // Every poll re-sent the same GET; the predicate saw each response once.
    const polls = api.requestsTo("/exports/exp-1");
    expect(polls.length).toBeGreaterThanOrEqual(2);
    expect(polls.every((r) => r.method === "GET")).toBe(true);
    expect(seen.map((c) => c.attempt)).toEqual(polls.map((_, i) => i + 1));

    // elapsedMs grows with each attempt, and polling lasted as long as the job.
    const elapsed = seen.map((c) => c.elapsedMs);
    expect([...elapsed].sort((a, b) => a - b)).toEqual(elapsed);
    expect(performance.now() - startedAt).toBeGreaterThanOrEqual(300 - EARLY);
  });

  it("accepts an async predicate, for example one that checks a second endpoint", async () => {
    let jobReads = 0;
    server = await startLocalServer(({ request }, res) => {
      if (request.path === "/exports/exp-1") {
        jobReads += 1;
        sendJson(res, 200, { id: "exp-1", status: jobReads >= 2 ? "completed" : "running" });
        return;
      }
      if (request.path === "/downloads/exp-1.csv") {
        // The file lags behind the job status by one more read.
        const ready = jobReads >= 3;
        res.writeHead(ready ? 200 : 404, { "content-type": "text/csv" });
        res.end(ready ? "id,total\n1,42\n" : "");
        return;
      }
      sendJson(res, 404, {});
    });
    const http = HTTP.create().url(server.url);

    const done = await http.route("exports", "exp-1").returns<ExportJob>().poll({
      until: async (response) => {
        if (response.data.status !== "completed") {
          return false;
        }
        const file = await http
          .route("downloads", "exp-1.csv")
          .returns<string>().get();
        return file.status === 200;
      },
      interval: 20,
      attempts: 10,
    });

    expect(done.data.status).toBe("completed");
    expect(jobReads).toBe(3);
    expect(server.requestsTo("/downloads/exp-1.csv")).toHaveLength(2);
  });

  it("polls with another method and a request body", async () => {
    // A search index that only returns the new document once it is indexed.
    server = await startLocalServer(({ count, request }, res) => {
      const { query } = JSON.parse(request.body) as { query: string };
      sendJson(res, 200, { query, hits: count >= 3 ? [{ id: "doc-9" }] : [] });
    });

    const result = await HTTP.create()
      .url(server.url)
      .route("search")
      .data({ query: "invoice 9" })
      .returns<{ query: string; hits: Array<{ id: string }> }>().poll({
        method: "POST",
        until: (response) => response.data.hits.length > 0,
        interval: 20,
        attempts: 5,
      });

    expect(result.data.hits).toEqual([{ id: "doc-9" }]);
    expect(server.requests).toHaveLength(3);
    for (const request of server.requests) {
      expect(request.method).toBe("POST");
      expect(JSON.parse(request.body)).toEqual({ query: "invoice 9" });
    }
  });
});

describe("HTTP.poll: giving up", () => {
  it("throws HTTPPollTimeoutError with the last response when the attempt budget runs out", async () => {
    const api = await startScriptedJob("/exports/exp-1", [job("queued"), job("running")]);

    const failure = await HTTP.create()
      .url(api.url)
      .route("exports", "exp-1")
      .returns<ExportJob>().poll({
        until: (response) => response.data.status === "completed",
        interval: 20,
        attempts: 3,
      })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(HTTPPollTimeoutError);
    expect(failure).toBeInstanceOf(HTTPError);
    const error = failure as HTTPPollTimeoutError;
    expect(error.reason).toBe("attempts");
    expect(error.attempts).toBe(3);
    expect(error.message).toContain("after 3 attempt(s)");
    expect(error.message).toContain("the maximum number of attempts was reached");
    expect(error.message).toContain("Last response status: 200");
    // The last response and the request are attached for diagnostics.
    expect(error.response?.data).toEqual({ id: "exp-1", status: "running" });
    expect(error.request.fullUrl).toBe(`${api.url}/exports/exp-1`);
    // Exactly `attempts` requests were sent.
    expect(api.requests).toHaveLength(3);
  });

  it("throws HTTPPollTimeoutError once the time budget is spent, without sleeping past it", async () => {
    const api = await startScriptedJob("/exports/exp-1", [job("running")]);
    const startedAt = performance.now();

    // The interval is longer than the whole budget: the second request is sent
    // at the deadline instead of a full interval later.
    const error = (await HTTP.create()
      .url(api.url)
      .route("exports", "exp-1")
      .returns<ExportJob>().poll({
        until: (response) => response.data.status === "completed",
        interval: 2_000,
        timeout: 300,
      })
      .catch((e: unknown) => e)) as HTTPPollTimeoutError;
    const tookMs = performance.now() - startedAt;

    expect(error).toBeInstanceOf(HTTPPollTimeoutError);
    expect(error.reason).toBe("timeout");
    expect(error.message).toContain("the timeout was reached");
    expect(error.attempts).toBe(2);
    expect(api.requests).toHaveLength(2);
    expect(error.elapsedMs).toBeGreaterThanOrEqual(300);
    expect(tookMs).toBeLessThan(300 + SLACK * 2);
  });

  it("fails fast when the predicate throws on a terminal failure state", async () => {
    const api = await startScriptedJob("/exports/exp-1", [
      job("running"),
      job("failed", { error: "disk full" }),
      job("completed"),
    ]);

    // Throwing from `until` stops polling immediately and propagates as-is,
    // instead of waiting for the whole timeout.
    const error = await HTTP.create()
      .url(api.url)
      .route("exports", "exp-1")
      .returns<ExportJob>().poll({
        until: (response) => {
          if (response.data.status === "failed") {
            throw new Error(`Export failed: ${response.data.error}`);
          }
          return response.data.status === "completed";
        },
        interval: 20,
        timeout: 10_000,
      })
      .catch((e: unknown) => e);

    expect(error).not.toBeInstanceOf(HTTPPollTimeoutError);
    expect((error as Error).message).toBe("Export failed: disk full");
    expect(api.requests).toHaveLength(2);
  });

  it("rejects a poll that has neither a timeout nor an attempts budget", async () => {
    server = await startLocalServer((_, res) => sendJson(res, 200, {}));

    await expect(
      HTTP.create()
        .url(server.url)
        .poll({ until: () => false } as unknown as HTTPPollOptions)
    ).rejects.toThrow("at least one of `timeout` or `attempts`");
    expect(server.requests).toHaveLength(0);
  });
});

describe("HTTP.poll: interval timing", () => {
  it("waits a fixed interval between requests; the interval is never multiplied", async () => {
    const api = await startScriptedJob("/exports/exp-1", [
      job("running"),
      job("running"),
      job("running"),
      job("running"),
      job("completed"),
    ]);

    await HTTP.create()
      .url(api.url)
      .route("exports", "exp-1")
      .returns<ExportJob>().poll({
        until: (response) => response.data.status === "completed",
        interval: 200,
        attempts: 10,
      });

    const gaps = api.gapsBetween("/exports/exp-1");
    expect(gaps).toHaveLength(4);
    for (const gap of gaps) {
      expect(gap).toBeGreaterThanOrEqual(200 - EARLY);
      // A multiplied interval would wait 600ms and 800ms before the last two requests.
      expect(gap).toBeLessThan(200 + SLACK);
    }
  });

  it("accepts an interval function for caller-controlled backoff between polls", async () => {
    const api = await startScriptedJob("/exports/exp-1", [
      job("running"),
      job("running"),
      job("running"),
      job("completed"),
    ]);

    await HTTP.create()
      .url(api.url)
      .route("exports", "exp-1")
      .returns<ExportJob>().poll({
        until: (response) => response.data.status === "completed",
        // Receives the attempt that was just evaluated: 50, 100, 200, ...
        interval: (attempt) => 50 * 2 ** (attempt - 1),
        timeout: 5_000,
      });

    const [first, second, third] = api.gapsBetween("/exports/exp-1") as [number, number, number];
    expect(first).toBeGreaterThanOrEqual(50 - EARLY);
    expect(second).toBeGreaterThanOrEqual(100 - EARLY);
    expect(third).toBeGreaterThanOrEqual(200 - EARLY);
  });
});

describe("HTTP.poll: composing with retry and per-request timeouts", () => {
  it("re-sends a poll request that failed with a 5xx without spending a poll attempt", async () => {
    const api = await startScriptedJob("/exports/exp-1", [
      job("running"),
      unavailable,
      job("running"),
      job("completed"),
    ]);
    const attempts: number[] = [];

    const done = await HTTP.create()
      .url(api.url)
      .route("exports", "exp-1")
      // 5xx responses only throw (and so only retry) with throwOnServerError.
      .throwOnServerError(true)
      .retry({ attempts: 2, delay: 25, backoff: "fixed" })
      .returns<ExportJob>().poll({
        until: (response, context) => {
          attempts.push(context.attempt);
          return response.data.status === "completed";
        },
        interval: 20,
        attempts: 3,
      });

    expect(done.data.status).toBe("completed");
    // Four HTTP requests, but only three poll attempts: the 503 was retried
    // inside the second attempt and never reached the predicate.
    expect(api.requests).toHaveLength(4);
    expect(attempts).toEqual([1, 2, 3]);
  });

  it("hands a 5xx response to the predicate when throwOnServerError is off", async () => {
    const api = await startScriptedJob("/exports/exp-1", [unavailable, job("completed")]);
    const statuses: number[] = [];

    const done = await HTTP.create()
      .url(api.url)
      .route("exports", "exp-1")
      .retry({ attempts: 3, delay: 10 })
      .returns<ExportJob>().poll({
        until: (response) => {
          statuses.push(response.status);
          return response.status === 200 && response.data.status === "completed";
        },
        interval: 20,
        attempts: 5,
      });

    expect(done.data.status).toBe("completed");
    // No retry happened: the 503 resolved normally and used a poll attempt.
    expect(statuses).toEqual([503, 200]);
    expect(api.requests).toHaveLength(2);
  });

  it("bounds a hung request with .timeout(ms) so retry can re-send it and polling continues", async () => {
    const api = await startScriptedJob("/exports/exp-1", [job("running"), hang, job("completed")]);
    // Each send is stamped on the client, before it leaves, so the count and the gaps do not depend on
    // when the server's event loop reads the request. The timeout is long enough that a loaded runner does
    // not abort the retry before the server has it: this test needs the retry to be answered.
    const sent: number[] = [];

    const done = await HTTP.create()
      .url(api.url)
      .route("exports", "exp-1")
      .onSend("stamp each send", () => {
        sent.push(performance.now());
      })
      .timeout(1000)
      .retry({ attempts: 1, delay: 0 })
      .returns<ExportJob>().poll({
        until: (response) => response.data.status === "completed",
        interval: 20,
        timeout: 5_000,
      });

    expect(done.data.status).toBe("completed");
    expect(sent).toHaveLength(3);
    // The retry was sent only after the hung request timed out: the gap from
    // the hung send to its retry covers the 1000ms timeout.
    const [, hung, retried] = sent as [number, number, number];
    expect(retried - hung).toBeGreaterThanOrEqual(1000 - EARLY);
  });

  it("propagates a request error that outlives the retry policy", async () => {
    const api = await startScriptedJob("/exports/exp-1", [job("running"), hang]);
    // The client settles each call once, with how many requests that call sent and its error. The server
    // may not see the retry before its 100ms timeout fires on a busy runner, so the count is taken here.
    const settled: Array<{ attempts: number; failed: boolean }> = [];

    const error = await HTTP.create()
      .url(api.url)
      .route("exports", "exp-1")
      .plugin({
        name: "record settled calls",
        onSettled: ({ exchange, error: failure }) => {
          settled.push({ attempts: exchange.attempt, failed: failure !== undefined });
        },
      })
      .timeout(100)
      .retry({ attempts: 1, delay: 0 })
      .returns<ExportJob>().poll({
        until: (response) => response.data.status === "completed",
        interval: 20,
        timeout: 5_000,
      })
      .catch((e: unknown) => e);

    // Not a poll timeout: the request itself failed and that error surfaces.
    expect(error).toBeInstanceOf(HTTPTransportError);
    // The failing call sent exactly two requests: the hung poll and its one retry, then the policy was spent.
    expect(settled.at(-1)).toEqual({ attempts: 2, failed: true });
    // Only the answered first poll is sure to reach the server: a busy runner can time out the hung one first.
    expect(api.requests.length).toBeGreaterThanOrEqual(1);
  });
});

describe("HTTP.poll: derived and shared client configuration", () => {
  it("uses the configuration of the derived client it is called on, without leaking it to the parent", async () => {
    const api = await startScriptedJob("/exports/exp-1", [
      job("running"),
      unavailable,
      job("completed"),
      unavailable,
    ]);
    const http = HTTP.create().url(api.url).sharedHeader("x-api-key", "key-1");

    // Derived: route, header, server-error handling and retry exist only here.
    await http
      .route("exports", "exp-1")
      .header("x-poll", "export-status")
      .throwOnServerError(true)
      .retry({ attempts: 1, delay: 10 })
      .returns<ExportJob>().poll({
        until: (response) => response.data.status === "completed",
        interval: 20,
        attempts: 5,
      });

    expect(api.requests).toHaveLength(3);
    for (const request of api.requests) {
      expect(request.path).toBe("/exports/exp-1");
      expect(request.headers["x-api-key"]).toBe("key-1");
      expect(request.headers["x-poll"]).toBe("export-status");
    }

    // The parent kept its own configuration: no retry, no x-poll header, and
    // the 503 resolves instead of throwing.
    const direct = await http.route("exports", "exp-1").get();
    expect(direct.status).toBe(503);
    expect(api.requests).toHaveLength(4);
    expect(api.requests[3]?.headers["x-poll"]).toBeUndefined();
  });

  it("inherits shared configuration set on the parent before deriving", async () => {
    const api = await startScriptedJob("/exports/exp-1", [unavailable, job("completed")]);
    const http = HTTP.create()
      .url(api.url)
      .sharedThrowOnServerError(true)
      .sharedRetry({ attempts: 2, delay: 10, backoff: "fixed" });

    const done = await http.route("exports", "exp-1").returns<ExportJob>().poll({
      until: (response) => response.data.status === "completed",
      interval: 20,
      attempts: 1,
    });

    // One poll attempt was enough because the shared retry absorbed the 503.
    expect(done.data.status).toBe("completed");
    expect(api.requests).toHaveLength(2);
  });

  it("re-evaluates dynamic headers for every poll request", async () => {
    const api = await startScriptedJob("/exports/exp-1", [
      job("running"),
      job("running"),
      job("completed"),
    ]);
    let issued = 0;

    await HTTP.create()
      .url(api.url)
      // For example a short-lived token that must be refreshed during a long poll.
      .sharedHeader("authorization", () => `Bearer token-${++issued}`)
      .route("exports", "exp-1")
      .returns<ExportJob>().poll({
        until: (response) => response.data.status === "completed",
        interval: 20,
        attempts: 5,
      });

    expect(api.requests.map((r) => r.headers.authorization)).toEqual([
      "Bearer token-1",
      "Bearer token-2",
      "Bearer token-3",
    ]);
  });

  it("leaves the client reusable: one derived client can poll several resources in turn", async () => {
    const reads = new Map<string, number>();
    server = await startLocalServer(({ request }, res) => {
      const count = (reads.get(request.path) ?? 0) + 1;
      reads.set(request.path, count);
      const id = request.path.split("/")[2];
      sendJson(res, 200, { id, status: count >= 2 ? "completed" : "running" });
    });
    const exports = HTTP.create().url(server.url).route("exports");

    const waitFor = (id: string) =>
      exports.route(id).returns<ExportJob>().poll({
        until: (response) => response.data.status === "completed",
        interval: 20,
        attempts: 5,
      });

    const [a, b] = await Promise.all([waitFor("exp-a"), waitFor("exp-b")]);
    expect(a.data).toEqual({ id: "exp-a", status: "completed" });
    expect(b.data).toEqual({ id: "exp-b", status: "completed" });
    expect(reads).toEqual(
      new Map([
        ["/exports/exp-a", 2],
        ["/exports/exp-b", 2],
      ])
    );
  });
});
