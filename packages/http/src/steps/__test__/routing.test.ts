import { defineSuite } from "@autometa/suite-tree";
import { describe, expect, it } from "vitest";
import { HTTP } from "../../http";
import type { HttpSpec } from "../../spec";
import type { HTTPTransport } from "../../transport";
import {
  defaultSucceedsFromOperation,
  discoverCandidateClients,
  extractRouteVars,
  parseRequestTarget,
  resolveOperationRoute,
  substituteRouteVars,
  validateStaticOperation,
  type StepContextLike,
} from "../routing";

const dummyTransport: HTTPTransport = {
  async send() {
    return { status: 200, statusText: "OK", headers: {}, data: {} };
  },
};

const cafeSpec: HttpSpec = {
  name: "cafe-api",
  hash: "sha256:cafe",
  match: () => undefined,
  operations: [
    { id: "createOrder", method: "post", path: "/orders/{orderId}", responses: [{ status: "201" }, { status: "409" }] },
    { id: "sharedOp", method: "get", path: "/health", responses: [{ status: "200" }] },
  ],
};

const loyaltySpec: HttpSpec = {
  name: "loyalty-api",
  hash: "sha256:loyalty",
  match: () => undefined,
  operations: [
    { id: "getCard", method: "get", path: "/cards/{holder}", responses: [{ status: "200" }] },
    { id: "sharedOp", method: "get", path: "/health", responses: [{ status: "200" }] },
  ],
};

describe("steps routing and OpenAPI spec routing (D-92)", () => {
  it("parses request targets, extracts route variables, and encodes path segments", () => {
    expect(parseRequestTarget("post /orders/{id}/items/{itemId}", "step")).toEqual({
      method: "POST",
      routeTemplate: "/orders/{id}/items/{itemId}",
    });
    expect(extractRouteVars("/orders/{id}/items/{itemId}")).toEqual(["id", "itemId"]);
    expect(substituteRouteVars("/orders/{id}/items/{itemId}", { id: "a/b", itemId: 42 }, "step")).toEqual([
      "orders",
      "a%2Fb",
      "items",
      "42",
    ]);

    expect(() => parseRequestTarget("/orders", "step")).toThrowError(/AM4501/);
    expect(() => parseRequestTarget("BREW /coffee", "step")).toThrowError(/AM4501/);
  });

  it("validates static operations and resolves candidate clients lazily without touching unrelated fixtures", async () => {
    expect(validateStaticOperation("createOrder", [cafeSpec, loyaltySpec], "step").id).toBe("createOrder");
    expect(() => validateStaticOperation("creatOrder", [cafeSpec], "step")).toThrowError(/AM4320.*createOrder/);
    expect(() => validateStaticOperation("sharedOp", [cafeSpec, loyaltySpec], "step")).toThrowError(/AM4321/);

    let dbBuilt = false;
    const node = defineSuite({
      fixtures({ fixture }) {
        return {
          db: fixture(() => {
            dbBuilt = true;
            return { ok: true };
          }),
          http: fixture(() => HTTP.create({ transport: dummyTransport, spec: cafeSpec })),
          loyaltyApi: ({ app }: Record<string, unknown>) => {
            void app;
            return HTTP.create({ transport: dummyTransport, spec: loyaltySpec }).withSpec(loyaltySpec);
          },
        };
      },
    });
    const meta = (node as Record<symbol, unknown>)[Symbol.for("@autometa/suite-tree/node")] as StepContextLike["chain"][number];
    const cafeClient = HTTP.create({ transport: dummyTransport, spec: cafeSpec });
    const loyaltyClient = HTTP.create({ transport: dummyTransport, spec: loyaltySpec });

    const ctx: StepContextLike = {
      node: "root",
      chain: [meta],
      raw: {},
      resolveFixture: async (name) => {
        if (name === "http") return cafeClient;
        if (name === "loyaltyApi") return loyaltyClient;
        if (name === "db") {
          dbBuilt = true;
          return {};
        }
        return undefined;
      },
      docStringInfo: () => undefined,
      readResponseByPhrase: () => undefined,
      listResponsePhrases: () => [],
    };

    const candidates = await discoverCandidateClients({ http: cafeClient }, ctx, { stepLabel: "op step" });
    expect(candidates.map((c) => c.name)).toEqual(["http", "loyaltyApi"]);
    expect(dbBuilt).toBe(false);

    const routed = resolveOperationRoute(
      "createOrder",
      [
        { name: "http", client: cafeClient },
        { name: "loyaltyApi", client: loyaltyClient },
      ],
      "I place an order"
    );
    expect(routed.clientName).toBe("http");
    expect(routed.operation.method).toBe("post");

    expect(() =>
      resolveOperationRoute(
        "sharedOp",
        [
          { name: "http", client: cafeClient },
          { name: "loyaltyApi", client: loyaltyClient },
        ],
        "ambiguous"
      )
    ).toThrowError(/AM4321/);
  });

  it("derives default succeeds status from documented 2xx operation responses", () => {
    const status = defaultSucceedsFromOperation(cafeSpec.operations?.[0]);
    expect(status.kind).toBe("exact");
    if (status.kind === "exact") {
      expect(status.code).toBe(201);
    }
  });
});
