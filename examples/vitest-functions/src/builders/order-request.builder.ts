/**
 * Playbook: a DTO builder for the Brew Buddy `POST /orders` request body.
 *
 * Scenarios: features/dto-builder/order-request-builder.feature
 * Type-level checks: src/type-tests/order-request-builder.test-d.ts
 *
 * The factory has synchronous defaults and a synchronous validator, so
 * `buildSync()` can be used anywhere a plain value is needed. Custom methods
 * added through `extend({ methods })` stay available after every generated
 * setter (`items`, `payment`, `loyaltyEmail`) and helper (`set`, `append`,
 * `update`, ...), so domain-level and field-level calls can be mixed freely.
 */
import { DtoBuilder } from "@autometa/autometa/dto";

import type {
  MenuItem,
  OrderInput,
  OrderItem,
  PaymentDetails,
} from "../../../.api/src/types/domain.js";

export type PaymentMethod = NonNullable<PaymentDetails["method"]>;

export const DEFAULT_ORDER_ITEM: OrderItem = { name: "Espresso", size: "single" };

export const orderRequest = DtoBuilder.forInterface<OrderInput>({
  defaults: {
    items: () => [{ ...DEFAULT_ORDER_ITEM }],
  },
  validator: (order) => {
    if (order.items.length === 0) {
      throw new Error("An order request needs at least one item");
    }
    if (order.items.some((item) => item.name.trim().length === 0)) {
      throw new Error("Every order item needs a drink name");
    }
  },
}).extend({
  methods: {
    /** Replaces the items with a single drink. */
    drink(name: string, details: Omit<OrderItem, "name"> = {}) {
      return this.items([{ name, ...details }]);
    },
    /** Adds another drink to the order. */
    andDrink(name: string) {
      return this.append("items", { name });
    },
    /** Applies a milk choice to every drink in the order. */
    withMilk(milk: string) {
      return this.update("items", (items = []) => items.map((item) => ({ ...item, milk })));
    },
    /** Pays at the counter; the API marks a paid order as "paid". */
    paidBy(method: PaymentMethod) {
      return this.payment({ method });
    },
    /** Earns loyalty points for the given member. */
    forLoyaltyMember(email: string) {
      return this.loyaltyEmail(email);
    },
  },
});

export type OrderRequestBuilder = ReturnType<typeof orderRequest.create>;

/**
 * A synchronous helper: `buildSync()` returns `OrderInput` directly, so the
 * helper needs no `async`/`await` and can be used in synchronous steps.
 */
export function oatFlatWhiteFor(email: string): OrderInput {
  return orderRequest.create().drink("Flat White").withMilk("oat").forLoyaltyMember(email).buildSync();
}

/**
 * The same order shape with an asynchronous validator that checks every drink
 * against the live menu. `build()` awaits it; `buildSync()` refuses to run it.
 */
export function menuCheckedOrderRequest(loadMenu: () => Promise<MenuItem[]>) {
  return orderRequest.extend({
    validator: async (order) => {
      const menu = new Set((await loadMenu()).map((item) => item.name));
      const unknown = order.items.filter((item) => !menu.has(item.name));
      if (unknown.length > 0) {
        throw new Error(`Not on the menu: ${unknown.map((item) => item.name).join(", ")}`);
      }
    },
  });
}
