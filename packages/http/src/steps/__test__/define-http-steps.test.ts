import { EnsureError, is, type StandardSchemaLike } from "@autometa/assertions";
import { clearStepTable, setStepDocstringInfo, setStepTable } from "@autometa/executor";
import { defineEnv, e } from "@autometa/env";
import { createTreeEnvironment, defineMatcher, defineParameterType, defineSuite, getRegistry, readNode, resetRegistry, response, type HookRegistration, type NodeMeta, type StepRegistration } from "@autometa/suite-tree";
import { beforeEach, describe, expect, it } from "vitest";
import { httpClient } from "../../runner";
import type { HttpSpec } from "../../spec";
import type { HTTPRequest } from "../../http-request";
import type { HTTPTransport, HTTPTransportResponse } from "../../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../../types";
import { defineHttpSteps, httpOutcomeSteps, statusCodeParam } from "../index";
import { MappedCheckError, formatMappedCheckFailure, reportCheckFailure } from "../format-failure";
import { HTTPResponseBuilder } from "../../http-response";
import { HTTPRequest } from "../../http-request";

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

const drink = defineParameterType({
  name: "drink",
  regexp: /Flat White|Latte|Espresso/,
  transformer: (text: string) => text,
});

const toBeOnTheMenu = defineMatcher({
  check: (actual: unknown) => ({ pass: actual === "Flat White" || actual === "Latte" || actual === "Espresso" }),
});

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

const ErrorSchema: StandardSchemaLike<{ readonly error: string }> = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate(value: unknown) {
      if (typeof value === "object" && value !== null && "error" in value) {
        return { value: value as { readonly error: string } };
      }
      return { issues: [{ message: "missing error" }] };
    },
  },
};

const cafeSpec: HttpSpec = {
  name: "cafe-spec",
  hash: "sha256:cafe-spec",
  match: () => undefined,
  operations: [
    { id: "createOrder", method: "post", path: "/orders", responses: [{ status: "201" }, { status: "409" }] },
    { id: "getOrder", method: "get", path: "/orders/{id}", responses: [{ status: "200" }, { status: "404" }] },
  ],
};

beforeEach(() => {
  resetRegistry();
});

describe("defineHttpSteps end-to-end with @autometa/suite-tree", () => {
  it("builds requests, parses tables, validates returns (skipping empty 4xx), checks markers, and exposes pack.state", async () => {
    const { transport, requests } = mockTransport((req) => {
      const path = "/" + req.route.join("/");
      if (req.method === "POST" && path === "/orders") {
        const body = req.data as { items: [{ name: string; size?: string; shots?: number }] };
        if (body.items[0].name === "Espresso") {
          return { status: 409 as StatusCode, statusText: "Conflict", headers: { "x-trace": "t1" }, data: "" };
        }
        return {
          status: 201 as StatusCode,
          statusText: "Created",
          headers: { location: "/orders/ord_99" },
          data: {
            ticket: "ord_99",
            status: "queued",
            items: [{ name: body.items[0].name, size: body.items[0].size ?? "12oz", shots: body.items[0].shots ?? 1 }],
            tags: ["hot", "milk"],
          },
        };
      }
      return {
        status: 200 as StatusCode,
        statusText: "OK",
        headers: {},
        data: { ticket: "ord_99", status: "queued" },
      };
    });

    const orderSteps = defineHttpSteps("orders", {
      parameterTypes: [drink],
      responses: { order: "Place Drink Order", lookup: "Fetch Drink Order" },
      fields: { drink: "items[0].name" },
      schemas: { Order: OrderSchema },
      actions: {
        "I order a {drink}": {
          args: ["drink"],
          request: "POST /orders",
          body: { items: [{ name: "#(drink)", size: "12oz" }] },
          table: { fills: "items[0]", types: { shots: "int" } },
          returns: { 201: OrderSchema, "4xx": ErrorSchema },
          storeAs: "order",
        },
        "I fetch the order": {
          operation: "getOrder",
          path: { id: "#(order.data.ticket)" },
          withoutHeaders: ["x-temp"],
          storeAs: "lookup",
        },
      },
      checks: {
        "the order is queued with table": {
          response: "order",
          status: 201,
          header: { location: "#regex ^/orders/ord_\\d+$" },
          contains: "#(table)",
        },
        "the order is valid JSON payload": {
          response: "order",
          matches: {
            ticket: "#regex ^ord_\\d+$",
            status: "queued",
            items: [{ name: "#toBeOnTheMenu", size: "12oz", shots: 2 }],
            tags: "#[] #string",
          },
        },
        "the lookup succeeded": { response: "lookup", status: 200 },
        "the empty conflict passed 4xx skip": { response: "order", status: 409 },
      },
    });

    const root = defineSuite({
      parameterTypes: [drink],
      assertions: { matchers: { toBeOnTheMenu } },
      fixtures() {
        return {
          http: httpClient({
            transport,
            baseUrl: "https://cafe.test",
            spec: cafeSpec,
            headers: { "x-temp": "drop-me", "x-keep": "yes" },
          }),
        };
      },
      use: [orderSteps],
    });

    let readFromStep: unknown;
    root.Then("hand-written step reads pack state", () => {
      readFromStep = orderSteps.state.order.get().data;
    });

    const built = buildEnv(root);
    const findStep = (expr: string) => {
      const found = built.steps.find((s) => s.expression === expr);
      if (!found) throw new Error(`Missing step ${expr}`);
      return found;
    };

    const raw = {};
    setStepTable(raw, [
      ["shots", "2"],
      ["size", "12oz"],
    ]);
    await findStep("I order a {drink}").handler(raw, "Flat White");
    expect(requests[0]?.data).toEqual({ items: [{ name: "Flat White", size: "12oz", shots: 2 }] });

    setStepTable(raw, [
      ["status", "queued"],
      ["drink", "Flat White"],
    ]);
    await findStep("the order is queued with table").handler(raw);
    await findStep("the order is valid JSON payload").handler(raw);
    await findStep("I fetch the order").handler(raw);
    expect(requests[1]?.template).toBe("/orders/{id}");
    expect(requests[1]?.headers["x-temp"]).toBeUndefined();
    expect(requests[1]?.headers["x-keep"]).toBe("yes");
    await findStep("the lookup succeeded").handler(raw);
    // A host takes a step's table away when the step ends; this step has none, and declares none.
    clearStepTable(raw);
    await findStep("hand-written step reads pack state").handler(raw);
    expect((readFromStep as { ticket: string }).ticket).toBe("ord_99");

    // Empty body on 409 must not fail 4xx schema validation (D-29 item 2).
    const raw409 = {};
    await findStep("I order a {drink}").handler(raw409, "Espresso");
    await findStep("the empty conflict passed 4xx skip").handler(raw409);
  });

  it("supports D-88 lexical re-attachment on overridden http and .with({ http }) derived fixtures", async () => {
    const { transport, requests } = mockTransport((req) => ({
      status: 200 as StatusCode,
      statusText: "OK",
      headers: {},
      data: { url: req.fullUrl },
    }));

    const pingSteps = defineHttpSteps("ping", {
      responses: { ping: "Ping Service" },
      actions: {
        "I ping the service": { request: "GET /ping", storeAs: "ping" },
      },
      checks: {
        "the service responds OK": { response: "ping", status: 200 },
      },
    });

    const root = defineSuite({
      fixtures() {
        return {
          http: httpClient({ transport, baseUrl: "https://root.test" }),
        };
      },
    });

    const defaultGroup = root.group("public", {
      use: [pingSteps],
    });

    const overriddenGroup = defaultGroup.module("admin", {
      fixtures({ override }) {
        return {
          http: override(({ http }) => http.with({ baseUrl: "https://admin.test" })),
        };
      },
      use: [pingSteps],
    });

    const namedServiceGroup = root.group("loyalty", {
      fixtures() {
        return {
          loyaltyApi: ({ http }) => http.with({ baseUrl: "https://loyalty.test" }),
        };
      },
      use: [pingSteps.with({ http: "loyaltyApi" })],
    });

    await buildEnv(defaultGroup).steps[0]?.handler({});
    expect(requests[0]?.fullUrl).toBe("https://root.test/ping");

    const adminBuilt = buildEnv(overriddenGroup);
    // D-88 lexical binding: the child group's own re-attachment is the last registration for that expression in the chain.
    const adminPing = [...adminBuilt.steps].reverse().find((s) => s.expression === "I ping the service");
    await adminPing?.handler({});
    expect(requests[1]?.fullUrl).toBe("https://admin.test/ping");

    const loyaltyBuilt = buildEnv(namedServiceGroup);
    const loyaltyPing = [...loyaltyBuilt.steps].reverse().find((s) => s.expression === "I ping the service");
    await loyaltyPing?.handler({});
    expect(requests[2]?.fullUrl).toBe("https://loyalty.test/ping");
  });

  it("enforces PACK_ON_ATTACH checks for missing env keys (AM4502) and unknown custom matchers (AM4504)", () => {
    const envPack = defineHttpSteps("env-pack", {
      responses: { ping: "Ping Env" },
      actions: {
        "I ping with secret": {
          request: "GET /ping",
          headers: { "x-secret": "#(env.MISSING_KEY)" },
          storeAs: "ping",
        },
      },
    });

    expect(() =>
      defineSuite({
        env: defineEnv({ OTHER_KEY: e.string().default("a") }),
        fixtures() {
          return { http: httpClient({ baseUrl: "https://a.test" }) };
        },
        use: [envPack],
      })
    ).toThrowError(/AM4502.*MISSING_KEY/);

    resetRegistry();
    const matcherPack = defineHttpSteps("matcher-pack", {
      responses: { ping: "Ping Matcher" },
      actions: {
        "I ping": { request: "GET /ping", storeAs: "ping" },
      },
      checks: {
        "it has custom matcher": {
          response: "ping",
          contains: { ok: "#notARealMatcher" },
        },
      },
    });

    expect(() =>
      defineSuite({
        fixtures() {
          return { http: httpClient({ baseUrl: "https://a.test" }) };
        },
        use: [matcherPack],
      })
    ).toThrowError(/AM4504.*#notARealMatcher/);
  });

  it("collects all failing assertions under soft mode and rejects duplicate response phrases with AM2529", async () => {
    const { transport } = mockTransport(() => ({
      status: 404 as StatusCode,
      statusText: "Not Found",
      headers: {},
      data: { ok: false },
    }));

    const softSteps = defineHttpSteps("soft", {
      responses: { res: "Soft Check" },
      actions: {
        "I call": { request: "GET /soft", storeAs: "res" },
      },
      checks: {
        "it passes status and body": {
          response: "res",
          status: 200,
          contains: { ok: true },
        },
      },
    });

    const softRoot = defineSuite({
      assertions: { mode: "soft" },
      fixtures() {
        return { http: httpClient({ transport, baseUrl: "https://soft.test" }) };
      },
      use: [softSteps],
    });

    const built = buildEnv(softRoot);
    const raw = {};
    await built.steps[0]?.handler(raw);
    await expect(built.steps[1]?.handler(raw)).rejects.toThrowError(/2 assertions failed/);

    resetRegistry();
    const dupPack = defineHttpSteps("dup", {
      responses: { order: "Place Order" },
      actions: { "I act": { request: "GET /x", storeAs: "order" } },
    });
    expect(() =>
      defineSuite({
        state: { existing: response<unknown>("Place Order") },
        fixtures() {
          return { http: httpClient({ baseUrl: "https://x.test" }) };
        },
        use: [dupPack],
      })
    ).toThrowError(/AM2529/);
  });

  it("supports docString payloads and call/check escapes with call site redaction", async () => {
    const rawEnv = defineEnv({ TOP_SECRET: e.string().secret().default("super-secret-xyz") });
    const { transport } = mockTransport(() => ({
      status: 500 as StatusCode,
      statusText: "Internal Server Error",
      headers: {},
      data: { leaked: "super-secret-xyz", count: 1 },
    }));

    const escapeSteps = defineHttpSteps("escapes", {
      responses: { item: "Create Item" },
      actions: {
        "I send docString": {
          request: "POST /items",
          headers: ({ env }) => ({ authorization: `Bearer ${String(env["TOP_SECRET"])}` }),
          body: "#(docString)",
          storeAs: "item",
        },
      },
      checks: {
        "custom check passes": {
          response: "item",
          status: 200,
          check: () => undefined,
        },
      },
    });

    const root = defineSuite({
      env: rawEnv,
      fixtures() {
        return { http: httpClient({ transport, baseUrl: "https://escape.test" }) };
      },
      use: [escapeSteps],
    });

    const built = buildEnv(root);
    const raw = {};
    setStepDocstringInfo(raw, { content: '{"name":"cookie"}', mediaType: "json" });
    await built.steps[0]?.handler(raw);
    const err = await built.steps[1]?.handler(raw).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect(err?.message).not.toContain("super-secret-xyz");
    expect(err?.message).toContain("Create Item");
  });

  it("reads an untagged doc string as JSON in a check (PF-10), and a request body as written", async () => {
    const { transport, requests } = mockTransport(() => ({
      status: 200 as StatusCode,
      statusText: "OK",
      headers: {},
      data: true,
    }));

    const pack = defineHttpSteps("doc-strings", {
      responses: { answer: "Ask" },
      actions: {
        "I ask with the doc string": {
          request: "POST /ask",
          body: "#(docString)",
          storeAs: "answer",
        },
      },
      checks: {
        "the answer is the doc string": { response: "answer", status: 200, matches: "#(docString)" },
      },
    });
    const root = defineSuite({
      fixtures() {
        return { http: httpClient({ transport, baseUrl: "https://ask.test" }) };
      },
      use: [pack],
    });
    const { steps } = buildEnv(root);
    const raw = {};

    setStepDocstringInfo(raw, { content: "true" });
    await steps[0]?.handler(raw);
    expect(requests[0]?.data).toBe("true");
    await steps[1]?.handler(raw);

    setStepDocstringInfo(raw, { content: "false" });
    const failure = await steps[1]?.handler(raw).catch((e: unknown) => e as Error);
    expect(failure?.message).toContain("body must match expected payload");

    setStepDocstringInfo(raw, { content: "true", mediaType: "text" });
    const asText = await steps[1]?.handler(raw).catch((e: unknown) => e as Error);
    expect(asText?.message).toContain("body must match expected payload");
  });

  it.each([
    ["a JSON body", "application/json", "true"],
    ["a text body", "text/plain", "true"],
  ])("a mapped check compares an untagged doc string true with %s as that body is (PF-10, D-163)", async (_kind, contentType, data) => {
    const { transport } = mockTransport(() => ({
      status: 200 as StatusCode,
      statusText: "OK",
      headers: { "content-type": contentType },
      data,
    }));
    const pack = defineHttpSteps("doc-string-kinds", {
      responses: { answer: "Ask" },
      actions: { "I ask": { request: "GET /ask", storeAs: "answer" } },
      checks: {
        "the answer is:": { response: "answer", status: 200, matches: "#(docString)" },
        "the answer holds:": { response: "answer", status: 200, contains: "#(docString)" },
      },
    });
    const root = defineSuite({
      fixtures() {
        return { http: httpClient({ transport, baseUrl: "https://ask.test" }) };
      },
      use: [pack],
    });
    const { steps } = buildEnv(root);
    const raw = {};
    await steps[0]?.handler(raw);
    setStepDocstringInfo(raw, { content: "true" });
    await steps[1]?.handler(raw);
    await steps[2]?.handler(raw);
    setStepDocstringInfo(raw, { content: "false" });
    const failure = await steps[1]?.handler(raw).catch((e: unknown) => e as Error);
    expect(failure?.message).toContain("body must match expected payload");
  });

  it("enforces exact status schemas over status-class schemas regardless of declaration order", async () => {
    let nextStatus: StatusCode = 201;
    let nextData: unknown = { id: "ord_1" };
    const { transport } = mockTransport(() => ({
      status: nextStatus,
      statusText: "",
      headers: {},
      data: nextData,
    }));

    const CreatedSchema: StandardSchemaLike<{ readonly created: true }> = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate(value: unknown) {
          if (typeof value === "object" && value !== null && (value as { created?: unknown }).created === true) {
            return { value: value as { readonly created: true } };
          }
          return { issues: [{ message: "missing created:true", path: ["created"] }] };
        },
      },
    };
    const GeneralSuccessSchema: StandardSchemaLike<{ readonly ok: boolean }> = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate(value: unknown) {
          if (typeof value === "object" && value !== null && typeof (value as { ok?: unknown }).ok === "boolean") {
            return { value: value as { readonly ok: boolean } };
          }
          return { issues: [{ message: "missing ok boolean", path: ["ok"] }] };
        },
      },
    };

    const schemaSteps = defineHttpSteps("schema-precedence", {
      responses: { order: "Place Order" },
      actions: {
        "I submit payload": {
          request: "POST /orders",
          returns: {
            201: CreatedSchema,
            "2xx": GeneralSuccessSchema,
          },
          storeAs: "order",
        },
      },
    });

    const root = defineSuite({
      fixtures() {
        return { http: httpClient({ transport, baseUrl: "https://cafe.test" }) };
      },
      use: [schemaSteps],
    });
    const built = buildEnv(root);

    nextStatus = 201;
    nextData = { ok: true }; // valid for 2xx, invalid for 201 CreatedSchema
    const err201 = await built.steps[0]?.handler({}).catch((e: unknown) => e as { name: string; originalError?: Error });
    expect(err201?.name).toBe("HTTPSchemaValidationError");
    expect(err201?.originalError?.message).toContain("missing created:true");

    nextStatus = 201;
    nextData = { created: true };
    await built.steps[0]?.handler({});

    nextStatus = 200;
    nextData = { ok: true };
    await built.steps[0]?.handler({});

    nextStatus = 204;
    nextData = "";
    await built.steps[0]?.handler({});
  });

  it("uses validated mapping operation metadata when an explicitly selected client has no attached spec", async () => {
    const { transport, requests } = mockTransport(() => ({
      status: 201 as StatusCode,
      statusText: "Created",
      headers: {},
      data: { ticket: "ord_99" },
    }));

    const specSteps = defineHttpSteps("specless-target", {
      spec: {
        name: "cafe-api",
        hash: "sha256:cafe",
        match: () => undefined,
        operations: [
          { id: "createOrder", method: "post", path: "/orders", responses: [{ status: "201" }] },
        ],
      },
      responses: { order: "Spec Order" },
      actions: {
        "I submit via operation": {
          operation: "createOrder",
          body: { drink: "latte" },
          storeAs: "order",
        },
      },
      checks: {
        "spec order succeeded": {
          response: "order",
          status: 201,
        },
      },
    });

    const root = defineSuite({
      fixtures() {
        return {
          http: httpClient({ transport, baseUrl: "https://specless.test" }),
        };
      },
      use: [specSteps.with({ http: "http" }), httpOutcomeSteps],
    });
    const built = buildEnv(root);
    const raw = {};
    await built.steps[0]?.handler(raw);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe("POST");
    expect(requests[0]?.fullUrl).toBe("https://specless.test/orders");
    await built.steps[1]?.handler(raw);
    const succeededStep = built.steps.find((s) => s.expression === "my {string} request succeeded");
    await succeededStep?.handler(raw, "Spec Order");

    // If the explicitly targeted client carries a DIFFERENT spec lacking the operation, AM4320 still fires.
    resetRegistry();
    const otherRoot = defineSuite({
      fixtures() {
        return {
          otherApi: httpClient({
            transport,
            baseUrl: "https://other.test",
            spec: { name: "other-api", hash: "h", match: () => undefined, operations: [] },
          }),
        };
      },
      use: [specSteps.with({ http: "otherApi" })],
    });
    await expect(buildEnv(otherRoot).steps[0]?.handler({})).rejects.toThrowError(/AM4320/);
  });

  it("does not resolve sibling clients on request: steps and handles headers/query/withoutHeaders/soft/failure checks", async () => {
    let siblingBuilt = false;
    const { transport, requests } = mockTransport(() => ({
      status: 200 as StatusCode,
      statusText: "OK",
      headers: { "content-type": "application/json", "x-req": "seen" },
      data: { ok: false, secretNote: "dropped" },
    }));

    expect(statusCodeParam.name).toBe("statusCode");
    const stepsPack = defineHttpSteps("rich-request", {
      parameterTypes: [drink],
      responses: { res: "Rich Call" },
      actions: {
        "I call rich {drink}": {
          request: "GET /drinks/{drink}",
          withoutHeaders: ["x-drop"],
          headers: { "x-custom": "yes", "x-num": 7 },
          query: { include: "prices" },
          storeAs: "res",
        },
      },
      checks: {
        "the binary check reports failures cleanly": {
          response: "res",
          status: 201,
          header: { "content-type": "#regex ^text/plain" },
          matches: { wrong: true },
          check: () => {
            throw new Error("boom-custom");
          },
        },
      },
    });

    const softRoot = defineSuite({
      assertions: { mode: "soft" },
      parameterTypes: [drink],
      fixtures({ packageFixture }) {
        return {
          http: httpClient({ transport, baseUrl: "https://rich.test", headers: { "x-drop": "secret" } }),
          secondary: packageFixture(() => {
            siblingBuilt = true;
            return { ok: true };
          }),
        };
      },
      use: [stepsPack],
    });

    const built = buildEnv(softRoot);
    const raw = {};
    await built.steps[0]?.handler(raw, "Latte");
    expect(siblingBuilt).toBe(false);
    expect(requests[0]?.headers["x-drop"]).toBeUndefined();
    expect(requests[0]?.headers["x-custom"]).toBe("yes");
    expect(requests[0]?.fullUrl).toContain("include=prices");

    const softFailure = await built.steps[1]?.handler(raw).catch((e: unknown) => e as Error);
    expect(softFailure?.message).toContain("4 assertions failed");
    expect(softFailure?.message).toContain("must have status 201");
    expect(softFailure?.message).toContain("secretNote");
  });

  it("maps request: \"QUERY /path\" with a body and a route variable (D-156)", async () => {
    const { transport, requests } = mockTransport(() => ({
      status: 200 as StatusCode,
      statusText: "OK",
      headers: { "content-type": "application/json" },
      data: { orders: [] },
    }));
    const pack = defineHttpSteps("order-search", {
      responses: { search: "Order Search" },
      actions: {
        "I search the {word} orders for {word}": {
          args: ["shop", "status"],
          request: "QUERY /shops/{shop}/orders/search",
          body: { status: "#(status)" },
          storeAs: "search",
        },
      },
      checks: { "the search succeeded": { response: "search", status: 200, matches: { orders: [] } } },
    });
    const root = defineSuite({
      fixtures() {
        return { http: httpClient({ transport, baseUrl: "https://cafe.test" }) };
      },
      use: [pack],
    });

    const built = buildEnv(root);
    const raw = {};
    await built.steps[0]?.handler(raw, "soho", "open");
    expect(requests[0]?.method).toBe("QUERY");
    expect(requests[0]?.fullUrl).toBe("https://cafe.test/shops/soho/orders/search");
    expect(requests[0]?.data).toEqual({ status: "open" });
    await built.steps[1]?.handler(raw);
  });

  it("rejects malformed defineHttpSteps declarations with AM4501/AM4502/AM4506", () => {
    expect(() =>
      defineHttpSteps("bad-responses", {
        responses: {},
        actions: {},
      })
    ).toThrowError(/AM4501/);

    expect(() =>
      defineHttpSteps("bad-op-and-req", {
        responses: { r: "R" },
        actions: {
          "both": { request: "GET /x", operation: "op", storeAs: "r" } as never,
        },
      })
    ).toThrowError(/AM4501/);

    expect(() =>
      defineHttpSteps("missing-route-var", {
        responses: { r: "R" },
        actions: {
          "get item": { request: "GET /items/{id}", storeAs: "r" },
        },
      })
    ).toThrowError(/AM4502/);

    expect(() =>
      defineHttpSteps("bad-returns-key", {
        responses: { r: "R" },
        actions: {
          "bad returns": { request: "GET /x", returns: { bogus: OrderSchema } as never, storeAs: "r" },
        },
      })
    ).toThrowError(/AM4506/);
  });

  it("formats failure excerpts for binary payloads, long bodies, circular values, and missing locations", async () => {
    const req = new HTTPRequest({ method: "POST", baseUrl: "https://ex.test", route: ["bin"], headers: { authorization: "Bearer secret" } });
    const binRes = HTTPResponseBuilder.create()
      .status(502)
      .statusText("Bad Gateway")
      .request(req)
      .header("content-type", "image/png")
      .data(new Uint8Array([0xff, 0xfe, 0x00, 0x80]))
      .build();
    const binText = await formatMappedCheckFailure({
      phrase: "Binary Call",
      summary: "failed",
      detail: "bad gateway",
      response: binRes,
    });
    expect(binText).toContain("response 'Binary Call' failed");
    expect(binText).toContain("4 bytes of image/png");
    const untyped = await formatMappedCheckFailure({
      phrase: "Binary Call",
      summary: "failed",
      detail: "bad gateway",
      response: HTTPResponseBuilder.create().status(502).request(req).data(new Uint8Array([0x61, 0x62])).build(),
    });
    expect(untyped).toContain("2 bytes of unknown type");

    const circular: Record<string, unknown> = { a: 1 };
    circular["self"] = circular;
    const longReq = new HTTPRequest({
      method: "POST",
      baseUrl: "https://ex.test",
      route: ["bin"],
      headers: { authorization: "Bearer secret" },
      data: circular,
    });
    const longRes = HTTPResponseBuilder.create()
      .status(500)
      .request(longReq)
      .data("x".repeat(1200))
      .build();
    const longText = await formatMappedCheckFailure({
      mappingLocation: "src/steps.ts:10",
      phrase: "Long Call",
      summary: "failed",
      detail: "boom",
      response: longRes,
    });
    expect(longText).toContain("more characters");
    expect(longText).toContain("[object Object]");
  });

  it("throws a failed mapped check as an EnsureError with the rendered message, when there is no step context", async () => {
    const req = new HTTPRequest({ method: "GET", baseUrl: "https://ex.test", route: ["orders"] });
    const res = HTTPResponseBuilder.create().status(502).statusText("Bad Gateway").request(req).data("boom").build();
    const expected = await formatMappedCheckFailure({
      phrase: "Place Order",
      summary: "must have status 2xx",
      detail: "expected status 2xx, received 502 Bad Gateway",
      response: res,
    });
    const thrown = await reportCheckFailure(undefined, {
      phrase: "Place Order",
      summary: "must have status 2xx",
      detail: "expected status 2xx, received 502 Bad Gateway",
      response: res,
    }).catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(MappedCheckError);
    expect(thrown).toBeInstanceOf(EnsureError);
    expect((thrown as EnsureError).message).toBe(expected);
    expect((thrown as EnsureError).actual).toBe(502);
    expect((thrown as EnsureError).matcher).toBe("check");
  });
});

describe("a body that is not JSON, checked against a payload (D-163)", () => {
  const LOGO = new Uint8Array([0x89, 0x50, 0x4e]);

  function downloads() {
    const { transport } = mockTransport((req) => {
      const path = "/" + req.route.join("/");
      if (path === "/logo") {
        return { status: 200 as StatusCode, statusText: "OK", headers: { "content-type": "image/png" }, data: LOGO };
      }
      if (path === "/page") {
        return { status: 200 as StatusCode, statusText: "OK", headers: { "content-type": "text/html" }, data: "<h1>Hello</h1>" };
      }
      return { status: 200 as StatusCode, statusText: "OK", headers: { "content-type": "application/json" }, data: { ok: true } };
    });
    const pack = defineHttpSteps("downloads", {
      responses: { res: "Download" },
      actions: {
        "I fetch the logo": { request: "GET /logo", storeAs: "res" },
        "I fetch the page": { request: "GET /page", storeAs: "res" },
        "I fetch the status": { request: "GET /status", storeAs: "res" },
      },
      checks: {
        "the download matches an object": { response: "res", matches: { ok: true } },
        "the download contains an object": { response: "res", contains: { ok: true } },
        "the download matches a list": { response: "res", matches: [1, 2] },
        "the download matches any string": { response: "res", matches: is.any(String) },
        "the download contains the greeting": { response: "res", contains: is.stringContaining("Hello") },
      },
    });
    const root = defineSuite({
      fixtures() {
        return { http: httpClient({ transport, baseUrl: "https://dl.test" }) };
      },
      use: [pack],
    });
    const steps = buildEnv(root).steps;
    const step = (expression: string) => {
      const found = steps.find((candidate) => candidate.expression === expression);
      if (!found) {
        throw new Error(`Missing step "${expression}"`);
      }
      return found;
    };
    return { step, raw: {} };
  }

  it("fails a check that matches an object against bytes, naming the size and the type", async () => {
    const { step, raw } = downloads();
    await step("I fetch the logo").handler(raw);
    const error = await step("the download matches an object").handler(raw).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(EnsureError);
    expect((error as Error).message).toContain("body must match expected payload");
    expect((error as Error).message).toContain("3 bytes of image/png");
    expect((error as Error).message).toContain("not JSON");
    expect((error as Error).message).not.toMatch(/TypeError/);
  });

  it("fails a check that contains an object against text, naming the type and the way to read JSON", async () => {
    const { step, raw } = downloads();
    await step("I fetch the page").handler(raw);
    const error = await step("the download contains an object").handler(raw).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(EnsureError);
    expect((error as Error).message).toContain("body must contain expected values");
    expect((error as Error).message).toContain("text/html");
    expect((error as Error).message).toContain("not JSON");
    expect((error as Error).message).toContain('.parseAs("json")');
  });

  it("fails a check that matches a list against text the same way", async () => {
    const { step, raw } = downloads();
    await step("I fetch the page").handler(raw);
    await expect(step("the download matches a list").handler(raw)).rejects.toThrowError(/text \(text\/html\), not JSON/);
  });

  it("lets a matcher decide for a text body: is.any(String) and a stringContaining matcher pass", async () => {
    const { step, raw } = downloads();
    await step("I fetch the page").handler(raw);
    await step("the download matches any string").handler(raw);
    await step("the download contains the greeting").handler(raw);
  });

  it("still refuses a plain object or list payload against text, while a matcher is left to run", async () => {
    const { step, raw } = downloads();
    await step("I fetch the page").handler(raw);
    await expect(step("the download matches an object").handler(raw)).rejects.toThrowError(/not JSON/);
    await expect(step("the download matches a list").handler(raw)).rejects.toThrowError(/not JSON/);
    // A matcher that does not fit fails as a matcher, not as "text is not JSON".
    await step("I fetch the status").handler(raw);
    const error = (await step("the download matches any string").handler(raw).catch((thrown: unknown) => thrown)) as Error;
    expect(error.message).not.toContain("not JSON");
  });

  it("still passes a JSON body against an object, and shows bytes as a size in the failure output", async () => {
    const { step, raw } = downloads();
    await step("I fetch the status").handler(raw);
    await step("the download matches an object").handler(raw);
    await step("I fetch the logo").handler(raw);
    const error = (await step("the download matches an object").handler(raw).catch((thrown: unknown) => thrown)) as Error;
    // The response line of the failure output: the body is a size and a type, never garbled text.
    expect(error.message).toMatch(/← 200 OK[\s\S]*3 bytes of image\/png/);
  });
});

describe("declared surface: an unknown key is refused where it is written (K1, D-104)", () => {
  // The message names the location, so each test matches the text after it.
  const refusal = (text: string): RegExp => new RegExp(`AM4501: .+: ${text}`);

  it("refuses an unknown key in an action, with the nearest known key and the keys an action takes", () => {
    expect(() =>
      defineHttpSteps("typo-action", {
        responses: { r: "R" },
        actions: {
          "I go": { request: "GET /a", storeAs: "r", suceeds: 200 } as never,
        },
      })
    ).toThrowError(
      refusal(
        `'I go': unknown key "suceeds" in an action\\. Did you mean "succeeds"\\? An action takes: args, keyword, request, operation, path, query, headers, withoutHeaders, body, envelope, message, attributes, table, returns, succeeds, fails, mustSucceed and storeAs\\.$`
      )
    );
  });

  it("refuses a steps key on an action (D-121: no composite step)", () => {
    expect(() =>
      defineHttpSteps("composite", {
        responses: { r: "R" },
        actions: {
          "I place and pay": { request: "POST /orders", storeAs: "r", steps: ["I pay"] } as never,
        },
      })
    ).toThrowError(refusal(`'I place and pay': unknown key "steps" in an action\\. An action takes:`));
  });

  it("refuses a request-only key beside call, since a call makes no request", () => {
    expect(() =>
      defineHttpSteps("call-with-path", {
        responses: { r: "R" },
        actions: {
          "I go": { call: () => undefined as never, path: { id: 1 }, storeAs: "r" } as never,
        },
      })
    ).toThrowError(
      refusal(
        `'I go': unknown key "path" in an action\\. "path" belongs to a request, not to a call\\. An action takes: args, keyword, call, table, succeeds, fails, mustSucceed and storeAs\\.$`
      )
    );
  });

  it("refuses an unknown key in a check, a table, and the declaration itself", () => {
    expect(() =>
      defineHttpSteps("typo-check", {
        responses: { r: "R" },
        actions: { "I go": { request: "GET /a", storeAs: "r" } },
        checks: { "it is fine": { response: "r", status: 200, contians: { ok: true } } as never },
      })
    ).toThrowError(
      refusal(
        `'it is fine': unknown key "contians" in a check\\. Did you mean "contains"\\? A check takes: args, response, status, message, matches, contains, header, table and check\\.$`
      )
    );

    expect(() =>
      defineHttpSteps("typo-table", {
        responses: { r: "R" },
        actions: {
          "I go": { request: "POST /a", storeAs: "r", table: { fills: "body", type: {} } as never },
        },
      })
    ).toThrowError(
      refusal(`'I go': unknown key "type" in a table\\. Did you mean "types"\\? A table takes: fills, shape and types\\.$`)
    );

    expect(() =>
      defineHttpSteps("typo-config", {
        respones: { r: "R" },
        actions: {},
      } as never)
    ).toThrowError(
      refusal(
        `defineHttpSteps\\("typo-config"\\): unknown key "respones" in the config\\. Did you mean "responses"\\? The config takes: responses, fields, schemas, spec, specs, clients, parameterTypes, actions, checks, functions and envelope\\.$`
      )
    );
  });

  it("refuses an unknown key in pack.with(...) before the pack is re-targeted", () => {
    const pack = defineHttpSteps("typo-with", {
      responses: { r: "R" },
      actions: { "I go": { request: "GET /a", storeAs: "r" } },
    });
    expect(() => pack.with({ htpp: "orders" } as never)).toThrowError(
      refusal(
        `typo-with\\.with\\(\\.\\.\\.\\): unknown key "htpp" in the options\\. Did you mean "http"\\? The options take: http, space, clients, specs and name\\.$`
      )
    );
  });
});
