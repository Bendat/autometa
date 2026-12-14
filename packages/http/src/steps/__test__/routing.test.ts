import { defineSuite } from "@autometa/suite-tree";
import type { InternalStepContext } from "@autometa/suite-tree/internal";
import { describe, expect, it } from "vitest";
import { HTTP } from "../../http";
import { httpClient } from "../../runner";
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
    expect(parseRequestTarget("query /orders/search", "step")).toEqual({
      method: "QUERY",
      routeTemplate: "/orders/search",
    });
    expect(() => parseRequestTarget("BREW /coffee", "step")).toThrowError(/AM4501/);
  });

  it("validates static operations and resolves only marked httpClient/override fixtures automatically", async () => {
    expect(validateStaticOperation("createOrder", [cafeSpec, loyaltySpec], "step").id).toBe("createOrder");
    expect(() => validateStaticOperation("creatOrder", [cafeSpec], "step")).toThrowError(/AM4320.*createOrder/);
    expect(() => validateStaticOperation("sharedOp", [cafeSpec, loyaltySpec], "step")).toThrowError(/AM4321/);

    let unmarkedWithHttpInSourceBuilt = false;
    const root = defineSuite({
      fixtures({ fixture }) {
        return {
          http: httpClient({ transport: dummyTransport, spec: cafeSpec }),
          loyaltyApi: ({ http }: { http: HTTP }) => {
            unmarkedWithHttpInSourceBuilt = true;
            return { wrapped: http.with({ spec: loyaltySpec }) };
          },
          ordersFacade: fixture(({ http }) => {
            unmarkedWithHttpInSourceBuilt = true;
            return { client: http.with({ baseUrl: "https://ignored.test" }) };
          }),
        };
      },
    });
    const child = root.group("child", {
      fixtures({ override }) {
        return {
          http: override(({ http }) => http.with({ spec: cafeSpec })),
        };
      },
    });
    const meta = (child as Record<symbol, unknown>)[Symbol.for("@autometa/suite-tree/node")] as InternalStepContext["chain"][number];
    const cafeClient = HTTP.create({ transport: dummyTransport, spec: cafeSpec });
    const loyaltyClient = HTTP.create({ transport: dummyTransport, spec: loyaltySpec });

    const ctx: InternalStepContext = {
      node: "child",
      chain: [meta],
      featureChain: [meta],
      raw: {},
      assertionMode: "hard",
      fail: (msg) => {
        throw new Error(msg);
      },
      resolveFixture: async (name) => {
        if (name === "http") return cafeClient;
        if (name === "loyaltyApi" || name === "ordersFacade") {
          unmarkedWithHttpInSourceBuilt = true;
          return { wrapped: loyaltyClient };
        }
        return undefined;
      },
      docStringInfo: () => undefined,
      readResponseByPhrase: () => undefined,
      listResponsePhrases: () => [],
    };

    const candidates = await discoverCandidateClients({ http: cafeClient }, ctx, { stepLabel: "op step" });
    expect(candidates.map((c) => c.name)).toEqual(["http"]);
    expect(unmarkedWithHttpInSourceBuilt).toBe(false);

    const explicitCandidates = await discoverCandidateClients(
      { http: cafeClient, app: { directClient: loyaltyClient } },
      { ...ctx, resolveFixture: async (name) => (name === "http" ? cafeClient : loyaltyClient) },
      { explicitClients: ["http", "directClient"], stepLabel: "op step" }
    );
    expect(explicitCandidates.map((c) => c.name)).toEqual(["http", "directClient"]);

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
        "missingOp",
        [{ name: "http", client: HTTP.create({ transport: dummyTransport }) }],
        "missing"
      )
    ).toThrowError(/AM4320.*no HTTP client fixture/);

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

    const multi = defaultSucceedsFromOperation({
      id: "multi",
      method: "post",
      path: "/m",
      responses: [{ status: "200" }, { status: "202" }, { status: "400" }],
    });
    expect(multi.kind).toBe("anyOf");

    const fallback = defaultSucceedsFromOperation(undefined);
    expect(fallback.kind).toBe("class");

    expect(() => substituteRouteVars("/orders/{id}", {}, "step")).toThrowError(/AM4503/);
  });
});
