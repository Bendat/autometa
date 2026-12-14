import { defineSuite, slot } from "@autometa/autometa";
import { parameterTypes, type JsonLiteral } from "./parameter-types";

/** The order a scenario builds up, one step at a time (the migration steps record it). */
export interface Order {
  quantity?: number;
  unitPrice?: number;
  customer?: string;
  status?: string;
  giftWrap?: boolean;
  due?: Date;
  trackingCode?: string;
}

/**
 * The root of the suite. Every step file imports `Given`, `When`, `Then` and the rest from here, so the parameter types
 * registered on the root are in every expression. `state` is what the steps of one scenario share: each scenario starts
 * with every slot empty, and `Before` (below) gives the collections their starting value.
 */
export const root = defineSuite({
  parameterTypes,
  state: {
    flags: slot<Map<string, boolean>>(),
    settings: slot<Map<string, JsonLiteral>>(),
    order: slot<Order>(),
    releaseDate: slot<Date>(),
    queuePosition: slot<number>(),
    banner: slot<string>(),
  },
});

export const { Given, When, Then, Before, tableOf, docStringOf } = root;

Before(({ state }) => {
  state.flags = new Map();
  state.settings = new Map();
  state.order = {};
});
