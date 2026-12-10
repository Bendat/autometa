import { response, slot } from "@autometa/core";
import type { PlacedOrder } from "../../../till";
import type { OrderNote } from "./note";
import type { SuiteTreeError } from "@autometa/core";
import { api } from "../node";

/**
 * `api/orders`: a module whose steps share what a scenario has created. `state` declares the slots; each scenario
 * gets its own, empty at the start. The module also sees the group's slot, `customer`.
 */
export const orders = api.module("orders", {
  state: {
    // The whole response of the call, named the way the business names it.
    placed: response<PlacedOrder>("Place Order"),
    tip: slot<number>(),
    // What an order made from a table and an order note, from a doc string, left behind.
    totals: slot<readonly number[]>(),
    note: slot<OrderNote>(),
    // What a step that expects a failure caught.
    failure: slot<SuiteTreeError>(),
  },
});
export const { Given, When, Then, Before, After, state, tableOf, docStringOf } = orders;
