// #region counter-head
import { defineHttpSteps } from "@autometa/autometa/http/steps";

/**
 * What a barista does, written as a mapping and not as code: each phrase names an operation of the café's OpenAPI document
 * or checks what came back. The responses have names of their own, so they never collide with the root's "Place Order".
 */
export const counterPhrases = defineHttpSteps("counter", {
  responses: { order: "Counter Order", found: "Looked-up Order" },
  // The words a table uses, and the field of the request each one fills. A word that is not listed is the field's own name.
  fields: { name: "customer", cups: "quantity" },
  // #endregion
  actions: {
    // #region counter-take
    "a barista takes an order at the counter:": {
      operation: "submitOrder",
      table: { types: { cups: "int" } },
      storeAs: "order",
    },
    "a barista takes an order for {string}": {
      args: ["drink"],
      operation: "submitOrder",
      body: { drink: "#(drink)" },
      storeAs: "order",
    },
    // #endregion
    // #region counter-lookup-actions
    "the café has taken an order for {string}": {
      args: ["drink"],
      keyword: "Given",
      operation: "submitOrder",
      body: { drink: "#(drink)" },
      storeAs: "order",
    },
    "the barista looks the order up": {
      operation: "getOrderById",
      path: { orderId: "#(order.data.id)" },
      storeAs: "found",
    },
    // #endregion
  },
  checks: {
    // #region counter-checks
    "the café takes the order": {
      response: "order",
      status: 201,
      contains: { id: "#uuid", drink: "#toBeOnTheMenu", status: "queued" },
    },
    "the order is made out to {string}": {
      args: ["name"],
      response: "order",
      contains: { customer: "#(name)" },
    },
    "the café refuses the order because {string}": {
      args: ["reason"],
      response: "order",
      status: 409,
      contains: { error: "OUT_OF_STOCK", reason: "#(reason)" },
    },
    "the order is still waiting": {
      response: "found",
      status: 200,
      contains: { status: "queued" },
    },
    // #endregion
  },
});
