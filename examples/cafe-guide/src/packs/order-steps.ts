import { defineHttpSteps } from "@autometa/autometa/http/steps";

// #region order-pack
/**
 * Business steps for ordering, written as a mapping and not as code: each phrase says what it sends or checks. The pack's
 * response is named "Submit Order", so it never collides with the root's "Place Order" slot.
 */
export const orderSteps = defineHttpSteps("cafe-orders", {
  responses: { order: "Submit Order" },
  actions: {
    "a barista submits an order for {string}": {
      args: ["drink"],
      request: "POST /orders",
      body: { drink: "#(drink)" },
      succeeds: 201,
      fails: 409,
      storeAs: "order",
    },
  },
  checks: {
    "the café takes the order": {
      response: "order",
      status: 201,
      contains: { id: "#uuid", drink: "#toBeOnTheMenu", status: "queued" },
    },
    "the café refuses the order because {string}": {
      args: ["reason"],
      response: "order",
      status: 409,
      contains: { error: "OUT_OF_STOCK", reason: "#(reason)" },
    },
  },
});
// #endregion
