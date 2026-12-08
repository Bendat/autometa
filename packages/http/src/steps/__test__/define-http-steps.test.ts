import type { StandardSchemaLike } from "@autometa/assertions";
import { setStepDocstringInfo, setStepTable } from "@autometa/executor";
import { defineEnv, e } from "@autometa/env";
import { createTreeEnvironment, defineMatcher, defineParameterType, defineSuite, getRegistry, readNode, resetRegistry, response, type HookRegistration, type NodeMeta, type StepRegistration } from "@autometa/suite-tree";
import { beforeEach, describe, expect, it } from "vitest";
import { httpClient } from "../../runner";
import type { HttpSpec } from "../../spec";
import type { HTTPRequest } from "../../http-request";
import type { HTTPTransport, HTTPTransportResponse } from "../../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../../types";
import { defineHttpSteps } from "../define-http-steps";

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);
const metaOf = (node: unknown): NodeMeta => readNode(node) as NodeMeta;

function buildEnv(node: unknown) {
  const meta = metaOf(node);
  const chain = chainOf(meta);
  const chainPaths = new Set(chain.map((m) => m.path));
  const registrations = getRegistry().registrations.filter((entry) => chainPaths.has(entry.node));
  return createTreeEnvironment({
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
});
