import { AsyncLocalStorage } from "node:async_hooks";
import { inspect } from "node:util";

import { EnsureError } from "@autometa/assertions";
import { clearSecrets } from "@autometa/env";
import { runInStepScope } from "@autometa/executor";
import { createTreeEnvironment, defineSuite, getRegistry, readNode, resetRegistry } from "@autometa/suite-tree";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { HTTPBuilderError } from "../builder-errors";
import type { HTTPRequest } from "../http-request";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../types";
import { httpClient, httpMatchers } from "../runner";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The HTTP matchers in a suite tree: brought by `httpClient(...)` to its node and every node below, declared by a node that
 * opts in with `...httpMatchers`, and `ensure.http.last(...)` from the same client. Each case runs a step the way the
 * executor does, on a tree built here, over a transport that answers what the case says.
 */
const API_KEY = "__AUTOMETA_EXECUTOR_ATTACH_API__";
const storage = new AsyncLocalStorage<{ pickle: { id: string }; closed: boolean }>();

beforeEach(() => {
  resetRegistry();
  clearSecrets();
  (globalThis as Record<string, unknown>)[API_KEY] = {
    tryGetAttachmentContext: () => {
      const active = storage.getStore();
      return active && !active.closed ? { pickle: active.pickle, step: { id: "s", keyword: "When ", text: "I call" } } : undefined;
    },
    attach: async () => undefined,
  };
});
afterEach(() => {
  delete (globalThis as Record<string, unknown>)[API_KEY];
  clearSecrets();
});

type Reply = { status: number; headers?: Record<string, string>; data?: unknown };

/** A transport that answers `replies` in turn (the last again and again). */
const transportOf = (replies: Reply[]): HTTPTransport => {
  let call = 0;
  return {
    async send<TRequest, TResponse>(
      _request: HTTPRequest<TRequest>,
      _options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      const reply = replies[Math.min(call, replies.length - 1)] as Reply;
      call += 1;
      return {
        status: reply.status as StatusCode,
        statusText: "",
        headers: { "content-type": "application/json", ...(reply.headers ?? {}) },
        data: (reply.data ?? { call }) as unknown as TResponse,
      };
    },
  };
};

const chainOf = (meta: any): any[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

/** Runs a step registered on `node`, the way the executor does, inside a scenario that the ledger can see. */
const runOn = async (node: any, body: (world: Record<string, any>) => unknown): Promise<void> => {
  const before = getRegistry().registrations.length;
  node.Given(`a check ${before}`, body as never);
  const meta = readNode(node) as any;
  const registrations = getRegistry().registrations;
  const { steps } = createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain: chainOf(meta),
    steps: registrations.filter((entry: any) => entry.kind === "step"),
    hooks: registrations.filter((entry: any) => entry.kind === "hook"),
  } as never) as any;
  const step = steps[steps.length - 1];
  const active = { pickle: { id: "pickle-1" }, closed: false };
  try {
    await storage.run(active, () => runInStepScope(async () => step?.handler({})));
  } finally {
    active.closed = true;
  }
};

const failure = async (run: () => unknown): Promise<any> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a failure");
};

/** Everything a failure holds that a report could print. */
const printed = (error: EnsureError): string =>
  [error.message, error.stack, inspect(error.actual, { depth: 6 }), inspect(error.expected, { depth: 6 })].join("\n");

const client = (replies: Reply[], scope: any = {}) => httpClient({ baseUrl: "https://api.example.test", transport: transportOf(replies) }, scope);
const rootWith = (replies: Reply[], extra: object = {}) =>
  defineSuite({ fixtures: () => ({ http: client(replies) }), ...extra } as never) as any;

describe("httpClient(...) brings the HTTP matchers", () => {
  it("puts them on the node that declares it, on `is`, and on every node below", async () => {
    const root = rootWith([{ status: 202, headers: { "x-correlation-id": "c-1", "cache-control": "public, max-age=60" } }]);
    const group = root.group("jobs");
    for (const node of [root, group, group.module("create")]) {
      await runOn(node, async ({ ensure, is, http }) => {
        const res = await http.route("v1", "jobs").post({});
        ensure(res).toHaveStatus(202).toHaveStatus("2xx").toHaveStatus([200, 202]).toHaveHeader("x-correlation-id", "c-1");
        ensure(res).toBeCacheable({ maxAge: { min: 30 } }).toHaveCorrelationId();
        ensure(res).not.toHaveStatus(404);
        ensure({ res }).toMatchObject({ res: is.toHaveStatus(202) });
      });
    }
  });

  it("brings the exported matchers themselves, and says where they came from", () => {
    const root = rootWith([{ status: 200 }]);
    const own = (readNode(root) as any).own;
    for (const [name, matcher] of Object.entries(httpMatchers)) {
      expect(own.matchers[name]).toBe(matcher);
    }
    expect(Object.keys(own.facets)).toEqual(["http"]);
    expect(root.decl.own.brought).toEqual({
      http: { from: "@autometa/http", matchers: ["toHaveStatus", "toHaveHeader", "toBeCacheable", "toHaveCorrelationId"], facets: ["http"] },
    });
  });

  it("fails as the sentences always said, and shows the status", async () => {
    const root = rootWith([{ status: 500 }]);
    const error = await failure(() =>
      runOn(root, async ({ ensure, http }) => ensure(await http.route("v1", "jobs").get().catch((e: any) => e.response)).toHaveStatus(200))
    );
    expect(error).toBeInstanceOf(EnsureError);
    expect(error.message).toContain("expect(received).toHaveStatus(200)");
    expect(error.message).toContain("Expected response status to be 200");
    expect(error.actual).toBe(500);
    expect(error.expected).toBe("200");
    const negated = await failure(() =>
      runOn(root, async ({ ensure, http }) => ensure(await http.route("v1", "jobs").get().catch((e: any) => e.response)).not.toHaveStatus("5xx"))
    );
    expect(negated.message).toContain("Expected response status not to be 5xx");
  });

  it("prints neither the request's headers nor its token when toHaveStatus fails on a response", async () => {
    const root = defineSuite({
      fixtures: () => ({
        http: httpClient({ baseUrl: "https://api.example.test", headers: { authorization: "Bearer tkn-do-not-print" }, transport: transportOf([{ status: 401, headers: { "set-cookie": "sid=cookie-do-not-print" } }]) }),
      }),
    } as never) as any;
    const error = await failure(() =>
      runOn(root, async ({ ensure, http }) => {
        const res = await http.route("v1", "jobs").get().catch((e: any) => e.response);
        ensure(res).toHaveStatus(200);
      })
    );
    expect(error).toBeInstanceOf(EnsureError);
    expect(printed(error)).toContain("Expected response status to be 200");
    expect(printed(error)).not.toMatch(/authorization/i);
    expect(printed(error)).not.toContain("tkn-do-not-print");
    expect(printed(error)).not.toContain("cookie-do-not-print");
    expect(printed(error)).not.toContain("api.example.test");
  });

  it("prints only the header asked about when toHaveHeader fails", async () => {
    const root = defineSuite({
      fixtures: () => ({
        http: httpClient({ baseUrl: "https://api.example.test", headers: { authorization: "Bearer tkn-do-not-print" }, transport: transportOf([{ status: 200, headers: { "set-cookie": "sid=cookie-do-not-print", etag: "v1" } }]) }),
      }),
    } as never) as any;
    const error = await failure(() =>
      runOn(root, async ({ ensure, http }) => ensure(await http.route("v1", "jobs").get()).toHaveHeader("etag", "v2"))
    );
    expect(error).toBeInstanceOf(EnsureError);
    expect(error.actual).toBe("v1");
    expect(error.expected).toBe("v2");
    expect(printed(error)).not.toMatch(/authorization|set-cookie/i);
    expect(printed(error)).not.toContain("tkn-do-not-print");
    expect(printed(error)).not.toContain("cookie-do-not-print");
  });

  it("prints neither the token nor the cookie when an eventual toHaveStatus runs out of attempts", async () => {
    const root = defineSuite({
      fixtures: () => ({
        http: httpClient({ baseUrl: "https://api.example.test", headers: { authorization: "Bearer tkn-do-not-print" }, transport: transportOf([{ status: 503, headers: { "set-cookie": "sid=cookie-do-not-print" } }]) }),
      }),
    } as never) as any;
    const error = await failure(() =>
      runOn(root, async ({ ensure, http }) => {
        await ensure.eventually(() => http.route("v1", "jobs").get().catch((e: any) => e.response), { attempts: 1 }).toHaveStatus(200);
      })
    );
    expect(error).toBeInstanceOf(EnsureError);
    expect(printed(error)).toContain("did not pass after 1 attempt");
    expect(printed(error)).toContain("Expected response status to be 200");
    // What the matcher shows of the response (its status), not the response, which holds its request.
    expect((error as EnsureError & { actual?: unknown }).actual).toBe(503);
    // The error itself, as a reporter would inspect it: the raw last value is kept, but not enumerable, so not printed.
    expect(inspect(error, { depth: 6 })).not.toContain("tkn-do-not-print");
    expect(printed(error)).not.toMatch(/authorization|set-cookie/i);
    expect(printed(error)).not.toContain("tkn-do-not-print");
    expect(printed(error)).not.toContain("cookie-do-not-print");
    expect(printed(error)).not.toContain("api.example.test");
  });

  it("reads a list of two numbers as either", async () => {
    const root = rootWith([{ status: 250 }]);
    const error = await failure(() => runOn(root, async ({ ensure, http }) => ensure(await http.route("v1", "jobs").get()).toHaveStatus([200, 299])));
    expect(error).toBeInstanceOf(EnsureError);
    expect(error.message).toContain("Expected response status to be 200 or 299");
  });

  it("refuses an expectation that is none with AM4104, on a hard node and a soft one, which does not collect it", async () => {
    for (const mode of ["hard", "soft"] as const) {
      resetRegistry();
      const root = rootWith([{ status: 200 }], { assertions: { mode } });
      const error = await failure(() => runOn(root, async ({ ensure, http }) => ensure(await http.route("v1", "jobs").get()).toHaveStatus("Creatd")));
      expect(error).toBeInstanceOf(HTTPBuilderError);
      expect(error.message).toMatch(/AM4104.*toHaveStatus\(\.\.\.\) was given "Creatd".*Did you mean "Created"\?/);
    }
  });

  it("collects the failures of a soft node, each with its status", async () => {
    const root = rootWith([{ status: 500 }], { assertions: { mode: "soft" } });
    const error = await failure(() =>
      runOn(root, async ({ ensure, http }) => {
        const res = await http.route("v1", "jobs").get().catch((e: any) => e.response);
        ensure(res).toHaveStatus(200);
        ensure(res).toHaveStatus(201);
      })
    );
    expect(String(error.message)).toContain("Expected response status to be 200");
    expect(String(error.message)).toContain("Expected response status to be 201");
  });
});

describe("the matchers on the engine's other chains", () => {
  it("collects in ensure.all, and runs under resolves and eventually", async () => {
    const root = rootWith([{ status: 500 }]);
    const error = await failure(() =>
      runOn(root, async ({ ensure, http }) => {
        const res = await http.route("v1", "jobs").get().catch((e: any) => e.response);
        await ensure.all(async () => {
          ensure(res).toHaveStatus(200);
          ensure(res).not.toHaveStatus(500);
        });
      })
    );
    expect(error.failures).toHaveLength(2);
    expect(String(error.message)).toContain("Expected response status to be 200");
    expect(String(error.message)).toContain("Expected response status not to be 500");

    await runOn(root, async ({ ensure, http }) => {
      const reply = http.route("v1", "jobs").get().catch((e: any) => e.response);
      await ensure(reply).resolves.toHaveStatus(500);
      await ensure(reply).resolves.not.toHaveStatus(200);
      await ensure.eventually(() => http.route("v1", "jobs").get().catch((e: any) => e.response), { timeout: 1000, interval: 10 }).toHaveStatus("5xx");
    });
  });
});

describe("a tree with no client opts in with ...httpMatchers", () => {
  it("has the matchers and no ensure.http", async () => {
    const root = defineSuite({ assertions: { matchers: { ...httpMatchers } } } as never) as any;
    await runOn(root, ({ ensure }) => {
      ensure({ status: 201, headers: { etag: "v1" } }).toHaveStatus(201).toHaveHeader("etag");
      expect(ensure.http).toBeUndefined();
    });
  });

  it("has the same matcher once when the client is declared too: the matchers are the same values", () => {
    const root = defineSuite({
      assertions: { matchers: { ...httpMatchers } },
      fixtures: () => ({ http: httpClient({ transport: transportOf([{ status: 200 }]) }) }),
    } as never) as any;
    expect(Object.keys((readNode(root) as any).own.matchers)).toEqual(Object.keys(httpMatchers));
    // The client still brings what the node did not declare: the facet. The matchers are not listed twice.
    expect(root.decl.own.brought).toEqual({ http: { from: "@autometa/http", matchers: [], facets: ["http"] } });
  });

  it("has no matchers without either", async () => {
    const root = defineSuite() as any;
    const error = await failure(() => runOn(root, ({ ensure }) => ensure({ status: 200, headers: {} }).toHaveStatus(200)));
    expect(error).toBeInstanceOf(TypeError);
  });
});

describe("ensure.http.last(filter), brought with the client", () => {
  it("asserts on the last call that matches, and negates under ensure.not", async () => {
    const root = rootWith([{ status: 202, headers: { location: "/v1/jobs/1" } }]);
    await runOn(root, async ({ ensure, http }) => {
      await http.route("v1", "jobs").post({});
      ensure.http.last({ method: "POST", path: "/v1/jobs" }).toHaveStatus(202).toHaveHeader("location", /jobs/);
      ensure.not.http.last({ method: "POST" }).toHaveStatus(500);
      ensure.http.last({ method: "POST" }, { label: "the job" }).toHaveStatus("2xx");
      expect(() => ensure.http.last({ method: "POST" }).toHaveStatus(200)).toThrow(EnsureError);
      expect(() => ensure.not.http.last({ method: "POST" }).toHaveStatus(202)).toThrow(EnsureError);
    });
  });

  it("hands back the reply as recorded under ensure.not too: its chain proves nothing", async () => {
    const root = rootWith([{ status: 200, data: { id: "j1" } }]);
    await runOn(root, async ({ ensure, http }) => {
      const res = await http.route("v1", "jobs").get();
      expect(ensure.http.last({ method: "GET" }).toHaveStatus(200).value).toBe(res);
      expect(ensure.not.http.last({ method: "GET" }).toHaveStatus(404).value).toBe(res);
      expect(ensure.not.http.last({ method: "GET" }).not.toHaveStatus(200).value).toBe(res);
    });
  });

  it("is on the nodes below, and on a soft node collects", async () => {
    const root = rootWith([{ status: 202 }], { assertions: { mode: "soft" } });
    const group = root.group("jobs");
    const error = await failure(() =>
      runOn(group, async ({ ensure, http }) => {
        await http.route("v1", "jobs").post({});
        ensure.http.last({ method: "POST" }).toHaveStatus(500);
        ensure.http.last({ method: "POST" }).toHaveStatus(404);
      })
    );
    expect(String(error.message)).toContain("Expected response status to be 500");
    expect(String(error.message)).toContain("Expected response status to be 404");
  });

  it("throws AM4107 when no call matches, and when the filter says nothing", async () => {
    const root = rootWith([{ status: 200 }]);
    await runOn(root, ({ ensure }) => {
      for (const filter of [{ method: "GET" }, {}]) {
        let thrown: unknown;
        try {
          ensure.http.last(filter as never);
        } catch (error) {
          thrown = error;
        }
        expect(thrown).toBeInstanceOf(HTTPBuilderError);
        expect((thrown as Error).message).toContain("AM4107");
      }
    });
  });

  it("is not callable as ensure.http(res), the way ensureHttp was", async () => {
    const root = rootWith([{ status: 200 }]);
    await runOn(root, async ({ ensure, http }) => {
      const res = await http.route("v1", "jobs").get();
      expect(() => (ensure.http as any)(res)).toThrow(TypeError);
    });
  });
});
