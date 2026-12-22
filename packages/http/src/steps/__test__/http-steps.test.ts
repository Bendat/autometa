import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StandardSchemaLike } from "@autometa/assertions";
import { defineEnv, e } from "@autometa/env";
import { clearStepDocstring, clearStepTable, setStepDocstringInfo, setStepTable } from "@autometa/executor";
import {
  createTreeEnvironment,
  defineMatcher,
  defineSuite,
  getRegistry,
  readNode,
  resetRegistry,
  type HookRegistration,
  type NodeMeta,
  type StepRegistration,
} from "@autometa/suite-tree";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HTTPRequest } from "../../http-request";
import { httpClient } from "../../runner";
import type { HTTPTransport, HTTPTransportResponse } from "../../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../../types";
import { toPosixPath } from "../errors";
import { httpOutcomeSteps, httpSteps } from "../index";

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);
const metaOf = (node: unknown): NodeMeta => readNode(node) as NodeMeta;

function buildEnv(node: unknown) {
  const meta = metaOf(node);
  const chain = chainOf(meta);
  const chainPaths = new Set(chain.map((m) => m.path));
  const registrations = getRegistry().registrations.filter((entry) => chainPaths.has(entry.node));
  return createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain,
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as {
    steps: readonly { expression: string; keyword: string; handler: (world: unknown, ...args: unknown[]) => Promise<void> }[];
  };
}

function stepByExpr(
  steps: readonly { expression: string; keyword: string; handler: (world: unknown, ...args: unknown[]) => Promise<void> }[],
  expression: string
) {
  const found = [...steps].reverse().find((s) => s.expression === expression);
  if (!found) {
    throw new Error(`Missing step "${expression}"`);
  }
  return found;
}

function mockTransport(
  handler: (req: HTTPRequest<unknown>) => HTTPTransportResponse<unknown>
): { readonly transport: HTTPTransport; readonly requests: HTTPRequest<unknown>[] } {
  const requests: HTTPRequest<unknown>[] = [];
  return {
    requests,
    transport: {
      async send<TRequest, TResponse>(
        request: HTTPRequest<TRequest>,
        _options: HTTPAdditionalOptions<Record<string, unknown>>
      ): Promise<HTTPTransportResponse<TResponse>> {
        requests.push(request as HTTPRequest<unknown>);
        return handler(request as HTTPRequest<unknown>) as HTTPTransportResponse<TResponse>;
      },
    },
  };
}

const OrderSchema: StandardSchemaLike<{ readonly ticket: string }> = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate(value: unknown) {
      if (typeof value === "object" && value !== null && "ticket" in value) {
        return { value: value as { readonly ticket: string } };
      }
      return { issues: [{ message: "missing ticket", path: ["ticket"] }] };
    },
  },
};

const toBeOnTheMenu = defineMatcher({
  check: (actual: unknown) => ({ pass: actual === "Flat White" || actual === "Latte" }),
});

const tempDirs: string[] = [];

beforeEach(() => {
  resetRegistry();
});

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Tier 1 technical httpSteps", () => {
  it("executes full Karate-style request draft, verb calls, fuzzy matching, headers, query, and response saving", async () => {
    const { transport, requests } = mockTransport((req) => {
      const path = "/" + req.route.join("/");
      if (req.method === "POST" && path === "/orders") {
        const body = req.data as { items: { name: string; size: string; shots: number }[] };
        return {
          status: 201 as StatusCode,
          statusText: "Created",
          headers: { "content-type": "application/json", location: "/orders/ord_77" },
          data: {
            id: "550e8400-e29b-41d4-a716-446655440000",
            ticket: "ord_77",
            status: "queued",
            total: 4.5,
            items: body.items.map((item) => ({ ...item, milk: null })),
            history: [{ event: "created" }],
          },
        };
      }
      if (req.method === "GET" && path === "/orders/ord_77") {
        return {
          status: 200 as StatusCode,
          statusText: "OK",
          headers: { "content-type": "application/json" },
          data: {
            id: "550e8400-e29b-41d4-a716-446655440000",
            ticket: "ord_77",
            status: "brewing",
            drink: "Flat White",
          },
        };
      }
      return {
        status: 200 as StatusCode,
        statusText: "OK",
        headers: { "content-type": "text/plain" },
        data: "pong from other host",
      };
    });

    const rootBase = defineSuite({
      assertions: { matchers: { toBeOnTheMenu } },
      fixtures() {
        return {
          http: httpClient({ transport, baseUrl: "https://cafe.test" }),
        };
      },
    });
    const root = rootBase.group("technical-plain", {
      use: [httpSteps, httpOutcomeSteps],
    });

    const { steps } = buildEnv(root);
    const exprs = steps.map((s) => s.expression);
    expect(new Set(exprs).size).toBe(exprs.length);
    const raw = {};

    setStepDocstringInfo(raw, {
      content: JSON.stringify({ items: [{ name: "Flat White", size: "12oz", shots: 2 }] }),
      mediaType: "json",
    });
    await stepByExpr(steps, "the request body is:").handler(raw);
    clearStepDocstring(raw);

    await stepByExpr(steps, "the header {string} is {string}").handler(raw, "x-trace", "trace-1");
    setStepTable(raw, [
      ["x-region", "eu-west"],
      ["x-retry", "1"],
    ]);
    await stepByExpr(steps, "the headers are:").handler(raw);
    clearStepTable(raw);

    await stepByExpr(steps, "the query parameter {string} is {string}").handler(raw, "source", "pos");
    setStepTable(raw, [["dryRun", "false"]]);
    await stepByExpr(steps, "the query parameters are:").handler(raw);
    clearStepTable(raw);

    await stepByExpr(steps, "I POST {word}").handler(raw, "/orders");
    await stepByExpr(steps, "the status is {int}").handler(raw, 201);
    await stepByExpr(steps, "the status is {string}").handler(raw, "Created");
    await stepByExpr(steps, "the status is {string}").handler(raw, "2xx");
    await stepByExpr(steps, "the response header {string} is {string}").handler(raw, "content-type", "#regex ^application/json");
    await stepByExpr(steps, "the response header {string} is {string}").handler(raw, "x-absent", "#notpresent");
    await stepByExpr(steps, "my {string} request succeeded").handler(raw, "the response");

    setStepDocstringInfo(raw, {
      content: JSON.stringify({
        id: "#uuid",
        ticket: "#string",
        status: "queued",
        total: "#number",
        items: [{ name: "#toBeOnTheMenu", size: "12oz", shots: 2, milk: "##string", sweetener: "##string" }],
        history: "#[] #object",
      }),
      mediaType: "json",
    });
    await stepByExpr(steps, "the response matches:").handler(raw);
    clearStepDocstring(raw);

    await stepByExpr(steps, "I save the response as {string}").handler(raw, "placed");

    // Draft headers/query/body reset after the POST above, while route template interpolation reads #(placed...)
    await stepByExpr(steps, "I GET {word}").handler(raw, "/orders/#(placed.data.ticket)?verbose=true");
    expect(requests[1]?.headers["x-trace"]).toBeUndefined();
    expect(requests[1]?.headers["x-region"]).toBeUndefined();
    expect(requests[1]?.params["source"]).toBeUndefined();
    expect(requests[1]?.params["verbose"]).toBe("true");
    expect(requests[1]?.data).toBeUndefined();

    setStepDocstringInfo(raw, {
      content: JSON.stringify({ ticket: "#(placed.data.ticket)", status: "#regex queued|brewing" }),
      mediaType: "json",
    });
    await stepByExpr(steps, "the response contains:").handler(raw);
    clearStepDocstring(raw);

    // Response table check also reads `#(response...)` for current response
    setStepTable(raw, [
      ["ticket", "#(response.data.ticket)"],
      ["drink", "Flat White"],
    ]);
    await stepByExpr(steps, "the response contains:").handler(raw);
    clearStepTable(raw);

    // Base url persists across requests, whereas full URL overrides origin for one call and plain-text substring matches
    await stepByExpr(steps, "the base url is {string}").handler(raw, "https://persisted.test");
    await stepByExpr(steps, "I GET {word}").handler(raw, "https://other.test/ping?tag=a&tag=b");
    expect(requests[2]?.fullUrl).toBe("https://other.test/ping?tag=a&tag=b");
    setStepDocstringInfo(raw, { content: "other host", mediaType: "text/plain" });
    await stepByExpr(steps, "the response contains:").handler(raw);
    clearStepDocstring(raw);

    await stepByExpr(steps, "I DELETE {word}").handler(raw, '"/orders/#(placed.data.ticket)"');
    expect(requests[3]?.fullUrl).toBe("https://persisted.test/orders/ord_77");

    // Relative route without leading `/` + `OPTIONS` verb
    await stepByExpr(steps, "I OPTIONS {word}").handler(raw, "orders");
    expect(requests[4]?.fullUrl).toBe("https://persisted.test/orders");
  });

  it("sends QUERY with the request body and reports it as QUERY (D-156)", async () => {
    const { transport, requests } = mockTransport((req) => ({
      status: 200 as StatusCode,
      statusText: "OK",
      headers: { "content-type": "application/json" },
      data: { orders: [{ ticket: "ord_1", status: (req.data as { status?: string } | undefined)?.status ?? "any" }] },
    }));
    const root = defineSuite({
      fixtures() {
        return { http: httpClient({ transport, baseUrl: "https://cafe.test" }) };
      },
    }).group("technical-query", { use: [httpSteps, httpOutcomeSteps] });

    const { steps } = buildEnv(root);
    const raw = {};
    setStepDocstringInfo(raw, { content: JSON.stringify({ status: "open" }), mediaType: "json" });
    await stepByExpr(steps, "the request body is:").handler(raw);
    clearStepDocstring(raw);
    await stepByExpr(steps, "I QUERY {word}").handler(raw, "/orders/search");

    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe("QUERY");
    expect(requests[0]?.fullUrl).toBe("https://cafe.test/orders/search");
    expect(requests[0]?.data).toEqual({ status: "open" });

    await stepByExpr(steps, "the status is {int}").handler(raw, 200);
    setStepDocstringInfo(raw, { content: JSON.stringify({ orders: [{ ticket: "ord_1", status: "open" }] }), mediaType: "json" });
    await stepByExpr(steps, "the response matches:").handler(raw);
    clearStepDocstring(raw);

    // The body is for one request: the next QUERY sends none unless it is given one again.
    await stepByExpr(steps, "I QUERY {word}").handler(raw, "/orders/search");
    expect(requests[1]?.data).toBeUndefined();
  });

  it("loads file payloads relative to payloadDir with templates and checks D-91 slot isolation", async () => {
    const dir = mkdtempSync(join(tmpdir(), "autometa-http-tier1-"));
    tempDirs.push(dir);
    writeFileSync(
      join(dir, "order.json"),
      JSON.stringify({ drink: "Latte", token: "#(env.CAFE_TOKEN)", source: "file" }),
      "utf8"
    );
    writeFileSync(join(dir, "note.txt"), "hello #(env.CAFE_TOKEN)", "utf8");
    writeFileSync(join(dir, "bad.json"), "{not json", "utf8");

    const { transport, requests } = mockTransport((req) => {
      const path = "/" + req.route.join("/");
      if (path === "/helper") {
        return {
          status: 500 as StatusCode,
          statusText: "Internal Server Error",
          headers: {},
          data: { fromHelper: true },
        };
      }
      return {
        status: 201 as StatusCode,
        statusText: "Created",
        headers: { "content-type": "application/json" },
        data: { ticket: "ord_file_1", echoed: req.data },
      };
    });

    const configuredPack = httpSteps.with({
      http: "loyaltyApi",
      payloadDir: dir,
      schemas: { Order: OrderSchema },
      fields: { "order ticket": "ticket" },
      responsePhrase: "loyalty response",
    });

    const rootEnv = defineEnv({ CAFE_TOKEN: e.string().secret().default("secret-cafe-123") });
    let readSnapshot: unknown;

    const root = defineSuite({
      env: rootEnv,
      fixtures({ layers }) {
        return layers(
          {
            http: httpClient({ transport, baseUrl: "https://main.test" }),
          },
          {
            loyaltyApi: ({ http }) => http.with({ baseUrl: "https://loyalty.test" }),
          }
        );
      },
      use: [configuredPack],
    });

    root.When("a helper calls the client directly", async ({ http }) => {
      await http.route("helper").get();
    });
    root.Then("tier 1 private response still holds the POST response", () => {
      readSnapshot = configuredPack.state.response.get().data;
    });

    const { steps } = buildEnv(root);
    const exprs = steps.map((s) => s.expression);
    expect(new Set(exprs).size).toBe(exprs.length);
    const raw = {};

    await stepByExpr(steps, "the request body is the file {string}").handler(raw, "order.json");
    await stepByExpr(steps, "I POST {word}").handler(raw, "/cards/orders");
    expect(requests[0]?.fullUrl).toBe("https://loyalty.test/cards/orders");
    expect(requests[0]?.data).toEqual({ drink: "Latte", token: "secret-cafe-123", source: "file" });

    // Hand-written helper call does NOT overwrite Tier 1's scoped slot (D-91)
    await stepByExpr(steps, "a helper calls the client directly").handler(raw);
    await stepByExpr(steps, "tier 1 private response still holds the POST response").handler(raw);
    expect(readSnapshot).toMatchObject({ ticket: "ord_file_1" });

    setStepDocstringInfo(raw, { content: '"#schema Order"', mediaType: "json" });
    await stepByExpr(steps, "the response matches:").handler(raw);
    clearStepDocstring(raw);

    setStepTable(raw, [["order ticket", "ord_file_1"]]);
    await stepByExpr(steps, "the response contains:").handler(raw);
    clearStepTable(raw);

    // Validate top-level docString schema marker against response object
    setStepDocstringInfo(raw, { content: "#schema Order" });
    await stepByExpr(steps, "the response matches:").handler(raw);
    clearStepDocstring(raw);

    await stepByExpr(steps, "the request body is the file {string}").handler(raw, "note.txt");
    await stepByExpr(steps, "I PUT {word}").handler(raw, "/notes");
    expect(requests[2]?.data).toBe("hello secret-cafe-123");

    const missingPath = toPosixPath(join(dir, "missing.json"));
    await expect(
      stepByExpr(steps, "the request body is the file {string}").handler(raw, "missing.json")
    ).rejects.toThrowError(new RegExp(`AM4505.*${missingPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));

    await expect(
      stepByExpr(steps, "the request body is the file {string}").handler(raw, "bad.json")
    ).rejects.toThrowError(/AM4505.*invalid JSON/);
  });

  it("collects soft failures with redacted details and reports clear AM errors on misuse", async () => {
    const rawEnv = defineEnv({ SECRET_HEADER: e.string().secret().default("top-secret-header-val") });
    const { transport } = mockTransport(async () => {
      throw new Error("transport exploded");
    });

    const capturedReqs: HTTPRequest<unknown>[] = [];
    const failingTransport: HTTPTransport = {
      async send<TRequest, TResponse>(req: HTTPRequest<TRequest>): Promise<HTTPTransportResponse<TResponse>> {
        capturedReqs.push(req as HTTPRequest<unknown>);
        if (req.method === "GET") {
          return {
            status: 500 as StatusCode,
            statusText: "Internal Server Error",
            headers: { "content-type": "application/json" },
            data: { message: "failed top-secret-header-val" },
          } as unknown as HTTPTransportResponse<TResponse>;
        }
        return await transport.send(req, {});
      },
    };

    const softRoot = defineSuite({
      assertions: { mode: "soft" },
      env: rawEnv,
      fixtures() {
        return { http: httpClient({ transport: failingTransport, baseUrl: "https://soft.test" }) };
      },
      use: [httpSteps],
    });
    const { steps } = buildEnv(softRoot);
    const raw = {};

    // Reading status before any verb step fails with AM2507 naming "the response"
    await expect(stepByExpr(steps, "the status is {int}").handler(raw, 200)).rejects.toThrowError(/AM2507.*the response/);

    // Failed request still resets body/headers in `finally`
    setStepDocstringInfo(raw, { content: '{"secret":"drop"}' });
    await stepByExpr(steps, "the request body is:").handler(raw);
    clearStepDocstring(raw);
    await expect(stepByExpr(steps, "I POST {word}").handler(raw, "/explode")).rejects.toThrowError(/POST https:\/\/soft\.test\/explode failed: /);

    await stepByExpr(steps, "the header {string} is {string}").handler(raw, "authorization", "Bearer #(env.SECRET_HEADER)");
    await stepByExpr(steps, "I GET {word}").handler(raw, "/status");
    expect(capturedReqs[1]?.data).toBeUndefined();

    await expect(stepByExpr(steps, "the status is {int}").handler(raw, 201)).rejects.toThrowError(/500 Internal Server Error/);
    await expect(stepByExpr(steps, "the response header {string} is {string}").handler(raw, "Content-Type", "application/xml")).rejects.toThrowError(/header "Content-Type" mismatch/);

    // Verify failure message redacts secret
    setStepDocstringInfo(raw, { content: '{"expected":true}', mediaType: "json" });
    const matchErr = await stepByExpr(steps, "the response matches:")
      .handler(raw)
      .catch((err: unknown) => err as Error);
    clearStepDocstring(raw);
    expect(matchErr.message).not.toContain("top-secret-header-val");
    expect(matchErr.message).toContain("SECRET_HEADER");

    // Validation and error checks
    const namedPack = httpSteps.with({ name: "my-tech" });
    expect(namedPack.name).toBe("my-tech");
    expect(() => httpSteps.with(null as never)).toThrowError(/AM4501/);
    await expect(stepByExpr(steps, "the base url is {string}").handler(raw, "   ")).rejects.toThrowError(/AM4501/);
    await expect(stepByExpr(steps, "I GET {word}").handler(raw, '""')).rejects.toThrowError(/AM4501/);
    await expect(stepByExpr(steps, "I save the response as {string}").handler(raw, "response")).rejects.toThrowError(/AM4502/);
    await expect(stepByExpr(steps, "the request body is:").handler(raw)).rejects.toThrowError(/AM4505/);
    await expect(stepByExpr(steps, "the headers are:").handler(raw)).rejects.toThrowError(/AM4505/);
    await expect(stepByExpr(steps, "the query parameters are:").handler(raw)).rejects.toThrowError(/AM4505/);
    await expect(stepByExpr(steps, "the request body is the file {string}").handler(raw, "  ")).rejects.toThrowError(/AM4505/);
    await expect(stepByExpr(steps, "the response matches:").handler(raw)).rejects.toThrowError(/AM4505/);

    setStepDocstringInfo(raw, { content: '{"a":1}' });
    setStepTable(raw, [["a", "1"]]);
    await expect(stepByExpr(steps, "the response matches:").handler(raw)).rejects.toThrowError(/AM4505.*both/);
    clearStepTable(raw);
    clearStepDocstring(raw);

    setStepTable(raw, [["only-one-cell"]]);
    await expect(stepByExpr(steps, "the headers are:").handler(raw)).rejects.toThrowError(/AM4505.*2 cells/);
    clearStepTable(raw);

    setStepDocstringInfo(raw, { content: "{bad json", mediaType: "json" });
    await expect(stepByExpr(steps, "the request body is:").handler(raw)).rejects.toThrowError(/AM4505.*invalid JSON/);
    clearStepDocstring(raw);
  });

  it("handles repeated query params, single-quoted routes, app-space fixtures, table matches, and hard failure paths", async () => {
    const { transport, requests } = mockTransport((req) => {
      if (req.method === "HEAD") {
        return { status: 204 as StatusCode, statusText: "", headers: {}, data: "" };
      }
      return {
        status: 200 as StatusCode,
        statusText: "OK",
        headers: { "Content-Type": "application/json" },
        data: { ok: true, nested: { a: 1 } },
      };
    });

    const appPack = httpSteps.with({
      http: "customAppApi",
      space: "app",
      name: "  ",
    });
    expect(appPack.name).toBe("http-steps:customAppApi");

    const anonCustom = httpSteps.with({});
    expect(anonCustom.name).toBe("http-steps:custom");

    const root = defineSuite({
      fixtures({ layers }) {
        return layers(
          {
            http: httpClient({ transport, baseUrl: "https://top.test" }),
          },
          {
            customAppApi: ({ http }) => http.with({ baseUrl: "https://app.test" }),
          }
        );
      },
      use: [appPack],
    });

    const { steps } = buildEnv(root);
    const raw = {};

    // Referencing `#(response.data.ok)` before any verb step fails cleanly
    await expect(
      stepByExpr(steps, "the header {string} is {string}").handler(raw, "x-before", "#(response.data.ok)")
    ).rejects.toThrowError(/AM4502/);

    // Array JSON inferred without mediaType + single-quoted URL with root path & 3 repeated query values
    setStepDocstringInfo(raw, { content: "[1, 2]" });
    await stepByExpr(steps, "the request body is:").handler(raw);
    clearStepDocstring(raw);

    await stepByExpr(steps, "I PATCH {word}").handler(raw, "'http://plain.test?tag=a&tag=b&tag=c'");
    expect(requests[0]?.fullUrl).toBe("http://plain.test/?tag=a&tag=b&tag=c");
    expect(requests[0]?.data).toEqual([1, 2]);
    await stepByExpr(steps, "I save the response as {string}").handler(raw, "saved");

    // Non-scalar `#(saved.data)` and numeric `#(saved.status)` in headers & query parameters
    await stepByExpr(steps, "the header {string} is {string}").handler(raw, "x-obj", "#(saved.data)");
    await stepByExpr(steps, "the query parameter {string} is {string}").handler(raw, "meta", "#(saved.data)");
    setStepTable(raw, [
      ["statusNum", "#(saved.status)"],
      ["obj", "#(saved.data)"],
    ]);
    await stepByExpr(steps, "the query parameters are:").handler(raw);
    clearStepTable(raw);

    // `+json` media type and plain-text body without mediaType
    setStepDocstringInfo(raw, { content: '{"patch":true}', mediaType: "application/problem+json" });
    await stepByExpr(steps, "the request body is:").handler(raw);
    clearStepDocstring(raw);
    setStepDocstringInfo(raw, { content: "plain body text" });
    await stepByExpr(steps, "the request body is:").handler(raw);
    clearStepDocstring(raw);

    await stepByExpr(steps, "I HEAD {word}").handler(raw, "/");
    expect(requests[1]?.headers["x-obj"]).toContain('"ok":true');

    // `the response matches:` with a key/value table
    await stepByExpr(steps, "I GET {word}").handler(raw, "/check");
    await stepByExpr(steps, "the response header {string} is {string}").handler(raw, "content-type", "application/json");
    setStepTable(raw, [
      ["ok", "#boolean"],
      ["nested", "#object"],
    ]);
    await stepByExpr(steps, "the response matches:").handler(raw);
    clearStepTable(raw);

    // Hard failures on `the status is {string}` and `the response contains:`
    await expect(stepByExpr(steps, "the status is {string}").handler(raw, "Created")).rejects.toThrowError(/must have status 201/);
    setStepTable(raw, [["ok", "false"]]);
    await expect(stepByExpr(steps, "the response contains:").handler(raw)).rejects.toThrowError(/body must contain expected values/);
    clearStepTable(raw);
  });
});

describe("a body that is not JSON, in the technical response steps (D-163)", () => {
  function downloads() {
    const { transport } = mockTransport((req) => {
      const path = "/" + req.route.join("/");
      if (path === "/logo") {
        return { status: 200 as StatusCode, statusText: "OK", headers: { "content-type": "image/png" }, data: new Uint8Array([0x89, 0x50, 0x4e]) };
      }
      if (path === "/page") {
        return { status: 200 as StatusCode, statusText: "OK", headers: { "content-type": "text/html" }, data: "<h1>Hello</h1>" };
      }
      return { status: 200 as StatusCode, statusText: "OK", headers: { "content-type": "text/plain" }, data: "pong" };
    });
    const root = defineSuite({
      fixtures() {
        return { http: httpClient({ transport, baseUrl: "https://dl.test" }) };
      },
      use: [httpSteps],
    });
    return buildEnv(root).steps;
  }

  it("fails a JSON payload against bytes with the size and the type, not a crash", async () => {
    const steps = downloads();
    const raw = {};
    await stepByExpr(steps, "I GET {word}").handler(raw, "/logo");
    setStepDocstringInfo(raw, { content: JSON.stringify({ ok: true }), mediaType: "json" });
    const error = (await stepByExpr(steps, "the response matches:").handler(raw).catch((thrown: unknown) => thrown)) as Error;
    clearStepDocstring(raw);
    expect(error.message).toContain("body must match expected payload");
    expect(error.message).toContain("3 bytes of image/png");
    expect(error.message).toContain("not JSON");
  });

  it("fails a JSON payload against text with the type and the way to read JSON", async () => {
    const steps = downloads();
    const raw = {};
    await stepByExpr(steps, "I GET {word}").handler(raw, "/page");
    setStepDocstringInfo(raw, { content: JSON.stringify({ title: "Hello" }), mediaType: "json" });
    const error = (await stepByExpr(steps, "the response contains:").handler(raw).catch((thrown: unknown) => thrown)) as Error;
    clearStepDocstring(raw);
    expect(error.message).toContain("body must contain expected values");
    expect(error.message).toContain("text/html");
    expect(error.message).toContain("not JSON");
    expect(error.message).toContain('.parseAs("json")');
  });

  it("still checks a text body against text, with no override on the client", async () => {
    const steps = downloads();
    const raw = {};
    await stepByExpr(steps, "I GET {word}").handler(raw, "/ping");
    setStepDocstringInfo(raw, { content: "pong", mediaType: "text/plain" });
    await stepByExpr(steps, "the response matches:").handler(raw);
    await stepByExpr(steps, "the response contains:").handler(raw);
    clearStepDocstring(raw);
  });
});

describe("PR 663 focused review repros", () => {
  it("honors a full URL when the selected fixture already has route segments", async () => {
    const { transport, requests } = mockTransport(() => ({ status: 200 as StatusCode, statusText: "OK", headers: {}, data: {} }));
    const root = defineSuite({
      fixtures({ layers }) { return layers(
        { http: httpClient({ transport, baseUrl: "https://cafe.test" }) },
        { routedApi: ({ http }) => http.route("api", "v1") },
      ); },
      use: [httpSteps.with({ http: "routedApi" })],
    });
    const { steps } = buildEnv(root);
    await stepByExpr(steps, "I GET {word}").handler({}, "https://other.test/health?probe=1");
    expect(requests[0]?.fullUrl).toBe("https://other.test/health?probe=1");
    await stepByExpr(steps, "I GET {word}").handler({}, "https://other.test/");
    await stepByExpr(steps, "I GET {word}").handler({}, "/a//b/");
    expect(requests[1]?.fullUrl).toBe("https://other.test/");
    expect(requests[2]?.fullUrl).toBe("https://cafe.test/api/v1/a//b/");
  });

  it("allows a child to customize fields while inheriting technical steps", () => {
    const root = defineSuite({ fixtures() { return { http: httpClient({ baseUrl: "https://cafe.test" }) }; }, use: [httpSteps] });
    expect(() => root.group("customized", {
      use: [httpSteps.with({ fields: { "order id": "id" } })],
    })).not.toThrow();
    const child = httpSteps.with({ fields: { "order id": "id" } });
    const grandchild = child.with({ payloadDir: "payloads" });
    expect(() => root.group("other", { use: [child] }).module("nested", { use: [grandchild] })).not.toThrow();
    const explicit = httpSteps.with({ responsePhrase: "custom response" });
    expect(() => root.group("explicit", { use: [explicit] }).module("nested", { use: [explicit.with({ fields: {} })] })).toThrow(/AM2529/);
  });

  it("uses customized child steps to check a response", async () => {
    const { transport } = mockTransport(() => ({ status: 200 as StatusCode, statusText: "OK", headers: {}, data: { id: "order-1" } }));
    const root = defineSuite({ fixtures() { return { http: httpClient({ transport, baseUrl: "https://cafe.test" }) }; }, use: [httpSteps] });
    const custom = httpSteps.with({ fields: { "order id": "id" } });
    const child = root.group("child-check", { use: [custom] });
    const { steps } = buildEnv(child);
    const raw = {};
    await stepByExpr(steps, "I GET {word}").handler(raw, "/orders/1");
    setStepTable(raw, [["order id", "order-1"]]);
    await stepByExpr(steps, "the response contains:").handler(raw);
    clearStepTable(raw);
    await expect(stepByExpr(steps, "the status is {int}").handler(raw, 201)).rejects.toThrow(/http-steps:custom response/);
  });

  it("preserves a full URL's trailing and repeated path slashes", async () => {
    const { transport, requests } = mockTransport(() => ({ status: 200 as StatusCode, statusText: "OK", headers: {}, data: {} }));
    const root = defineSuite({ fixtures() { return { http: httpClient({ transport, baseUrl: "https://cafe.test" }) }; }, use: [httpSteps] });
    const { steps } = buildEnv(root);
    await stepByExpr(steps, "I GET {word}").handler({}, "https://other.test/a//b/");
    expect(requests[0]?.fullUrl).toBe("https://other.test/a//b/");
  });
});

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return { ...actual, readFileSync: vi.fn(actual.readFileSync) };
});

it("normalizes Windows paths in file error causes while retaining the cause", async () => {
  const cause = new Error("ENOENT: open 'C:\\repo\\payloads\\missing.json'");
  vi.mocked(readFileSync).mockImplementationOnce(() => { throw cause; });
  const root = defineSuite({ fixtures() { return { http: httpClient({ baseUrl: "https://cafe.test" }) }; }, use: [httpSteps] });
  const error = await stepByExpr(buildEnv(root).steps, "the request body is the file {string}").handler({}, "missing.json").catch((err: Error) => err);
  expect(error.message).toContain("C:/repo/payloads/missing.json");
  expect(error.message).not.toContain("C:\\repo");
  expect(error.cause).toBe(cause);
});

it("sends the client's credentials to its own origin only, and a header the feature sets to any", async () => {
  const { transport, requests } = mockTransport(() => ({ status: 200 as StatusCode, statusText: "OK", headers: {}, data: {} }));
  const root = defineSuite({
    fixtures() { return { http: httpClient({ transport, baseUrl: "https://cafe.test", headers: { authorization: "Bearer cafe" } }) }; },
    use: [httpSteps],
  });
  const steps = buildEnv(root).steps;
  const world = {};
  const get = (target: string) => stepByExpr(steps, "I GET {word}").handler(world, target);

  await get("https://cafe.test/menu");
  await get("https://other.test/menu");
  await stepByExpr(steps, "the header {string} is {string}").handler(world, "authorization", "Bearer other");
  await get("https://other.test/menu");
  await stepByExpr(steps, "the base url is {string}").handler(world, "https://other.test");
  await get("/menu");

  expect(requests.map((request) => request.headers["authorization"])).toEqual(["Bearer cafe", undefined, "Bearer other", undefined]);
});

describe("tier 1 declared surface (K1, D-104)", () => {
  it("refuses an unknown key in httpSteps.with(...)", () => {
    expect(() => httpSteps.with({ payloadDirectory: "payloads" } as never)).toThrowError(
      /AM4501: .+: http-steps\.with\(\.\.\.\): unknown key "payloadDirectory" in the options\. The options take: name, http, space, payloadDir, schemas, fields, responsePhrase, functions and envelope\.$/
    );
  });
});
