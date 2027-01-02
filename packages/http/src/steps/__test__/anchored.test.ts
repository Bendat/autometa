import { defineSuite, resetRegistry, type AnyNode } from "@autometa/suite-tree";
import { beforeEach, describe, expect, it } from "vitest";

import { HTTP } from "../../http";
import type { HTTPRequest } from "../../http-request";
import { httpClient } from "../../runner";
import type { HTTPTransport, HTTPTransportResponse } from "../../transport";
import type { StatusCode } from "../../types";
import { defineHttpSteps, httpOutcomeSteps } from "../index";
import { runFeature } from "./run-feature";

/*
 * Anchored packs: `clients`, `http` as a client or a selector of the world, and actions that store nothing.
 */

let status = 201;
let sent: string[] = [];

const transport: HTTPTransport = {
  async send<TRequest, TResponse>(request: HTTPRequest<TRequest>): Promise<HTTPTransportResponse<TResponse>> {
    sent.push(request.fullUrl);
    return { status: status as StatusCode, statusText: "OK", headers: {}, data: {} as TResponse };
  },
};

const client = (baseUrl: string): HTTP => HTTP.create({ transport, baseUrl });

class AdminApi {
  readonly client = client("https://admin.cafe.test");
}

const base = () =>
  defineSuite({
    fixtures: () => ({
      http: httpClient({ transport, baseUrl: "https://shop.cafe.test" }),
      backOffice: httpClient({ transport, baseUrl: "https://office.cafe.test" }),
      adminApi: () => new AdminApi(),
    }),
  });

const run = (pack: unknown, ...steps: string[]): Promise<string[]> => {
  const root = (base() as unknown as { group(name: string, spec: object): AnyNode }).group("orders", { use: [pack] });
  const text = `Feature: F\n  Scenario: s\n${steps.map((step) => `    ${step}\n`).join("")}`;
  return runFeature(root, text);
};

const ACTIONS = { "I order": { request: "POST /orders", storeAs: "order" } } as const;
const CHECKS = { "it is accepted": { response: "order", status: 201 } } as const;

beforeEach(() => {
  resetRegistry();
  status = 201;
  sent = [];
});

describe("an anchored pack", () => {
  it("sends through the first of its `clients`", async () => {
    const pack = defineHttpSteps(base(), "orders", {
      clients: ["backOffice"],
      responses: { order: "Order" },
      actions: ACTIONS,
      checks: CHECKS,
    });
    expect(await run(pack, "When I order", "Then it is accepted")).toEqual([]);
    expect(sent).toEqual(["https://office.cafe.test/orders"]);
  });

  it("sends through the client its `http` selector reads from the world", async () => {
    const pack = defineHttpSteps(base(), "orders", {
      http: (world) => world.app.adminApi.client,
      responses: { order: "Order" },
      actions: ACTIONS,
      checks: CHECKS,
    });
    expect(await run(pack, "When I order", "Then it is accepted")).toEqual([]);
    expect(sent).toEqual(["https://admin.cafe.test/orders"]);
  });

  it("sends through a client given as `http`", async () => {
    const pack = defineHttpSteps(base(), "orders", {
      http: client("https://till.cafe.test"),
      responses: { order: "Order" },
      actions: ACTIONS,
    });
    expect(await run(pack, "When I order")).toEqual([]);
    expect(sent).toEqual(["https://till.cafe.test/orders"]);
  });

  it("is retargeted by `with`, whose choice wins over the config's `http`", async () => {
    const pack = defineHttpSteps(base(), "orders", {
      http: client("https://till.cafe.test"),
      responses: { order: "Order" },
      actions: ACTIONS,
    });
    expect(await run(pack.with({ http: (world) => world.app.adminApi.client }), "When I order")).toEqual([]);
    resetRegistry();
    expect(await run(pack.with({ http: "backOffice" }), "When I order")).toEqual([]);
    resetRegistry();
    expect(await run(pack.with({ clients: ["backOffice"] }), "When I order")).toEqual([]);
    expect(sent).toEqual([
      "https://admin.cafe.test/orders",
      "https://office.cafe.test/orders",
      "https://office.cafe.test/orders",
    ]);
  });

  it("says so when the selector does not give a client", async () => {
    const pack = defineHttpSteps(base(), "orders", {
      http: (() => undefined) as never,
      responses: { order: "Order" },
      actions: ACTIONS,
    });
    const [failure] = await run(pack, "When I order");
    expect(failure).toContain("AM4501");
    expect(failure).toContain('"http" selector');
  });

  it("refuses `http` beside `clients`", () => {
    expect(() =>
      defineHttpSteps(base(), "orders", {
        http: "backOffice",
        clients: ["backOffice"],
        responses: { order: "Order" },
      })
    ).toThrow(/"http" or "clients", not both/);
  });

  it("refuses `http` in a pack that has no anchor", () => {
    expect(() => defineHttpSteps("orders", { http: "backOffice", responses: { order: "Order" } } as never)).toThrow(/anchored/);
  });
});

describe("an action without `storeAs`", () => {
  const pack = () =>
    defineHttpSteps("orders", {
      responses: { order: "Order" },
      actions: { "I ping": { request: "POST /ping" }, "the till is open": { keyword: "Given", request: "PUT /till" } },
    });

  it("makes its request and stores nothing", async () => {
    const failures = await run(pack(), "When I ping");
    expect(failures).toEqual([]);
    expect(sent).toEqual(["https://shop.cafe.test/ping"]);
    resetRegistry();
    const both = defineSuite({
      fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://shop.cafe.test" }) }),
      use: [pack(), httpOutcomeSteps],
    } as never);
    const [unstored] = await runFeature(both, 'Feature: F\n  Scenario: s\n    When I ping\n    Then my "Order" request succeeded\n');
    expect(unstored).toMatch(/Order/);
  });

  it("still fails as a Given whose request is refused, showing the exchange", async () => {
    status = 500;
    const [failure] = await run(pack(), "Given the till is open");
    expect(failure).toContain("response 'the till is open' must have status");
    expect(failure).toContain("PUT https://shop.cafe.test/till");
  });
});
