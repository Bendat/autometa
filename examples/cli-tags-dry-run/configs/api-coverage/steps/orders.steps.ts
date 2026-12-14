import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { defineSuite } from "@autometa/autometa";
import { HTTP, ledgerPlugin, type HTTPResponse } from "@autometa/http";
import { loadSpec } from "@autometa/openapi";

/** What a scenario's steps share: the one record the `cafe` fixture builds afresh for every scenario. */
interface CafeWorld {
  server: Server | undefined;
  baseUrl: string;
  /** The service answers every new order with 503 once this is set. */
  kitchenClosed: boolean;
  /** The id of the last order a step placed. */
  orderId: string;
  response: HTTPResponse<unknown> | undefined;
}

const newCafeWorld = (): CafeWorld => ({ server: undefined, baseUrl: "", kitchenClosed: false, orderId: "", response: undefined });

export const root = defineSuite({
  fixtures() {
    return { cafe: newCafeWorld };
  },
});
const { Given, When, Then } = root;

// The spec is read once, when the first step needs it. Its path is relative to the folder the
// command runs in (the example's root), like the paths the CLI is given.
let cafeSpec: ReturnType<typeof loadSpec> | undefined;
const specOfTheCafe = () => (cafeSpec ??= loadSpec("configs/api-coverage/specs/cafe.yaml", { name: "cafe" }));

/** A client for the service this scenario started: the ledger records its calls, matched against the spec. */
async function cafe(world: CafeWorld) {
  return HTTP.create({ plugins: [ledgerPlugin()], spec: await specOfTheCafe() }).url(`${world.baseUrl}/v1`);
}

function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let text = "";
    request.on("data", (chunk: Buffer) => (text += chunk.toString()));
    request.on("end", () => {
      try {
        resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      } catch {
        resolve({});
      }
    });
  });
}

function send(response: ServerResponse, status: number, body?: unknown) {
  response.writeHead(status, { "content-type": "application/json" }).end(body === undefined ? undefined : JSON.stringify(body));
}

Given("the cafe service is running", async ({ app, cleanup }) => {
  const world = app.cafe;
  const orders = new Map<string, { id: string; item: string }>();
  const server = createServer(async (request, response) => {
    const path = (request.url ?? "").split("?")[0] ?? "";
    if (request.method === "GET" && path === "/v1/orders") {
      return send(response, 200, [...orders.values()]);
    }
    if (request.method === "POST" && path === "/v1/orders") {
      const body = await readJson(request);
      if (world.kitchenClosed) return send(response, 503, { error: "the kitchen is closed" });
      if (typeof body.item !== "string" || body.item === "") return send(response, 400, { error: "an order needs an item" });
      const order = { id: `ord-${orders.size + 1}`, item: body.item };
      orders.set(order.id, order);
      return send(response, 201, order);
    }
    if (request.method === "GET" && path.startsWith("/v1/orders/")) {
      const order = orders.get(path.slice("/v1/orders/".length));
      return order ? send(response, 200, order) : send(response, 404, { error: "no such order" });
    }
    // The service has an audit trail that the spec does not describe.
    if (request.method === "GET" && path === "/v1/admin/audit") {
      return send(response, 200, []);
    }
    return send(response, 404, { error: "not found" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  world.server = server;
  world.baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // Closes the service, so a scenario never leaves a listener behind.
  cleanup.add("close the cafe service", async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
});

Given("the kitchen is closed", ({ app }) => {
  app.cafe.kitchenClosed = true;
});

// A call in a Given is setup: it counts as exercising the operation, like any other call.
Given("an order for {string} was placed", async (item: string, { app }) => {
  const world = app.cafe;
  const placed = await (await cafe(world)).route("orders").data({ item }).post();
  world.orderId = (placed.data as { id: string }).id;
});

When("I list the orders", async ({ app }) => {
  const world = app.cafe;
  world.response = await (await cafe(world)).route("orders").get();
});

When("I place an order for {string}", async (item: string, { app }) => {
  const world = app.cafe;
  world.response = await (await cafe(world)).route("orders").data({ item }).post();
});

When("I place an order without an item", async ({ app }) => {
  const world = app.cafe;
  world.response = await (await cafe(world)).route("orders").data({}).post();
});

When("I read the order", async ({ app }) => {
  const world = app.cafe;
  world.response = await (await cafe(world)).route("orders", world.orderId).get();
});

When("I read order {string}", async (id: string, { app }) => {
  const world = app.cafe;
  world.response = await (await cafe(world)).route("orders", id).get();
});

When("I read the audit trail", async ({ app }) => {
  const world = app.cafe;
  world.response = await (await cafe(world)).route("admin", "audit").get();
});

Then("the cafe answered with status {int}", (status: number, { app, ensure }) => {
  ensure(app.cafe.response?.status).toBe(status);
});
