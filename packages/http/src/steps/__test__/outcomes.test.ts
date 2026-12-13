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

describe("the verb in a status step (D-122)", () => {
  /** A suite whose one response is stored as "Place Order" and answered with `status`. */
  async function respondWith(status: number) {
    resetRegistry();
    const orderSteps = defineHttpSteps("orders", {
      responses: { order: "Place Order" },
      actions: { "I place an order": { request: "POST /orders", storeAs: "order" } },
    });
    const root = defineSuite({
      fixtures() {
        return { http: httpClient({ transport: stubTransport(status, {}), baseUrl: "https://cafe.test" }) };
      },
      use: [orderSteps, httpOutcomeSteps],
    });
    const { steps } = buildSteps(root);
    const byExpr = (expr: string) => {
      const found = steps.find((s) => s.expression === expr);
      if (!found) throw new Error(`Missing step ${expr}`);
      return found;
    };
    const raw = {};
    await byExpr("I place an order").handler(raw);
    return { raw, byExpr };
  }

  it("refuses succeeded with a status of 400 or above, whatever the service answered (AM4506)", async () => {
    const { raw, byExpr } = await respondWith(400);
    await expect(
      byExpr("my {string} request succeeded with {string}").handler(raw, "Place Order", "Bad Request")
    ).rejects.toThrowError(
      'AM4506: my "Place Order" request succeeded with "Bad Request": 400 (Bad Request) is not a success status. Write: my "Place Order" request failed with "Bad Request"'
    );
  });

  it("refuses the same contradiction when the status is an integer, and when it is a status class", async () => {
    const { raw, byExpr } = await respondWith(409);
    await expect(byExpr("my {string} request succeeded with {int}").handler(raw, "Place Order", 409)).rejects.toThrowError(
      'AM4506: my "Place Order" request succeeded with 409: 409 (Conflict) is not a success status. Write: my "Place Order" request failed with 409'
    );
    await expect(byExpr("my {string} request succeeded with {string}").handler(raw, "Place Order", "4xx")).rejects.toThrowError(
      'AM4506: my "Place Order" request succeeded with "4xx": the 4xx class is not a success status. Write: my "Place Order" request failed with "4xx"'
    );
  });

  it("refuses failed with a status below 400, and says which verb fits (AM4506)", async () => {
    const { raw, byExpr } = await respondWith(201);
    await expect(
      byExpr("my {string} request failed with {string}").handler(raw, "Place Order", "Created")
    ).rejects.toThrowError(
      'AM4506: my "Place Order" request failed with "Created": 201 (Created) is not a failure status. Write: my "Place Order" request succeeded with "Created"'
    );
  });

  it("accepts a success verb below 400 (redirects included) and a failure verb at 400 or above, by status or class", async () => {
    const created = await respondWith(201);
    await expect(created.byExpr("my {string} request succeeded with {string}").handler(created.raw, "Place Order", "2xx")).resolves.toBeUndefined();
    await expect(created.byExpr("my {string} request succeeded with {string}").handler(created.raw, "Place Order", "Created")).resolves.toBeUndefined();

    const redirect = await respondWith(302);
    await expect(redirect.byExpr("my {string} request succeeded with {string}").handler(redirect.raw, "Place Order", "Found")).resolves.toBeUndefined();

    const conflict = await respondWith(409);
    await expect(conflict.byExpr("my {string} request failed with {string}").handler(conflict.raw, "Place Order", "4xx")).resolves.toBeUndefined();
    await expect(conflict.byExpr("my {string} request failed with {int}").handler(conflict.raw, "Place Order", 409)).resolves.toBeUndefined();
  });
});
