import { sharedState } from "@autometa/errors";
import { literalPathSymbol } from "../http";
import { AsyncLocalStorage } from "node:async_hooks";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { assertValidRecord } from "@autometa/messages/testing";

import { HTTP } from "../http";
import type { HTTPRequest } from "../http-request";
import { HTTP_EXCHANGE_MEDIA_TYPE, HTTP_EXCHANGE_STRICT_SCHEMA, type HttpExchangeRecord } from "../ledger/record";
import { ledgerPlugin, scenarioExchanges } from "../ledger/ledger";
import type { HttpSpec, HttpSpecMatch } from "../spec";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../types";

/**
 * A stand-in for the executor's attach API (the shared state `@autometa/executor/attach-api`), the seam the ledger
 * reads: a context per running step, and an `attach` that records what it is given. The real
 * executor is covered by its own test and by the end-to-end run in `examples/cli-tags-dry-run`.
 */
interface FakeContext {
  readonly pickle?: { id: string; name: string };
  readonly step?: { id: string; keyword: string; text: string };
  readonly hook?: unknown;
}
interface Attached {
  readonly mediaType: string;
  readonly body: string;
  readonly context: FakeContext;
}

const attachApi = sharedState<unknown>("@autometa/executor/attach-api", 1, "@autometa/http");
const storage = new AsyncLocalStorage<{ context: FakeContext; closed: boolean }>();
let attached: Attached[] = [];

function installFakeRunner() {
  attachApi.set({
    tryGetAttachmentContext: () => {
      const active = storage.getStore();
      return active && !active.closed ? active.context : undefined;
    },
    attach: async (body: string, mediaType: string) => {
      const active = storage.getStore();
      if (active && !active.closed) {
        attached.push({ mediaType, body, context: active.context });
      }
    },
  });
}

function uninstallFakeRunner() {
  attachApi.clear();
}

/** Runs `run` as the step `text` of `pickle`, the way the executor wraps a step handler. */
async function inStep<T>(
  pickle: { id: string; name: string },
  step: { id: string; keyword: string; text: string },
  run: () => Promise<T>
): Promise<T> {
  const active = { context: { pickle, step } as FakeContext, closed: false };
  try {
    return await storage.run(active, run);
  } finally {
    active.closed = true;
  }
}

// A new object for each test, as the executor makes one per scenario run: the ledger keys on it.
let PICKLE = { id: "pickle-1", name: "Order a coffee" };
const STEP = { id: "step-1", keyword: "When ", text: "I order an espresso" };

type Reply = { status: number; data?: unknown; type?: string } | Error;

function transportOf(replies: Reply[], seen: HTTPRequest<unknown>[] = []): HTTPTransport {
  let call = 0;
  return {
    async send<TRequest, TResponse>(
      request: HTTPRequest<TRequest>,
      _options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      seen.push(request as HTTPRequest<unknown>);
      const reply = replies[Math.min(call, replies.length - 1)];
      call += 1;
      if (reply instanceof Error) {
        throw reply;
      }
      return {
        status: (reply?.status ?? 200) as StatusCode,
        statusText: "",
        headers: { "content-type": reply?.type ?? "application/json" },
        data: (reply && "data" in reply ? reply.data : { ok: true }) as unknown as TResponse,
      };
    },
  };
}

function clientOf(replies: Reply[]) {
  return HTTP.create({ transport: transportOf(replies), plugins: [ledgerPlugin()] }).url("https://api.example.test");
}

function recordsAttached(): HttpExchangeRecord[] {
  return attached
    .filter((entry) => entry.mediaType === HTTP_EXCHANGE_MEDIA_TYPE)
    .map((entry) => JSON.parse(entry.body) as HttpExchangeRecord);
}

beforeEach(() => {
  PICKLE = { id: "pickle-1", name: "Order a coffee" };
  attached = [];
  installFakeRunner();
});
afterEach(uninstallFakeRunner);

describe("the ledger plugin, in a run", () => {
  it("attaches one record to the running step, with the step and scenario it was made in", async () => {
    const http = clientOf([{ status: 201 }]);

    await inStep(PICKLE, STEP, () => http.route("v1", "orders").param("dryRun", "true").post({}));

    expect(attached).toHaveLength(1);
    expect(attached[0]?.mediaType).toBe("application/vnd.autometa.http-exchange+json");
    const record = recordsAttached()[0] as HttpExchangeRecord;
    assertValidRecord(HTTP_EXCHANGE_STRICT_SCHEMA, record);
    expect(record).toEqual({
      version: 1,
      method: "POST",
      match: "undocumented",
      status: 201,
      durationMs: expect.any(Number),
      attempts: 1,
      params: { query: ["dryRun"], header: [] },
      step: { id: "step-1", keyword: "When", text: "I order an espresso" },
      fields: ["ok:boolean"],
    });
  });

  it("lists header and query parameter names, lower-cased and sorted, and never their values", async () => {
    const http = clientOf([{ status: 200, data: { secretReply: "reply-value-4411" } }])
      .header("Authorization", "Bearer token-value-9921")
      .header("X-Api-Key", "key-value-7731");

    await inStep(PICKLE, STEP, () =>
      http
        .route("orders")
        .param("customer", "customer-value-5521")
        .param("expand", ["items", "payments"])
        .header("X-Trace", "trace-value-3301")
        .post({ cardNumber: "body-value-8841" })
    );

    const [record] = recordsAttached();
    expect(record?.params).toEqual({
      query: ["customer", "expand"],
      header: ["authorization", "x-api-key", "x-trace"],
    });
    const text = attached[0]?.body ?? "";
    for (const value of ["token-value", "key-value", "trace-value", "customer-value", "items", "body-value", "reply-value"]) {
      expect(text).not.toContain(value);
    }
  });

  it("records the path template when the request has one", async () => {
    // The client does not set `template` yet (path templates are design HC3); a plugin that runs
    // before the ledger can.
    const http = HTTP.create({
      transport: transportOf([{ status: 200 }]),
      plugins: [{ onRequest: ({ request }) => void (request.template = "/v1/orders/{id}") }, ledgerPlugin()],
    }).url("https://api.example.test");

    await inStep(PICKLE, STEP, () => http.route("v1", "orders", 42).get());

    expect(recordsAttached()[0]?.template).toBe("/v1/orders/{id}");
  });

  it("lists the names a request carried when it was sent, after onSend hooks added or removed some", async () => {
    const http = clientOf([{ status: 200 }])
      .header("X-Removed", "gone")
      .onSend("sign", (request) => {
        request.headers["x-signature"] = "signature-value-6612";
        request.params.page = 2;
        delete request.headers["X-Removed"];
        request.template = "/v1/orders";
      });

    await inStep(PICKLE, STEP, () => http.route("orders").get());

    const [record] = recordsAttached();
    expect(record).toMatchObject({
      template: "/v1/orders",
      params: { query: ["page"], header: ["x-signature"] },
    });
    expect(attached[0]?.body).not.toContain("signature-value");
  });

  it("lists the headers of the per-call headers option, which the transports merge over the request's own", async () => {
    const http = clientOf([{ status: 200 }]).header("X-Removed", "old").header("Accept", "application/json");

    await inStep(PICKLE, STEP, () =>
      http.route("orders").post({ headers: { "X-Removed": null, "X-Added": "new-value-5521" } })
    );

    expect(recordsAttached()[0]?.params.header).toEqual(["accept", "x-added"]);
    expect(attached[0]?.body).not.toContain("new-value");
  });

  it("settles a call that is cancelled while it waits to retry, with the attempts actually sent", async () => {
    const controller = new AbortController();
    const http = clientOf([new Error("reset")])
      .abortSignal(controller.signal)
      .retry({
        attempts: 2,
        // The caller gives up during the backoff, before the second attempt starts.
        delay: () => {
          controller.abort();
          return 0;
        },
      });

    await expect(inStep(PICKLE, STEP, () => http.route("orders").get())).rejects.toMatchObject({
      name: "HTTPTransportError",
    });

    const records = recordsAttached();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ method: "GET", attempts: 1, error: { type: "HTTPTransportError" } });
    expect(records[0]?.status).toBeUndefined();
    assertValidRecord(HTTP_EXCHANGE_STRICT_SCHEMA, records[0]);
  });

  it("settles a call when a retry callback rejects: the delay, or retryOn", async () => {
    const delayRejects = clientOf([new Error("reset")]).retry({
      attempts: 2,
      delay: () => Promise.reject(new Error("delay failed")),
    });
    const retryOnThrows = clientOf([new Error("reset")]).retry({
      attempts: 2,
      delay: () => 0,
      retryOn: () => {
        throw new Error("retryOn failed");
      },
    });

    await expect(inStep(PICKLE, STEP, () => delayRejects.route("a").get())).rejects.toThrow("delay failed");
    await expect(inStep(PICKLE, STEP, () => retryOnThrows.route("b").get())).rejects.toThrow("retryOn failed");

    expect(recordsAttached()).toEqual([
      expect.objectContaining({ attempts: 1, error: { type: "Error" } }),
      expect.objectContaining({ attempts: 1, error: { type: "Error" } }),
    ]);
  });

  it("settles a call whose retry cannot start because a header factory fails", async () => {
    let calls = 0;
    const http = clientOf([new Error("reset")])
      .header("X-Token", () => {
        calls += 1;
        if (calls > 1) {
          throw new Error("token service is down");
        }
        return "token-value-1234";
      })
      .retry({ attempts: 1, delay: () => 0 });

    await expect(inStep(PICKLE, STEP, () => http.route("orders").get())).rejects.toThrow(/token service is down/u);

    expect(recordsAttached()).toEqual([
      expect.objectContaining({ attempts: 1, params: { query: [], header: ["x-token"] }, error: { type: "Error" } }),
    ]);
    expect(attached[0]?.body).not.toContain("token-value");
  });

  it("counts retries as attempts of one record", async () => {
    // A dropped connection, then a 503 (which throws once throwOnServerError is on), then success.
    const http = clientOf([new Error("connection reset"), { status: 503 }, { status: 200 }])
      .throwOnServerError(true)
      .retry({ attempts: 2, delay: () => 0 });

    await inStep(PICKLE, STEP, () => http.route("orders").get());

    const records = recordsAttached();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ attempts: 3, status: 200 });
    expect(records[0]?.error).toBeUndefined();
  });

  it("records the status of a call that failed with a response, once, after the retries are spent", async () => {
    const http = clientOf([{ status: 503 }]).throwOnServerError(true).retry({ attempts: 1, delay: () => 0 });

    await expect(inStep(PICKLE, STEP, () => http.route("orders").get())).rejects.toThrow(/503/u);

    const records = recordsAttached();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ attempts: 2, status: 503 });
    expect(records[0]?.error).toBeUndefined();
    assertValidRecord(HTTP_EXCHANGE_STRICT_SCHEMA, records[0]);
  });

  it("records a call that never got a response with the error's class and no status or message", async () => {
    const http = clientOf([new Error("connect ECONNREFUSED 10.0.0.12:443")]);

    await expect(inStep(PICKLE, STEP, () => http.route("orders").get())).rejects.toThrow();

    const [record] = recordsAttached();
    expect(record).toMatchObject({ method: "GET", attempts: 1, error: { type: "HTTPTransportError" } });
    expect(record?.status).toBeUndefined();
    expect(attached[0]?.body).not.toContain("ECONNREFUSED");
    expect(attached[0]?.body).not.toContain("10.0.0.12");
    assertValidRecord(HTTP_EXCHANGE_STRICT_SCHEMA, record);
  });

  it("records a response that failed schema validation with its status", async () => {
    const http = clientOf([{ status: 200, data: { id: "not-a-number" } }]);
    const schema = { parse: (data: unknown) => { throw new Error(`bad ${JSON.stringify(data)}`); } };

    await expect(inStep(PICKLE, STEP, () => http.route("orders").schema(schema, 200).get())).rejects.toThrow();

    expect(recordsAttached()).toEqual([expect.objectContaining({ status: 200, attempts: 1 })]);
  });

  it("makes two records for two calls, also when they run at the same time", async () => {
    const http = clientOf([{ status: 200 }]);

    await inStep(PICKLE, STEP, async () => {
      await Promise.all([http.route("a").get(), http.route("b").post({}), http.route("c").delete()]);
    });

    expect(recordsAttached().map((record) => record.method).sort()).toEqual(["DELETE", "GET", "POST"]);
  });

  it("applies to every client derived from the one that has it", async () => {
    const base = clientOf([{ status: 200 }]);
    const derived = base.route("v1").header("X-Tenant", "t1");

    await inStep(PICKLE, STEP, () => derived.get());

    expect(recordsAttached()[0]?.params.header).toEqual(["x-tenant"]);
  });

  it("attaches to the hook that is running when there is no step", async () => {
    const http = clientOf([{ status: 204 }]);
    const active = { context: { pickle: PICKLE, hook: { id: "hook-1" } } as FakeContext, closed: false };

    await storage.run(active, () => http.route("seed").post({}));

    const [record] = recordsAttached();
    expect(record).toMatchObject({ method: "POST", status: 204 });
    expect(record?.step).toBeUndefined();
    assertValidRecord(HTTP_EXCHANGE_STRICT_SCHEMA, record);
  });

  it("records nothing for a call that finishes after its step has ended", async () => {
    const http = clientOf([{ status: 200 }]);
    let pending: Promise<unknown> | undefined;

    await inStep(PICKLE, STEP, async () => {
      // Not awaited: the step is over before the response arrives.
      pending = (async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return http.route("slow").get();
      })();
    });
    await pending;

    expect(attached).toEqual([]);
  });

  it("makes one record of the whole call when a later plugin throws after the response and the call is retried", async () => {
    // A plugin after the ledger fails the first response; a custom retryOn retries it. The ledger
    // must not close the record on that intermediate response.
    let responses = 0;
    const http = HTTP.create({
      transport: transportOf([{ status: 200 }, { status: 201 }]),
      plugins: [
        ledgerPlugin(),
        {
          onResponse() {
            responses += 1;
            if (responses === 1) {
              throw new Error("a later plugin failed");
            }
          },
        },
      ],
    })
      .url("https://api.example.test")
      .retry({ attempts: 1, delay: () => 0, retryOn: () => true });

    const response = await inStep(PICKLE, STEP, () => http.route("orders").get());

    expect(response.status).toBe(201);
    expect(recordsAttached()).toHaveLength(1);
    expect(recordsAttached()[0]).toMatchObject({ attempts: 2, status: 201 });
  });

  it("keeps the record when a later plugin throws after the response and nothing retries", async () => {
    const http = HTTP.create({
      transport: transportOf([{ status: 200 }]),
      plugins: [
        ledgerPlugin(),
        {
          onResponse() {
            throw new Error("a later plugin failed");
          },
        },
      ],
    }).url("https://api.example.test");

    await expect(inStep(PICKLE, STEP, () => http.route("orders").get())).rejects.toThrow("a later plugin failed");

    expect(recordsAttached()).toHaveLength(1);
    expect(recordsAttached()[0]).toMatchObject({ status: 200, attempts: 1 });
  });

  it("keeps the status when the response arrived but an onReceive hook failed", async () => {
    const http = clientOf([{ status: 202 }]).onReceive("reject everything", () => {
      throw new Error("hook failed");
    });

    await expect(inStep(PICKLE, STEP, () => http.route("orders").get())).rejects.toThrow();

    const [record] = recordsAttached();
    expect(record).toMatchObject({ status: 202, attempts: 1 });
    expect(record?.error).toBeUndefined();
  });

  it("keeps the status when the body could not be read as JSON", async () => {
    const http = clientOf([{ status: 200, data: "this is not json" }]);

    await expect(inStep(PICKLE, STEP, () => http.route("orders").get())).rejects.toThrow();

    expect(recordsAttached()).toEqual([expect.objectContaining({ status: 200 })]);
  });
});

describe("the response body's field shape", () => {
  const BODY = {
    data: { id: "ord-secret-7731", total: 4417.25, items: [{ sku: "latte" }, { sku: "mocha", legacyId: 9 }] },
    byEmail: { "ana@example.test": { seen: true } },
  };

  it("records paths and types of a JSON body, never a value", async () => {
    const http = clientOf([{ status: 200, data: BODY }]);

    await inStep(PICKLE, STEP, () => http.route("orders").get());

    const [record] = recordsAttached();
    expect(record?.fields).toEqual([
      "byEmail:object",
      "byEmail.*:object",
      "byEmail.*.seen:boolean",
      "data:object",
      "data.id:string",
      "data.items:array",
      "data.items[]:object",
      "data.items[].legacyId:number",
      "data.items[].sku:string",
      "data.total:number",
    ]);
    expect(record?.fieldsTruncated).toBeUndefined();
    assertValidRecord(HTTP_EXCHANGE_STRICT_SCHEMA, record);
    const text = attached[0]?.body ?? "";
    for (const value of ["ord-secret", "latte", "mocha", "ana@", "example.test", "4417.25"]) {
      expect(text).not.toContain(value);
    }
  });

  it("records what arrived, not what a validator or an onReceive hook made of it", async () => {
    // A validator that strips unknown fields, and a hook that rewrites the body: both run after.
    const stripping = { parse: (data: unknown) => ({ id: (data as { data: { id: string } }).data.id }) };
    const validated = clientOf([{ status: 200, data: BODY }]);
    const rewritten = clientOf([{ status: 200, data: BODY }]).onReceive("rewrite", (response) => {
      (response as { data: unknown }).data = { rewritten: true };
    });

    const response = await inStep(PICKLE, STEP, () => validated.route("orders").schema(stripping, 200).get());
    await inStep(PICKLE, STEP, () => rewritten.route("orders").get());

    expect(response.data).toEqual({ id: "ord-secret-7731" });
    const [afterValidator, afterHook] = recordsAttached();
    expect(afterValidator?.fields).toContain("data.items[].legacyId:number");
    expect(afterHook?.fields).toContain("data.items[].legacyId:number");
    expect(afterHook?.fields).not.toContain("rewritten:boolean");
  });

  it("marks a body the caps cut", async () => {
    const wide = { rows: Array.from({ length: 6 }, (_, row) => Object.fromEntries(Array.from({ length: 45 }, (_, field) => [`f${String.fromCharCode(97 + row)}${String.fromCharCode(97 + (field % 26))}${String.fromCharCode(97 + Math.floor(field / 26))}`, 1]))) };
    const http = clientOf([{ status: 200, data: wide }]);

    await inStep(PICKLE, STEP, () => http.route("orders").get());

    const [record] = recordsAttached();
    expect(record?.fields).toHaveLength(200);
    // rows, rows[] and 270 distinct names, 72 over the limit.
    expect(record?.fieldsTruncated).toBe(72);
    assertValidRecord(HTTP_EXCHANGE_STRICT_SCHEMA, record);
  });

  it.each([
    ["an empty body", null, undefined],
    ["plain text", "created", "text/plain"],
    ["a text body that looks like JSON", '{"id":"ord_1"}', "text/plain"],
    ["a binary body", new Uint8Array([0x89, 0x50, 0x4e, 0x47]), "image/png"],
  ])("leaves fields out for %s", async (_name, data, type) => {
    const client = HTTP.create({
      transport: transportOf([{ status: 201, data, ...(type ? { type } : {}) }]),
      plugins: [ledgerPlugin()],
    }).url("https://api.example.test");

    await inStep(PICKLE, STEP, () => client.route("orders").get());

    expect(recordsAttached()[0]).toMatchObject({ status: 201 });
    expect(recordsAttached()[0]).not.toHaveProperty("fields");
  });

  it("uses the final attempt's body, and none when the final attempt got no response", async () => {
    // A plugin after the ledger rejects the first response, and retryOn retries it.
    const failFirst = () => {
      let seen = 0;
      return {
        onResponse() {
          seen += 1;
          if (seen === 1) throw new Error("rejected by a later plugin");
        },
      };
    };
    const retried = HTTP.create({
      transport: transportOf([{ status: 200, data: { first: 1 } }, { status: 200, data: { second: "x" } }]),
      plugins: [ledgerPlugin(), failFirst()],
    })
      .url("https://api.example.test")
      .retry({ attempts: 1, delay: () => 0, retryOn: () => true });
    const flaky = HTTP.create({
      transport: transportOf([{ status: 200, data: { first: 1 } }, new Error("reset")]),
      plugins: [ledgerPlugin(), failFirst()],
    })
      .url("https://api.example.test")
      .retry({ attempts: 1, delay: () => 0, retryOn: () => true });

    await inStep(PICKLE, STEP, () => retried.route("a").get());
    await inStep(PICKLE, STEP, () => flaky.route("b").get().catch(() => undefined));

    const [afterRetry, afterFailure] = recordsAttached();
    expect(afterRetry).toMatchObject({ attempts: 2, fields: ["second:string"] });
    expect(afterFailure).toMatchObject({ attempts: 2, error: { type: "HTTPTransportError" } });
    expect(afterFailure).not.toHaveProperty("fields");
  });
});

describe("the exchange info a plugin receives", () => {
  it("is the same key with a rising attempt number across the retries of one call, and a new key for the next call", async () => {
    const seen: { phase: string; key: object | undefined; attempt: number | undefined }[] = [];
    const watcher = {
      onRequest: ({ exchange }: { exchange?: { key: object; attempt: number } }) =>
        void seen.push({ phase: "request", key: exchange?.key, attempt: exchange?.attempt }),
      onResponse: ({ exchange }: { exchange?: { key: object; attempt: number } }) =>
        void seen.push({ phase: "response", key: exchange?.key, attempt: exchange?.attempt }),
    };
    const http = HTTP.create({
      transport: transportOf([new Error("reset"), { status: 200 }]),
      plugins: [watcher],
    })
      .url("https://api.example.test")
      .retry({ attempts: 1, delay: () => 0 });

    await http.get();
    await http.get();

    expect(seen.map((entry) => `${entry.phase}:${entry.attempt}`)).toEqual([
      "request:1",
      "request:2",
      "response:2",
      "request:1",
      "response:1",
    ]);
    expect(seen[0]?.key).toBeDefined();
    expect(seen[1]?.key).toBe(seen[0]?.key);
    expect(seen[2]?.key).toBe(seen[0]?.key);
    expect(seen[3]?.key).not.toBe(seen[0]?.key);
  });
});

describe("onSettled", () => {
  type Settled = { attempt: number; status: number | undefined; error: unknown };

  function watching(settled: Settled[], reply: Reply[], retry = false) {
    let client = HTTP.create({
      transport: transportOf(reply),
      plugins: [
        {
          onSettled: ({ exchange, response, error }) => void settled.push({ attempt: exchange.attempt, status: response?.status, error }),
        },
      ],
    }).url("https://api.example.test");
    if (retry) {
      client = client.throwOnServerError(true).retry({ attempts: 2, delay: () => 0 });
    }
    return client;
  }

  it("fires once for a call that succeeded, with its response", async () => {
    const settled: Settled[] = [];

    await watching(settled, [{ status: 204 }]).get();

    expect(settled).toEqual([{ attempt: 1, status: 204, error: undefined }]);
  });

  it("fires once after the last attempt, not for the attempts that were retried", async () => {
    const settled: Settled[] = [];

    await watching(settled, [new Error("reset"), { status: 503 }, { status: 200 }], true).get();

    expect(settled).toEqual([{ attempt: 3, status: 200, error: undefined }]);
  });

  it("fires once with the error, and the response when one arrived, after a call that failed", async () => {
    const withResponse: Settled[] = [];
    const withoutResponse: Settled[] = [];

    await expect(watching(withResponse, [{ status: 500 }], true).get()).rejects.toThrow(/500/u);
    await expect(watching(withoutResponse, [new Error("reset")]).get()).rejects.toThrow();

    expect(withResponse).toHaveLength(1);
    expect(withResponse[0]).toMatchObject({ attempt: 3, status: 500 });
    expect(withResponse[0]?.error).toMatchObject({ name: "HTTPServerError" });
    expect(withoutResponse).toHaveLength(1);
    expect(withoutResponse[0]).toMatchObject({ attempt: 1, status: undefined });
    expect(withoutResponse[0]?.error).toMatchObject({ name: "HTTPTransportError" });
  });

  it("still fires when an onError plugin throws, and the caller sees that error", async () => {
    const settled: Settled[] = [];
    const http = HTTP.create({
      transport: transportOf([new Error("reset")]),
      plugins: [
        {
          onError() {
            throw new Error("onError failed");
          },
          onSettled: ({ exchange }) => void settled.push({ attempt: exchange.attempt, status: undefined, error: undefined }),
        },
      ],
    });

    await expect(http.url("https://api.example.test").get()).rejects.toThrow("onError failed");

    expect(settled).toHaveLength(1);
  });

  it("fires, with the attempts sent, when the caller cancels during the backoff before a retry", async () => {
    const settled: Settled[] = [];
    const controller = new AbortController();
    const http = watching(settled, [new Error("reset")])
      .abortSignal(controller.signal)
      .retry({ attempts: 2, delay: () => (controller.abort(), 0) });

    await expect(http.get()).rejects.toThrow();

    expect(settled).toHaveLength(1);
    expect(settled[0]).toMatchObject({ attempt: 1, status: undefined, error: { name: "HTTPTransportError" } });
  });

  it("does not retry a call because an onSettled plugin threw after a success", async () => {
    let sent = 0;
    const counting: HTTPTransport = {
      async send<TRequest, TResponse>(
        _request: HTTPRequest<TRequest>,
        _options: HTTPAdditionalOptions<Record<string, unknown>>
      ): Promise<HTTPTransportResponse<TResponse>> {
        sent += 1;
        return { status: 200 as StatusCode, statusText: "", headers: {}, data: { ok: true } as unknown as TResponse };
      },
    };
    const http = HTTP.create({
      transport: counting,
      plugins: [
        {
          onSettled() {
            throw new Error("onSettled failed");
          },
        },
      ],
    })
      .url("https://api.example.test")
      .retry({ attempts: 2, delay: () => 0, retryOn: () => true });

    await expect(http.get()).rejects.toThrow("onSettled failed");

    expect(sent).toBe(1);
  });
});

describe("scenarioExchanges", () => {
  it("returns the records of the scenario so far, across its steps, oldest first", async () => {
    const http = clientOf([{ status: 200 }]);
    const seen: string[][] = [];

    await inStep(PICKLE, STEP, () => http.route("a").get());
    await inStep(PICKLE, { id: "step-2", keyword: "Then ", text: "I look again" }, async () => {
      await http.route("b").post({});
      seen.push(scenarioExchanges().map((record) => `${record.method} ${record.step?.id}`));
    });

    expect(seen).toEqual([["GET step-1", "POST step-2"]]);
  });

  it("keeps scenarios apart", async () => {
    const http = clientOf([{ status: 200 }]);
    const other = { id: "pickle-2", name: "Order a tea" };

    await inStep(PICKLE, STEP, () => http.route("a").get());
    const inOther = await inStep(other, STEP, async () => {
      await http.route("b").delete();
      return scenarioExchanges();
    });

    expect(inOther.map((record) => record.method)).toEqual(["DELETE"]);
  });

  it("is empty outside a run, and returns a copy", async () => {
    const http = clientOf([{ status: 200 }]);
    expect(scenarioExchanges()).toEqual([]);

    await inStep(PICKLE, STEP, async () => {
      await http.route("a").get();
      const first = scenarioExchanges() as HttpExchangeRecord[];
      first.length = 0;
      expect(scenarioExchanges()).toHaveLength(1);
    });
  });
});

describe("the ledger plugin, outside a run", () => {
  it("does nothing: the client works as before and no seam is touched", async () => {
    uninstallFakeRunner();
    const seen: HTTPRequest<unknown>[] = [];
    const http = HTTP.create({ transport: transportOf([{ status: 200, data: { ok: true } }], seen), plugins: [ledgerPlugin()] })
      .url("https://api.example.test");

    const response = await http.route("orders").returns<{ ok: boolean }>().get();

    expect(response.status).toBe(200);
    expect(response.data).toEqual({ ok: true });
    expect(seen).toHaveLength(1);
    expect(scenarioExchanges()).toEqual([]);
    expect(attached).toEqual([]);
  });

  it("does nothing when a runner is loaded but no step is running", async () => {
    const http = clientOf([{ status: 200 }]);

    await http.route("orders").get();

    expect(attached).toEqual([]);
  });

  it("does nothing in a hook that has no scenario", async () => {
    const http = clientOf([{ status: 200 }]);
    const active = { context: { hook: { id: "feature-hook" } } as FakeContext, closed: false };

    await storage.run(active, () => http.route("orders").get());

    expect(attached).toEqual([]);
  });

  it("lets a failing call fail exactly as it would without the ledger", async () => {
    const http = clientOf([new Error("boom")]);

    await expect(http.route("orders").get()).rejects.toMatchObject({ name: "HTTPTransportError" });
  });
});

describe("a spec attached to the client", () => {
  /** A spec with two operations; the calls it was asked about are kept. */
  function fakeSpec(overrides: Partial<Record<string, HttpSpecMatch>> = {}) {
    const asked: { method: string; path: string }[] = [];
    const spec: HttpSpec = {
      name: "cafe",
      hash: "sha256:abc123",
      match(method, path) {
        asked.push({ method, path });
        if (method === "GET" && path.startsWith("/v1/orders/")) {
          return overrides.byId ?? { operationId: "getOrder", template: "/v1/orders/{orderId}", ambiguous: false };
        }
        return undefined;
      },
    };
    return { spec, asked };
  }

  function clientWith(spec: HttpSpec | undefined) {
    return HTTP.create({
      transport: transportOf([{ status: 200 }]),
      plugins: [ledgerPlugin()],
      ...(spec ? { spec } : {}),
    }).url("https://api.example.test/base");
  }

  it("names the operation and the spec, and records the template, never the path that was requested", async () => {
    const { spec, asked } = fakeSpec();
    const http = clientWith(spec);

    await inStep(PICKLE, STEP, () => http.route("v1", "orders", "ord_8841").param("expand", "items").get());

    const [record] = recordsAttached();
    assertValidRecord(HTTP_EXCHANGE_STRICT_SCHEMA, record);
    expect(record).toMatchObject({
      spec: "cafe",
      specHash: "sha256:abc123",
      operationId: "getOrder",
      template: "/v1/orders/{orderId}",
      match: "matched",
    });
    expect(record).not.toHaveProperty("ambiguous");
    // The matcher is asked for the path relative to the base URL: no host, no base path, no query.
    expect(asked).toEqual([{ method: "GET", path: "/v1/orders/ord_8841" }]);
    expect(attached[0]?.body).not.toContain("ord_8841");
    expect(attached[0]?.body).not.toContain("api.example.test");
  });

  it("records a QUERY call as QUERY and asks the spec about it by that method", async () => {
    const asked: { method: string; path: string }[] = [];
    const spec: HttpSpec = {
      name: "cafe",
      hash: "sha256:abc123",
      match(method, path) {
        asked.push({ method, path });
        return method === "QUERY" && path === "/v1/orders/search"
          ? { operationId: "searchOrders", template: "/v1/orders/search", ambiguous: false }
          : undefined;
      },
    };

    await inStep(PICKLE, STEP, () => clientWith(spec).route("v1", "orders", "search").data({ status: "open" }).query());

    const [record] = recordsAttached();
    assertValidRecord(HTTP_EXCHANGE_STRICT_SCHEMA, record);
    expect(record).toMatchObject({ method: "QUERY", operationId: "searchOrders", match: "matched" });
    expect(asked).toEqual([{ method: "QUERY", path: "/v1/orders/search" }]);
    expect(attached[0]?.body).not.toContain("open");
  });

  it("matches technical literal paths including empty segments", async () => {
    const { spec, asked } = fakeSpec();
    await inStep(PICKLE, STEP, () => clientWith(spec).route("v1")[literalPathSymbol]("/orders//ord_1/").get());
    expect(asked).toEqual([{ method: "GET", path: "/v1/orders//ord_1/" }]);
    expect(recordsAttached()[0]).toMatchObject({ operationId: "getOrder", match: "matched" });
  });

  it("hands the spec a clean path: slashes at the ends of route segments make no empty segments", async () => {
    const { spec, asked } = fakeSpec();

    await inStep(PICKLE, STEP, () => clientWith(spec).route("/v1/", "orders/", "/ord_1").get());

    expect(asked).toEqual([{ method: "GET", path: "/v1/orders/ord_1" }]);
  });

  it("writes a ? or # inside a segment as path data, as the request URL does, so it is not taken for a query", async () => {
    const { spec, asked } = fakeSpec();

    await inStep(PICKLE, STEP, () => clientWith(spec).route("files", "report?one#two.json").get());

    expect(asked).toEqual([{ method: "GET", path: "/files/report%3Fone%23two.json" }]);
  });

  it("matches the path the URL has: dot segments resolved and a backslash read as a slash", async () => {
    const { spec, asked } = fakeSpec();

    await inStep(PICKLE, STEP, async () => {
      await clientWith(spec).route("orders", "..", "v1", "orders", "ord_1").get();
      await clientWith(spec).route("v1", "orders", "a\\b").get();
    });

    expect(asked).toEqual([
      { method: "GET", path: "/v1/orders/ord_1" },
      { method: "GET", path: "/v1/orders/a/b" },
    ]);
  });

  it("flags a match that needed the tie-break", async () => {
    const { spec } = fakeSpec({ byId: { operationId: "getOrder", template: "/v1/orders/{orderId}", ambiguous: true } });

    await inStep(PICKLE, STEP, () => clientWith(spec).route("v1", "orders", 7).get());

    const [record] = recordsAttached();
    assertValidRecord(HTTP_EXCHANGE_STRICT_SCHEMA, record);
    expect(record).toMatchObject({ match: "matched", ambiguous: true });
  });

  it("records an undocumented call with the spec it was measured against, and no path", async () => {
    const { spec } = fakeSpec();

    await inStep(PICKLE, STEP, () => clientWith(spec).route("v1", "secret-reports", "2026").delete());

    const [record] = recordsAttached();
    assertValidRecord(HTTP_EXCHANGE_STRICT_SCHEMA, record);
    expect(record).toMatchObject({ spec: "cafe", specHash: "sha256:abc123", match: "undocumented", method: "DELETE" });
    expect(record).not.toHaveProperty("operationId");
    expect(record).not.toHaveProperty("template");
    expect(attached[0]?.body).not.toContain("secret-reports");
  });

  it("keeps a template a plugin set when the spec has no match", async () => {
    const { spec } = fakeSpec();
    const http = clientWith(spec).onSend("template", (request) => {
      request.template = "/v1/reports/{year}";
    });

    await inStep(PICKLE, STEP, () => http.route("v1", "reports", 2026).get());

    expect(recordsAttached()[0]).toMatchObject({ match: "undocumented", template: "/v1/reports/{year}" });
  });

  it("leaves a client without a spec as it was: no spec fields", async () => {
    await inStep(PICKLE, STEP, () => clientWith(undefined).route("v1", "orders", 1).get());

    const [record] = recordsAttached();
    expect(record).toMatchObject({ match: "undocumented" });
    for (const key of ["spec", "specHash", "operationId", "template", "ambiguous"]) {
      expect(record).not.toHaveProperty(key);
    }
  });

  it("is inherited by derived clients, can be replaced or removed with withSpec, and never changes the original", async () => {
    const { spec } = fakeSpec();
    const other: HttpSpec = { name: "other", hash: "sha256:def456", match: () => undefined };
    const http = clientWith(undefined);
    const withCafe = http.withSpec(spec);

    await inStep(PICKLE, STEP, async () => {
      await withCafe.route("v1", "orders", 1).get();
      await withCafe.header("X-Trace", "t").route("v1", "orders", 2).get();
      await withCafe.withSpec(other).route("v1", "orders", 3).get();
      await withCafe.withSpec(null).route("v1", "orders", 4).get();
      await http.route("v1", "orders", 5).get();
    });

    expect(recordsAttached().map((record) => [record.spec, record.match])).toEqual([
      ["cafe", "matched"],
      ["cafe", "matched"],
      ["other", "undocumented"],
      [undefined, "undocumented"],
      [undefined, "undocumented"],
    ]);
  });

  it("treats a spec that throws as no match, so recording never fails the call", async () => {
    const broken: HttpSpec = {
      name: "broken",
      hash: "sha256:000",
      match() {
        throw new Error("boom");
      },
    };

    const response = await inStep(PICKLE, STEP, () => clientWith(broken).route("v1", "orders", 1).get());

    expect(response.status).toBe(200);
    expect(recordsAttached()[0]).toMatchObject({ spec: "broken", match: "undocumented" });
  });

  it("gives plugins the spec on the exchange", async () => {
    const { spec } = fakeSpec();
    const seen: unknown[] = [];
    const http = HTTP.create({
      transport: transportOf([{ status: 200 }]),
      spec,
      plugins: [{ onSettled: ({ exchange }) => void seen.push(exchange.spec) }],
    });

    await http.route("v1", "orders", 1).get();

    expect(seen).toEqual([spec]);
  });
});
