import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { sharedState } from "@autometa/errors";
import { createSpec } from "@autometa/openapi";
import { createTreeEnvironment, defineSuite, getRegistry, readNode, resetRegistry, type HookRegistration, type NodeMeta, type StepRegistration } from "@autometa/suite-tree";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { forgetNamedSpecs } from "../../named-spec";
import { httpClient } from "../../runner";
import type { HTTPRequest } from "../../http-request";
import type { HTTPTransport, HTTPTransportResponse } from "../../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../../types";
import { defineHttpSteps } from "../index";

/**
 * Packs and clients given an OpenAPI spec by the name the config gives it (D-175). The spec is a file, loaded when a step first
 * needs it, so what a spec object gets while the file loads (its operations checked) a name gets when the step first runs.
 */

const CAFE = `openapi: 3.0.3
info: { title: Cafe, version: 1.0.0 }
paths:
  /orders:
    post:
      operationId: createOrder
      responses: { "201": { description: Placed }, "409": { description: Refused } }
  /orders/{id}:
    get:
      operationId: getOrder
      parameters: [{ name: id, in: path, required: true, schema: { type: string } }]
      responses: { "200": { description: The order } }
`;

const projectState = sharedState<{ root: string; openapiSpecs?: Record<string, { source: string }> }>("@autometa/project/root", 2, "@autometa/http");

const folders: string[] = [];
const projectWithCafe = (): string => {
  const root = mkdtempSync(join(tmpdir(), "http-steps-spec-name-"));
  folders.push(root);
  mkdirSync(dirname(join(root, "specs", "cafe.yaml")), { recursive: true });
  writeFileSync(join(root, "specs", "cafe.yaml"), CAFE);
  projectState.set({ root, openapiSpecs: { cafe: { source: "specs/cafe.yaml" } } });
  return root;
};

const loyaltySpec = createSpec({
  name: "loyalty",
  source: "loyalty.yaml",
  hash: "sha256:loyalty-stub",
  declaredVersion: "3.0.3",
  document: {
    openapi: "3.0.3",
    info: { title: "Loyalty", version: "1.0.0" },
    paths: { "/cards/{holder}": { get: { operationId: "getCard", responses: { "200": { description: "The card" } } } } },
  },
  ids: { getCard: "getCard" },
});

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

function buildEnv(node: unknown) {
  const meta = readNode(node) as NodeMeta;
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
    steps: readonly { expression: string; handler: (world: unknown, ...args: unknown[]) => Promise<void> }[];
  };
}

function recordingTransport(status = 201) {
  const requests: HTTPRequest<unknown>[] = [];
  const transport: HTTPTransport = {
    async send<TRequest, TResponse>(
      request: HTTPRequest<TRequest>,
      _options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      requests.push(request as HTTPRequest<unknown>);
      return { status: status as StatusCode, statusText: "", headers: {}, data: { id: "ord_1" } as unknown as TResponse };
    },
  };
  return { transport, requests };
}

beforeEach(() => {
  resetRegistry();
  forgetNamedSpecs();
});

afterEach(() => {
  projectState.clear();
  forgetNamedSpecs();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("a client given its spec by name, in a mapped step", () => {
  it("routes an operation through the spec the client's name resolves to", async () => {
    projectWithCafe();
    const { transport, requests } = recordingTransport();
    const steps = defineHttpSteps("cafe-by-client-name", {
      responses: { order: "Order" },
      actions: { "I place an order": { operation: "createOrder", body: { item: "latte" }, storeAs: "order" } },
    });
    const root = defineSuite({
      fixtures() {
        return { http: httpClient({ transport, baseUrl: "https://cafe.test", spec: "cafe" }) };
      },
      use: [steps.with({ http: "http" })],
    });

    await buildEnv(root).steps[0]?.handler({});

    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe("POST");
    expect(requests[0]?.fullUrl).toBe("https://cafe.test/orders");
  });

  it("refuses an operation the named spec does not have, as it does for a spec object (AM4320)", async () => {
    projectWithCafe();
    const { transport } = recordingTransport();
    const steps = defineHttpSteps("cafe-unknown-operation", {
      responses: { order: "Order" },
      actions: { "I place an order": { operation: "createOrdr", storeAs: "order" } },
    });
    const root = defineSuite({
      fixtures() {
        return { http: httpClient({ transport, baseUrl: "https://cafe.test", spec: "cafe" }) };
      },
      use: [steps.with({ http: "http" })],
    });

    await expect(buildEnv(root).steps[0]?.handler({})).rejects.toThrow(/AM4320.*createOrdr.*Did you mean "createOrder"/su);
  });
});

describe("a pack given its spec by name", () => {
  it("routes an operation for a client that has no spec of its own, from the spec the name resolves to", async () => {
    projectWithCafe();
    const { transport, requests } = recordingTransport();
    const steps = defineHttpSteps("cafe-pack-name", {
      spec: "cafe",
      responses: { order: "Order" },
      actions: { "I read an order": { operation: "getOrder", path: { id: "ord_1" }, storeAs: "order" } },
    });
    const root = defineSuite({
      fixtures() {
        return { http: httpClient({ transport, baseUrl: "https://cafe.test" }) };
      },
      use: [steps.with({ http: "http" })],
    });

    await buildEnv(root).steps[0]?.handler({});

    expect(requests[0]?.method).toBe("GET");
    expect(requests[0]?.fullUrl).toBe("https://cafe.test/orders/ord_1");
  });

  it("takes names in `specs` and in `.with({ specs })` too", async () => {
    projectWithCafe();
    const { transport, requests } = recordingTransport();
    const listed = defineHttpSteps("cafe-pack-list", {
      specs: ["cafe"],
      responses: { order: "Order" },
      actions: { "I place an order": { operation: "createOrder", body: {}, storeAs: "order" } },
    });
    const bare = defineHttpSteps("cafe-pack-with", {
      responses: { order: "Second Order" },
      actions: { "I place another order": { operation: "createOrder", body: {}, storeAs: "order" } },
    });
    const root = defineSuite({
      fixtures() {
        return { http: httpClient({ transport, baseUrl: "https://cafe.test" }) };
      },
      use: [listed.with({ http: "http" }), bare.with({ clients: ["http"], specs: ["cafe"] })],
    });
    const env = buildEnv(root);
    await env.steps[0]?.handler({});
    await env.steps[1]?.handler({});

    expect(requests.map((request) => request.fullUrl)).toEqual(["https://cafe.test/orders", "https://cafe.test/orders"]);
  });

  it("refuses an operation the named spec does not have when the step runs (AM4320)", async () => {
    projectWithCafe();
    const { transport } = recordingTransport();
    const steps = defineHttpSteps("cafe-pack-typo", {
      spec: "cafe",
      responses: { order: "Order" },
      actions: { "I place an order": { operation: "createOrdr", body: {}, storeAs: "order" } },
    });
    const root = defineSuite({
      fixtures() {
        return { http: httpClient({ transport, baseUrl: "https://cafe.test" }) };
      },
      use: [steps.with({ http: "http" })],
    });

    await expect(buildEnv(root).steps[0]?.handler({})).rejects.toThrow(/AM4320.*createOrdr.*Did you mean "createOrder"/su);
  });

  it("refuses a name the config does not have when the pack is defined, not when a step first runs (AM4112)", () => {
    projectWithCafe();
    expect(() =>
      defineHttpSteps("cafe-pack-bad-name", {
        spec: "cafee",
        responses: { order: "Order" },
        actions: { "I place an order": { operation: "createOrder", storeAs: "order" } },
      })
    ).toThrow(/^AM4112: .*"cafee".*Known: cafe\. Did you mean "cafe"\?/su);
  });
  describe("a list that mixes names and spec objects", () => {
    const run = async (operation: string, specs: readonly (string | typeof loyaltySpec)[]) => {
      projectWithCafe();
      const { transport, requests } = recordingTransport();
      const steps = defineHttpSteps("cafe-pack-mixed", {
        specs,
        responses: { order: "Order" },
        actions: { "I use the operation": { operation, args: ["holder"], body: {}, storeAs: "order" } },
      });
      const root = defineSuite({
        fixtures() {
          return { http: httpClient({ transport, baseUrl: "https://cafe.test" }) };
        },
        use: [steps.with({ http: "http" })],
      });
      await buildEnv(root).steps[0]?.handler({}, "ana");
      return requests;
    };

    it("finds an operation that only the named spec has, though the objects are all there is at definition", async () => {
      const requests = await run("createOrder", [loyaltySpec, "cafe"]);
      expect(requests.map((request) => `${request.method} ${request.fullUrl}`)).toEqual(["POST https://cafe.test/orders"]);
    });

    it("finds an operation that only the object has, in either order", async () => {
      for (const specs of [[loyaltySpec, "cafe"], ["cafe", loyaltySpec]] as const) {
        const requests = await run("getCard", specs);
        expect(requests.map((request) => `${request.method} ${request.fullUrl}`)).toEqual(["GET https://cafe.test/cards/ana"]);
        resetRegistry();
      }
    });

    it("refuses an operation neither has when the step runs, naming what both have (AM4320)", async () => {
      await expect(run("nothingLikeIt", [loyaltySpec, "cafe"])).rejects.toThrow(/AM4320.*nothingLikeIt/su);
    });
  });
});
