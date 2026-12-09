import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { StandardSchemaLike } from "@autometa/assertions";
import { defineEnv, e } from "@autometa/env";
import { clearStepDocstring, clearStepTable, setStepDocstringInfo, setStepTable } from "@autometa/executor";
import { createTreeEnvironment, defineSuite, getRegistry, readNode, resetRegistry, type HookRegistration, type NodeMeta, type StepRegistration } from "@autometa/suite-tree";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { HttpSpec } from "../src/spec";
import { httpClient } from "../src/runner";
import { defineHttpSteps, httpOutcomeSteps, httpSteps } from "../src/steps";

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);
const metaOf = (node: unknown): NodeMeta => readNode(node) as NodeMeta;

function buildSteps(node: unknown) {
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
    steps: readonly { expression: string; handler: (world: unknown, ...args: unknown[]) => Promise<void> }[];
  };
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { "content-type": "application/json", ...headers }).end(body === "" ? "" : JSON.stringify(body));
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("error", reject);
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      resolve(text === "" ? undefined : JSON.parse(text));
    });
  });
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const OrderResponseSchema: StandardSchemaLike<{ readonly id: string; readonly drink: string; readonly status: string }> = {
  "~standard": {
    version: 1,
    vendor: "integration-test",
    validate(value: unknown) {
      if (
        typeof value === "object" &&
        value !== null &&
        typeof (value as { id?: unknown }).id === "string" &&
        typeof (value as { drink?: unknown }).drink === "string"
      ) {
        return { value: value as { readonly id: string; readonly drink: string; readonly status: string } };
      }
      return { issues: [{ message: "invalid Order payload" }] };
    },
  },
};

const ErrorResponseSchema: StandardSchemaLike<{ readonly error: string }> = {
  "~standard": {
    version: 1,
    vendor: "integration-test",
    validate(value: unknown) {
      if (typeof value === "object" && value !== null && typeof (value as { error?: unknown }).error === "string") {
        return { value: value as { readonly error: string } };
      }
      return { issues: [{ message: "expected error field" }] };
    },
  },
};

const cafeSpec: HttpSpec = {
  name: "cafe-live-spec",
  hash: "sha256:cafe-live",
  match: () => undefined,
  operations: [
    { id: "createCafeOrder", method: "post", path: "/orders", responses: [{ status: "201" }, { status: "409" }] },
    { id: "getCafeOrder", method: "get", path: "/orders/{id}", responses: [{ status: "200" }, { status: "404" }] },
    { id: "duplicateOp", method: "get", path: "/ping", responses: [{ status: "200" }] },
  ],
};

const loyaltySpec: HttpSpec = {
  name: "loyalty-live-spec",
  hash: "sha256:loyalty-live",
  match: () => undefined,
  operations: [
    { id: "getLoyaltyBalance", method: "get", path: "/cards/{holder}", responses: [{ status: "200" }] },
    { id: "duplicateOp", method: "get", path: "/ping", responses: [{ status: "200" }] },
  ],
};

describe("@autometa/http/steps integration against real node:http servers", () => {
  let cafeServer: Server;
  let loyaltyServer: Server;
  let cafeUrl = "";
  let loyaltyUrl = "";
  const orders = new Map<string, { id: string; drink: string; shots: number; status: string }>();

  beforeAll(async () => {
    cafeServer = createServer((req, res) => {
      void (async () => {
        const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
        if (req.headers["x-cafe-secret"] !== "secret-cafe-token") {
          return sendJson(res, 401, { error: "UNAUTHORIZED", secretEcho: req.headers["x-cafe-secret"] ?? "" });
        }
        if (req.method === "POST" && pathname === "/orders") {
          const payload = (await readJson(req)) as { drink: string; shots?: number };
          if (payload.drink === "Decaf") {
            return sendJson(res, 409, {
              error: "OUT_OF_STOCK",
              reason: `No Decaf beans left (token=secret-cafe-token)`,
            });
          }
          if (payload.drink === "BadSchema") {
            return sendJson(res, 201, { wrongShape: true });
          }
          const id = randomUUID();
          const created = { id, drink: payload.drink, shots: payload.shots ?? 1, status: "queued" };
          orders.set(id, created);
          return sendJson(res, 201, created, { location: `/orders/${id}` });
        }
        if (req.method === "GET" && pathname.startsWith("/orders/")) {
          const id = decodeURIComponent(pathname.slice("/orders/".length));
          const found = orders.get(id);
          if (!found) {
            return res.writeHead(404).end();
          }
          return sendJson(res, 200, found);
        }
        return sendJson(res, 404, { error: "NOT_FOUND" });
      })();
    });

    loyaltyServer = createServer((req, res) => {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (req.headers["x-loyalty-key"] !== "secret-loyalty-key") {
        return sendJson(res, 401, { error: "UNAUTHORIZED" });
      }
      if (req.method === "GET" && pathname.startsWith("/cards/")) {
        const holder = decodeURIComponent(pathname.slice("/cards/".length));
        return sendJson(res, 200, { holder, points: 42 });
      }
      return sendJson(res, 404, { error: "NOT_FOUND" });
    });

    [cafeUrl, loyaltyUrl] = await Promise.all([listen(cafeServer), listen(loyaltyServer)]);
  });

  afterAll(async () => {
    for (const s of [cafeServer, loyaltyServer]) {
      s.closeAllConnections();
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  beforeEach(() => {
    resetRegistry();
    orders.clear();
  });

  it("executes end-to-end flows, validates Standard Schemas, routes multi-service OpenAPI ops, and redacts secrets in failures", async () => {
    const envSchema = defineEnv({
      CAFE_SECRET: e.string().secret().default("secret-cafe-token"),
      LOYALTY_SECRET: e.string().secret().default("secret-loyalty-key"),
    });

    const specSteps = defineHttpSteps("live-cafe-loyalty", {
      specs: [cafeSpec, loyaltySpec],
      responses: {
        order: "Create Live Order",
        lookup: "Lookup Live Order",
        card: "Check Live Loyalty Card",
      },
      actions: {
        "I create a live order for {string}": {
          args: ["drink"],
          operation: "createCafeOrder",
          body: { drink: "#(drink)" },
          table: { types: { shots: "int" } },
          returns: { 201: OrderResponseSchema, "4xx": ErrorResponseSchema },
          storeAs: "order",
        },
        "I look up order {string}": {
          args: ["id"],
          operation: "getCafeOrder",
          returns: { "4xx": ErrorResponseSchema },
          storeAs: "lookup",
        },
        "I look up the created live order": {
          operation: "getCafeOrder",
          path: { id: "#(order.data.id)" },
          storeAs: "lookup",
        },
        "I check loyalty points for {string}": {
          args: ["holder"],
          operation: "getLoyaltyBalance",
          storeAs: "card",
        },
      },
      checks: {
        "the live order was created": {
          response: "order",
          status: 201,
          matches: { id: "#uuid", drink: "#string", shots: "#number", status: "queued" },
        },
        "the live lookup succeeded": { response: "lookup", status: 200 },
        "the empty 404 lookup passed 4xx skip": { response: "lookup", status: 404 },
        "the loyalty balance is {int}": {
          args: ["points"],
          response: "card",
          status: 200,
          contains: { points: "#(points)" },
        },
      },
    });

    const cardRenamedSteps = defineHttpSteps("loyalty-renamed", {
      responses: { balance: "Renamed Loyalty Card" },
      actions: {
        "I fetch renamed loyalty for {string}": {
          args: ["holder"],
          request: "GET /cards/{holder}",
          storeAs: "balance",
        },
      },
      checks: {
        "the renamed balance is {int}": {
          args: ["points"],
          response: "balance",
          status: 200,
          contains: { points: "#(points)" },
        },
      },
    });

    const root = defineSuite({
      env: envSchema,
      fixtures({ layers }) {
        return layers(
          {
            http: httpClient(({ env }) => ({
              baseUrl: cafeUrl,
              headers: { "x-cafe-secret": env.CAFE_SECRET },
              spec: cafeSpec,
            })),
          },
          {
            loyaltyApi: ({ http, env }) =>
              http
                .with({ baseUrl: loyaltyUrl, headers: { "x-loyalty-key": env.LOYALTY_SECRET }, spec: loyaltySpec })
                .withoutHeader("x-cafe-secret"),
          }
        );
      },
      use: [specSteps.with({ clients: ["http", "loyaltyApi"] }), cardRenamedSteps.with({ http: "loyaltyApi" }), httpOutcomeSteps],
    });

    const built = buildSteps(root);
    const byExpr = (expr: string) => {
      const found = built.steps.find((s) => s.expression === expr);
      if (!found) throw new Error(`Missing step ${expr}`);
      return found;
    };

    const raw = {};
    setStepTable(raw, [["shots", "2"]]);
    await byExpr("I create a live order for {string}").handler(raw, "Latte");
    clearStepTable(raw);
    await byExpr("the live order was created").handler(raw);
    await byExpr("I look up the created live order").handler(raw);
    await byExpr("the live lookup succeeded").handler(raw);
    await byExpr("my {string} request succeeded with {int}").handler(raw, "Create Live Order", 201);

    // Multi-service loyalty client via OpenAPI spec routing + spec-less rename fallback
    await byExpr("I check loyalty points for {string}").handler(raw, "Maya Lin");
    await byExpr("the loyalty balance is {int}").handler(raw, 42);
    await byExpr("I fetch renamed loyalty for {string}").handler(raw, "Maya Lin");
    await byExpr("the renamed balance is {int}").handler(raw, 42);

    // Empty 404 body skips 4xx schema validation (D-29 item 2)
    await byExpr("I look up order {string}").handler(raw, "missing-id");
    await byExpr("the empty 404 lookup passed 4xx skip").handler(raw);

    // Failing check redacts secrets in both request headers AND response body
    const decafRaw = {};
    await byExpr("I create a live order for {string}").handler(decafRaw, "Decaf");
    const failureErr = await byExpr("the live order was created")
      .handler(decafRaw)
      .catch((e: unknown) => e as Error);
    expect(failureErr.message).not.toContain("secret-cafe-token");
    expect(failureErr.message).toContain("Create Live Order");
    expect(failureErr.message).toContain("409");

    // 201 schema mismatch throws HTTPSchemaValidationError wrapping the schema failure cause
    const schemaErr = await byExpr("I create a live order for {string}")
      .handler({}, "BadSchema")
      .catch((e: unknown) => e as { name: string; message: string; originalError?: Error });
    expect(schemaErr.name).toBe("HTTPSchemaValidationError");
    expect(schemaErr.message).toBe("Response schema validation failed");
    expect(schemaErr.originalError?.message).toContain("invalid Order payload");

    // AM4320 / AM4321 at runtime when specs weren't filtered statically (tested via fresh runtime pack)
    const runtimeSpecPack = defineHttpSteps("runtime-op", {
      responses: { r: "Runtime Op" },
      actions: {
        "unknown op": { operation: "missingOp", storeAs: "r" },
        "ambiguous op": { operation: "duplicateOp", storeAs: "r" },
      },
    });
    const rNode = root.group("runtime", { use: [runtimeSpecPack.with({ clients: ["http", "loyaltyApi"] })] });
    const rBuilt = buildSteps(rNode);
    const findRuntime = (expr: string) => {
      const found = [...rBuilt.steps].reverse().find((s) => s.expression === expr);
      if (!found) throw new Error(`Missing step ${expr}`);
      return found;
    };
    await expect(findRuntime("unknown op").handler({})).rejects.toThrowError(/AM4320/);
    await expect(findRuntime("ambiguous op").handler({})).rejects.toThrowError(/AM4321/);
  });

  it("collects all failing checks under soft assertion mode against live server", async () => {
    const softSteps = defineHttpSteps("live-soft", {
      responses: { card: "Live Soft Card" },
      actions: { "I fetch card": { request: "GET /cards/Sam", storeAs: "card" } },
      checks: {
        "the card fails both status and body": {
          response: "card",
          status: 201,
          contains: { points: 999 },
        },
      },
    });

    const softRoot = defineSuite({
      assertions: { mode: "soft" },
      fixtures() {
        return {
          http: httpClient({
            baseUrl: loyaltyUrl,
            headers: { "x-loyalty-key": "secret-loyalty-key" },
          }),
        };
      },
      use: [softSteps],
    });

    const built = buildSteps(softRoot);
    const raw = {};
    await built.steps[0]?.handler(raw);
    await expect(built.steps[1]?.handler(raw)).rejects.toThrowError(/2 assertions failed/);
  });

  it("executes Tier 1 httpSteps against live node:http servers with saved responses and re-targeting", async () => {
    const envSchema = defineEnv({
      CAFE_SECRET: e.string().secret().default("secret-cafe-token"),
      LOYALTY_SECRET: e.string().secret().default("secret-loyalty-key"),
    });

    const loyaltyPack = httpSteps.with({ http: "loyaltyApi", responsePhrase: "loyalty response" });
    const root = defineSuite({
      env: envSchema,
      fixtures({ layers }) {
        return layers(
          {
            http: httpClient(({ env }) => ({
              baseUrl: cafeUrl,
              headers: { "x-cafe-secret": env.CAFE_SECRET },
            })),
          },
          {
            loyaltyApi: ({ http, env }) =>
              http
                .with({ baseUrl: loyaltyUrl, headers: { "x-loyalty-key": env.LOYALTY_SECRET } })
                .withoutHeader("x-cafe-secret"),
          }
        );
      },
      use: [httpSteps, httpOutcomeSteps],
    });
    const loyaltyGroup = root.group("loyalty-tier1", { use: [loyaltyPack] });

    const byExpr = (steps: readonly { expression: string; handler: (world: unknown, ...args: unknown[]) => Promise<void> }[], expr: string) => {
      const found = [...steps].reverse().find((s) => s.expression === expr);
      if (!found) throw new Error(`Missing step ${expr}`);
      return found;
    };

    const cafeSteps = buildSteps(root).steps;
    const raw = {};
    setStepDocstringInfo(raw, {
      content: JSON.stringify({ drink: "Latte", shots: 2 }),
      mediaType: "json",
    });
    await byExpr(cafeSteps, "the request body is:").handler(raw);
    clearStepDocstring(raw);
    await byExpr(cafeSteps, "I POST {word}").handler(raw, "/orders");
    await byExpr(cafeSteps, "the status is {int}").handler(raw, 201);
    await byExpr(cafeSteps, "my {string} request succeeded").handler(raw, "the response");
    await byExpr(cafeSteps, "I save the response as {string}").handler(raw, "placed");

    await byExpr(cafeSteps, "I GET {word}").handler(raw, "/orders/#(placed.data.id)");
    await byExpr(cafeSteps, "the status is {string}").handler(raw, "OK");
    setStepDocstringInfo(raw, {
      content: JSON.stringify({ id: "#(placed.data.id)", drink: "Latte", status: "queued" }),
      mediaType: "json",
    });
    await byExpr(cafeSteps, "the response contains:").handler(raw);
    clearStepDocstring(raw);

    const loyaltySteps = buildSteps(loyaltyGroup).steps;
    const loyaltyRaw = {};
    await byExpr(loyaltySteps, "I GET {word}").handler(loyaltyRaw, "/cards/Maya");
    await byExpr(loyaltySteps, "the status is {int}").handler(loyaltyRaw, 200);
    setStepTable(loyaltyRaw, [
      ["holder", "Maya"],
      ["points", "42"],
    ]);
    // Untyped cell "42" should fail against numeric 42 and redact LOYALTY_SECRET
    const err = await byExpr(loyaltySteps, "the response contains:")
      .handler(loyaltyRaw)
      .catch((caught: unknown) => caught as Error);
    clearStepTable(loyaltyRaw);
    expect(err.message).not.toContain("secret-loyalty-key");
    expect(err.message).toContain("loyalty response");
  });
});
