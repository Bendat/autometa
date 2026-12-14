/**
 * Playbook: test data for the Brew Buddy `POST /orders` request body.
 *
 * Scenarios: features/dto-builder/order-request-builder.feature
 * Type-level checks: src/type-tests/order-request-builder.test-d.ts
 *
 * `Builder.of<OrderInput>(defaults)` holds one complete, valid order. A scenario states what differs: a
 * variant method says it in the cafe's words (`drink`, `withMilk`, `paidBy`), built from `with` (flat
 * overrides) and `edit` (plain JavaScript on a copy). `build()` is synchronous and returns plain data, so a
 * check on the body is a plain function that takes it, not part of the builder.
 */
import { Builder } from "@autometa/autometa/dto";

import type {
  MenuItem,
  OrderInput,
  OrderItem,
  PaymentDetails,
} from "../../../.api/src/types/domain.js";

export type PaymentMethod = NonNullable<PaymentDetails["method"]>;

export const DEFAULT_ORDER_ITEM: OrderItem = { name: "Espresso", size: "single" };

/** The defaults are a whole valid order: every field the contract requires, checked against `OrderInput`. */
export class OrderRequestBuilder extends Builder.of<OrderInput>({
  items: [DEFAULT_ORDER_ITEM],
}) {
  /** Replaces the items with a single drink. */
  drink(name: string, details: Omit<OrderItem, "name"> = {}) {
    return this.with({ items: [{ name, ...details }] });
  }

  /** Adds another drink to the order. */
  andDrink(name: string, details: Omit<OrderItem, "name"> = {}) {
    return this.edit((order) => {
      order.items.push({ name, ...details });
    });
  }

  /** Applies a milk choice to every drink in the order. */
  withMilk(milk: string) {
    return this.edit((order) => {
      for (const item of order.items) item.milk = milk;
    });
  }

  /** Pays at the counter; the API marks a paid order as "paid". */
  paidBy(method: PaymentMethod) {
    return this.with({ payment: { method } });
  }

  /** Earns loyalty points for the given member. */
  forLoyaltyMember(email: string) {
    return this.with({ loyaltyEmail: email });
  }
}

/** A synchronous helper: `build()` returns `OrderInput` directly. */
export function oatFlatWhiteFor(email: string): OrderInput {
  return new OrderRequestBuilder().drink("Flat White").withMilk("oat").forLoyaltyMember(email).build();
}

/** The check the API's own rules suggest, as a plain function over a built body. */
export function assertValidOrder(order: OrderInput): void {
  if (order.items.length === 0) {
    throw new Error("An order request needs at least one item");
  }
  if (order.items.some((item) => item.name.trim().length === 0)) {
    throw new Error("Every order item needs a drink name");
  }
}

/** Checks every drink against the live menu: asynchronous, so it is a function the step awaits. */
export async function assertOnTheMenu(order: OrderInput, loadMenu: () => Promise<MenuItem[]>): Promise<void> {
  const menu = new Set((await loadMenu()).map((item) => item.name));
  const unknown = order.items.filter((item) => !menu.has(item.name));
  if (unknown.length > 0) {
    throw new Error(`Not on the menu: ${unknown.map((item) => item.name).join(", ")}`);
  }
}
