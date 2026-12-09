import { AsyncLocalStorage } from "node:async_hooks";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { httpAssertionsPlugin } from "../assertions/http-assertions-plugin";
import { HTTPBuilderError } from "../builder-errors";
import { HTTP } from "../http";
import type { HTTPRequest } from "../http-request";
import { lastHttpResponse } from "../ledger/ledger";
import { ledgerPlugin } from "../ledger/ledger";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../types";

// The seam the executor publishes (see ledger.plugin.test.ts): a context per running step.
const API_KEY = "__AUTOMETA_EXECUTOR_ATTACH_API__";
const storage = new AsyncLocalStorage<{ pickle: { id: string }; closed: boolean }>();
let PICKLE = { id: "pickle-1" };

beforeEach(() => {
  PICKLE = { id: "pickle-1" };
  (globalThis as Record<string, unknown>)[API_KEY] = {
    tryGetAttachmentContext: () => {
      const active = storage.getStore();
      return active && !active.closed
        ? { pickle: active.pickle, step: { id: "s", keyword: "When ", text: "I call" } }
        : undefined;
    },
    attach: async () => undefined,
  };
});
afterEach(() => {
  delete (globalThis as Record<string, unknown>)[API_KEY];
});

async function inStep<T>(run: () => Promise<T> | T, pickle = PICKLE): Promise<T> {
  const active = { pickle, closed: false };
  try {
    return await storage.run(active, async () => run());
  } finally {
    active.closed = true;
  }
}

type Reply = { status: number; data?: unknown } | Error;

/** A transport that answers `replies` in turn and says each call's status in the body, so a test can tell the calls apart. */
function clientOf(replies: Reply[]) {
  let call = 0;
  const transport: HTTPTransport = {
    async send<TRequest, TResponse>(
      _request: HTTPRequest<TRequest>,
      _options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      const reply = replies[Math.min(call, replies.length - 1)];
      call += 1;
      if (reply instanceof Error) {
        throw reply;
      }
      return {
        status: (reply?.status ?? 200) as StatusCode,
        statusText: "",
        headers: { "content-type": "application/json" },
        data: (reply && "data" in reply ? reply.data : { call }) as unknown as TResponse,
      };
    },
  };
  return HTTP.create({ transport, plugins: [ledgerPlugin()] }).url("https://api.example.test");
}

function caught(run: () => unknown): Error | undefined {
  try {
    run();
  } catch (error) {
    return error as Error;
  }
  return undefined;
}

describe("lastHttpResponse with a template set by hand, then a route added after .path", () => {
  it("finds the exchange by the template the caller named, which the later route does not change", async () => {
    const http = clientOf([{ status: 200, data: { ok: true } }]);
    await inStep(async () => {
      await http.route("jobs/{id}").path({ id: 1 }).template("/custom/{id}").route("details").get();

      expect(lastHttpResponse({ path: "/custom/{id}" }).status).toBe(200);
    });
  });
});

describe("lastHttpResponse({ method, path, operationId })", () => {
  it("returns the response of the last call that matches, not the last call made", async () => {
    const http = clientOf([{ status: 201, data: { id: 1 } }, { status: 200 }, { status: 202, data: { id: 3 } }, { status: 200 }]);
    await inStep(async () => {
      await http.route("v1", "jobs").post({});
      await http.route("v1", "jobs", "7").get();
      await http.route("v1", "jobs").post({});
      await http.route("v1", "health").get();

      const res = lastHttpResponse({ method: "POST", path: "/v1/jobs" });
      expect(res.status).toBe(202);
      expect(res.data).toEqual({ id: 3 });
    });
  });

  it("matches the method in any case, and the path with or without slashes, a query or a fragment", async () => {
    const http = clientOf([{ status: 204 }]);
    await inStep(async () => {
      await http.route("v1", "jobs").param("x", "1").post({});
      for (const path of ["/v1/jobs", "v1/jobs", "/v1/jobs/", "v1/jobs?x=1#top"]) {
        expect(lastHttpResponse({ method: "post", path }).status).toBe(204);
      }
    });
  });

  it("matches either the template or the path that was requested", async () => {
    const http = clientOf([{ status: 200, data: { id: 42 } }]);
    await inStep(async () => {
      await http.route("v1", "jobs", "{jobId}").path({ jobId: "a b" }).get();
      expect(lastHttpResponse({ path: "/v1/jobs/{jobId}" }).data).toEqual({ id: 42 });
      expect(lastHttpResponse({ path: "/v1/jobs/a b" }).data).toEqual({ id: 42 });
      expect(lastHttpResponse({ path: "/v1/jobs/a%20b" }).data).toEqual({ id: 42 });
    });
  });

  it("requires every key given to match", async () => {
    const http = clientOf([{ status: 200 }]);
    await inStep(async () => {
      await http.route("v1", "jobs").get();
      expect(caught(() => lastHttpResponse({ method: "POST", path: "/v1/jobs" }))).toBeInstanceOf(HTTPBuilderError);
    });
  });

  it("sees calls that earlier steps made in the same scenario, and nothing from another scenario", async () => {
    const http = clientOf([{ status: 201 }]);
    await inStep(() => http.route("v1", "jobs").post({}));
    await inStep(() => {
      expect(lastHttpResponse({ method: "POST" }).status).toBe(201);
    });
    const other = { id: "pickle-2" };
    await inStep(() => {
      expect(caught(() => lastHttpResponse({ method: "POST" }))?.message).toMatch(/AM4107.*no exchange/);
    }, other);
  });

  it("refuses an empty filter with AM4107", () => {
    const error = caught(() => lastHttpResponse({}));
    expect(error).toBeInstanceOf(HTTPBuilderError);
    expect(error?.message).toMatch(/AM4107.*at least one of method, path or operationId/);
  });

  it("says what it found when nothing matches: method, template and status of each call, never a body", async () => {
    const http = clientOf([{ status: 201, data: { secretReply: "reply-value-4411" } }, { status: 404 }]);
    await inStep(async () => {
      await http.route("v1", "jobs", "{jobId}").path({ jobId: "9" }).get();
      await http.route("v1", "nothing").get();
      const error = caught(() => lastHttpResponse({ method: "DELETE", path: "/v1/jobs" }));
      expect(error?.message).toMatch(/^AM4107: no HTTP exchange in this scenario matches \{ method DELETE, path \/v1\/jobs \}/);
      expect(error?.message).toContain("GET /v1/jobs/{jobId} -> 201");
      expect(error?.message).toContain("these 2 exchanges");
      expect(error?.message).not.toContain("reply-value");
    });
  });

  it("masks a secret in the URL of a call it lists, through the error view", async () => {
    const view = Symbol.for("@autometa/http/error-view");
    (globalThis as Record<symbol, unknown>)[view] = {
      request: (request: HTTPRequest<unknown>) => ({ ...request, fullUrl: String(request.fullUrl).replace(/token-[a-z0-9]+/g, "‹TOKEN›") }),
      response: (response: unknown) => response,
    };
    try {
      const http = clientOf([{ status: 200 }]);
      await inStep(async () => {
        // No template: the URL is what identifies the call, so it is shown, and masked.
        await http.route("v1", "download", "token-abc123").get();
        const message = caught(() => lastHttpResponse({ method: "PUT" }))?.message ?? "";
        expect(message).not.toContain("token-abc123");
        expect(message).toContain("‹TOKEN›");
      });
    } finally {
      delete (globalThis as Record<symbol, unknown>)[view];
    }
  });

  it("says so when the matching call got no response", async () => {
    const http = clientOf([new Error("connection refused")]);
    await inStep(async () => {
      await http.route("v1", "jobs").post({}).catch(() => undefined);
      const error = caught(() => lastHttpResponse({ method: "POST" }));
      expect(error?.message).toMatch(/AM4107.*has no response: it failed with/);
    });
  });

  it("finds nothing outside a run, and says why", () => {
    const error = caught(() => lastHttpResponse({ method: "GET" }));
    expect(error?.message).toMatch(/AM4107.*no exchange.*httpClient\(\)/);
  });
});

describe("ensure.http.last(...)", () => {
  const facetOf = (isNot = false) => httpAssertionsPlugin<object>()({ isNot } as never)({});

  it("runs the response matchers over the last matching call", async () => {
    const http = clientOf([{ status: 202 }]);
    await inStep(async () => {
      await http.route("v1", "jobs").post({});
      const ensureHttp = facetOf();
      ensureHttp.last({ method: "POST", path: "/v1/jobs" }).toHaveStatus(202);
      expect(() => ensureHttp.last({ method: "POST" }).toHaveStatus(200)).toThrow();
    });
  });

  it("negates with ensure.not.http.last", async () => {
    const http = clientOf([{ status: 202 }]);
    await inStep(async () => {
      await http.route("v1", "jobs").post({});
      facetOf(true).last({ method: "POST" }).toHaveStatus(500);
      expect(() => facetOf(true).last({ method: "POST" }).toHaveStatus(202)).toThrow();
    });
  });

  it("is still callable with a response, as ensure.http(res)", async () => {
    const http = clientOf([{ status: 200 }]);
    await inStep(async () => {
      const res = await http.route("v1", "jobs").get();
      facetOf()(res).toHaveStatus(200);
    });
  });

  it("throws AM4107 when no call matches", async () => {
    await inStep(() => {
      expect(caught(() => facetOf().last({ method: "GET" }))).toBeInstanceOf(HTTPBuilderError);
    });
  });
});
