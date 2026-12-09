import { createTreeEnvironment, defineSuite, getRegistry, readNode, resetRegistry, response, type HookRegistration, type NodeMeta, type StepRegistration } from "@autometa/suite-tree";
import { beforeEach, describe, expect, it } from "vitest";
import { httpClient } from "../../runner";
import type { HTTPResponse } from "../../http-response";
import type { HTTPTransport, HTTPTransportResponse } from "../../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../../types";
import { defineHttpSteps, httpOutcomeSteps } from "../define-http-steps";

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);
const metaOf = (node: unknown): NodeMeta => readNode(node) as NodeMeta;

function buildSteps(node: unknown) {
  const meta = metaOf(node);
  const registrations = getRegistry().registrations;
  return createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain: chainOf(meta),
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as {
    steps: readonly { expression: string; handler: (world: unknown, ...args: unknown[]) => Promise<void> }[];
  };
}

function stubTransport(status: number, body: unknown): HTTPTransport {
  return {
    async send<_TRequest, TResponse>(
      _req: unknown,
      _opts: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      return {
        status: status as StatusCode,
        statusText: "",
        headers: {},
        data: body as TResponse,
      };
    },
  };
}

beforeEach(() => {
  resetRegistry();
});

describe("httpOutcomeSteps", () => {
  it("evaluates succeeded/failed and with-status steps for mapped packs and hand-written node response slots", async () => {
    let nextStatus = 202;
    const transport: HTTPTransport = {
      async send<_TRequest, TResponse>() {
        return {
          status: nextStatus as StatusCode,
          statusText: "",
          headers: {},
          data: { status: nextStatus },
        } as HTTPTransportResponse<TResponse>;
      },
    };

    const orderSteps = defineHttpSteps("orders", {
      responses: { order: "Place Cafe Order" },
      actions: {
        "I submit an order": {
          request: "POST /orders",
          succeeds: [201, 202],
          fails: [400, 409],
          storeAs: "order",
        },
      },
    });

    const root = defineSuite({
      state: { health: response<HTTPResponse<unknown>>("Health Check") },
      fixtures() {
        return { http: httpClient({ transport, baseUrl: "https://cafe.test" }) };
      },
      use: [orderSteps, httpOutcomeSteps],
    });

    root.When("I check health manually", async ({ http, state }) => {
      state.health = await http.route("health").get();
    });

    const { steps } = buildSteps(root);
    const byExpr = (expr: string) => {
      const found = steps.find((s) => s.expression === expr);
      if (!found) throw new Error(`Missing step ${expr}`);
      return found;
    };

    const raw = {};
    nextStatus = 202;
    await byExpr("I submit an order").handler(raw);
    await byExpr("my {string} request succeeded").handler(raw, "Place Cafe Order");
    await byExpr("my {string} request succeeded with {string}").handler(raw, "Place Cafe Order", "Accepted");
    await byExpr("my {string} request succeeded with {int}").handler(raw, "Place Cafe Order", 202);

    nextStatus = 409;
    await byExpr("I submit an order").handler(raw);
    await byExpr("my {string} request failed").handler(raw, "Place Cafe Order");
    await byExpr("my {string} request failed with {string}").handler(raw, "Place Cafe Order", "Conflict");
    await byExpr("my {string} request failed with {int}").handler(raw, "Place Cafe Order", 409);

    nextStatus = 200;
    await byExpr("I check health manually").handler(raw);
    await byExpr("my {string} request succeeded").handler(raw, "Health Check");
  });

  it("throws AM4507 for unknown phrases, AM4506 for bad status names, and AM2507 for unset response slots", async () => {
    const orderSteps = defineHttpSteps("orders", {
      responses: { order: "Place Cafe Order" },
      actions: { "I act": { request: "GET /orders", storeAs: "order" } },
    });

    const root = defineSuite({
      fixtures() {
        return { http: httpClient({ transport: stubTransport(200, {}), baseUrl: "https://cafe.test" }) };
      },
      use: [orderSteps, httpOutcomeSteps],
    });

    const { steps } = buildSteps(root);
    const byExpr = (expr: string) => {
      const found = steps.find((s) => s.expression === expr);
      if (!found) throw new Error(`Missing step ${expr}`);
      return found;
    };

    await expect(byExpr("my {string} request succeeded").handler({}, "Place Cafe Ordr")).rejects.toThrowError(
      /AM4507.*Place Cafe Order/
    );
    await expect(byExpr("my {string} request succeeded").handler({}, "Place Cafe Order")).rejects.toThrowError(/AM2507/);

    const raw = {};
    await byExpr("I act").handler(raw);
    await expect(
      byExpr("my {string} request succeeded with {string}").handler(raw, "Place Cafe Order", "Acceptd")
    ).rejects.toThrowError(/AM4506.*Accepted/);
  });
});
