import { httpOutcomeSteps } from "@autometa/autometa/http/steps";
import { orders } from "../node";
import { orderSteps } from "../../../packs/order-steps";

// #region refusals-node
/**
 * `orders/refusals`: a module with no step code. `orderSteps` is a mapping, and `httpOutcomeSteps` adds the generic checks
 * (`my "Submit Order" request failed with "Conflict"`).
 */
export const refusals = orders.module("refusals", {
  use: [orderSteps, httpOutcomeSteps],
});
// #endregion
