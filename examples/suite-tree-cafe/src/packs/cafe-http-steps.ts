import { defineHttpSteps } from "@autometa/autometa/http/steps";
import { createSpec } from "@autometa/autometa/openapi";

export const cafeSpec = createSpec({
  name: "cafe-api",
  source: "cafe.openapi.yaml",
  hash: "sha256:cafe-stub",
  declaredVersion: "3.1.0",
  document: {
    openapi: "3.1.0",
    info: { title: "Corner Cafe API", version: "1.0.0" },
    paths: {
      "/orders": {
        post: {
          operationId: "submitOrder",
          responses: {
            "201": { description: "Order accepted" },
            "409": { description: "Out of stock" },
          },
        },
      },
      "/orders/{id}": {
        get: {
          operationId: "getOrderById",
          responses: {
            "200": { description: "Order details" },
            "404": { description: "Order not found" },
          },
        },
      },
    },
  },
  ids: {
    submitOrder: "submitOrder",
    getOrderById: "getOrderById",
  },
});

export const loyaltySpec = createSpec({
  name: "loyalty-api",
  source: "loyalty.openapi.yaml",
  hash: "sha256:loyalty-stub",
  declaredVersion: "3.1.0",
  document: {
    openapi: "3.1.0",
    info: { title: "Cafe Loyalty API", version: "1.0.0" },
    paths: {
      "/cards/{holder}": {
        get: {
          operationId: "getLoyaltyCard",
          responses: {
            "200": { description: "Card details" },
          },
        },
      },
    },
  },
  ids: {
    getLoyaltyCard: "getLoyaltyCard",
  },
});

/**
 * Mapped business-language HTTP steps for ordering drinks without writing step handlers.
 * Uses distinct response phrases (`"Submit Cafe Order"`, `"Fetch Cafe Order"`) so it never collides
 * with `api/orders`'s `"Place Order"` response slot (D-90 `AM2529`).
 */
export const cafeOrderSteps = defineHttpSteps("cafe-orders", {
  responses: {
    order: "Submit Cafe Order",
    lookup: "Fetch Cafe Order",
  },
  fields: {
    drink: "drink",
  },
  actions: {
    "a barista submits an order for {string}": {
      args: ["drink"],
      request: "POST /orders",
      body: { drink: "#(drink)", quantity: 1, size: "12oz", shots: 1 },
      table: { types: { quantity: "int", shots: "int" } },
      succeeds: 201,
      fails: 409,
      storeAs: "order",
    },
    "the cafe has an order for {string}": {
      args: ["drink"],
      keyword: "Given",
      request: "POST /orders",
      body: { drink: "#(drink)", quantity: 1 },
      succeeds: 201,
      storeAs: "order",
    },
    "the cafe has already turned down {string}": {
      args: ["drink"],
      keyword: "Given",
      request: "POST /orders",
      body: { drink: "#(drink)", quantity: 1 },
      // Setup that is meant to be refused: without this, a `Given` fails on anything but a success.
      mustSucceed: false,
      storeAs: "order",
    },
    "the barista retrieves the submitted order": {
      request: "GET /orders/{id}",
      path: { id: "#(order.data.id)" },
      storeAs: "lookup",
    },
  },
  checks: {
    "the cafe accepts the order": {
      response: "order",
      status: 201,
      header: { "content-type": "#regex ^application/json" },
      contains: {
        id: "#uuid",
        drink: "#toBeOnTheMenu",
        status: "queued",
      },
    },
    "the submitted order details include:": {
      response: "order",
      contains: "#(table)",
    },
    "the cafe refuses the order because {string}": {
      args: ["reason"],
      response: "order",
      status: 409,
      contains: {
        error: "OUT_OF_STOCK",
        reason: "#(reason)",
      },
    },
    "the retrieved order matches the submission": {
      response: "lookup",
      status: 200,
      check: (res, { ensure }) => {
        const expectedId = (cafeOrderSteps.state.order.get().data as { id?: string }).id;
        ensure((res.data as { id?: string }).id).toBe(expectedId);
      },
    },
  },
});

/**
 * Single-service mapped steps for loyalty cards, later re-targeted to the derived `app.loyaltyApi` fixture
 * via `.with({ http: "loyaltyApi" })` (D-92 rename fallback).
 */
export const loyaltyCardSteps = defineHttpSteps("loyalty-cards", {
  responses: { card: "Check Loyalty Card" },
  actions: {
    "I check the loyalty balance for {string}": {
      args: ["holder"],
      request: "GET /cards/{holder}",
      storeAs: "card",
    },
  },
  checks: {
    "the loyalty balance shows {int} stamps for {string}": {
      args: ["stamps", "holder"],
      response: "card",
      status: 200,
      contains: { stamps: "#(stamps)", holder: "#(holder)" },
    },
  },
});

/**
 * Multi-service OpenAPI-routed mapped steps (D-92): `submitOrder` routes to `http` (which carries `cafeSpec`)
 * and `getLoyaltyCard` routes to `app.loyaltyApi` (which carries `loyaltySpec`).
 */
export const cafeSpecSteps = defineHttpSteps("cafe-multi-service", {
  specs: [cafeSpec, loyaltySpec],
  responses: {
    specOrder: "Spec Cafe Order",
    specCard: "Spec Loyalty Card",
  },
  actions: {
    "a guest places a {string} order and earns loyalty points": {
      args: ["drink"],
      operation: "submitOrder",
      body: { drink: "#(drink)", quantity: 1 },
      storeAs: "specOrder",
    },
    "the guest views loyalty status for {string}": {
      args: ["holder"],
      operation: "getLoyaltyCard",
      storeAs: "specCard",
    },
  },
  checks: {
    "the OpenAPI order is recorded as queued": {
      response: "specOrder",
      status: 201,
      contains: { id: "#uuid", status: "queued" },
    },
    "the OpenAPI loyalty record confirms {int} stamps": {
      args: ["stamps"],
      response: "specCard",
      status: 200,
      contains: { stamps: "#(stamps)" },
    },
  },
});
