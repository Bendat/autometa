import { invalid } from "./errors";
import type { ResponseSlot, Slot } from "./types";

/**
 * A place for one value that the steps of a scenario share, declared in a node's `state`. It is empty at the start
 * of every scenario, and reading it before something set it is an error that says so (AM2507).
 *
 * ```ts
 * export const orders = cafe.module("orders", {
 *   state: { receipt: slot<string>() },
 * });
 * ```
 */
export function slot<T>(): Slot<T> {
  return Object.freeze({ kind: "slot" as const }) as unknown as Slot<T>;
}

/**
 * A slot that holds the response of one call, and names it: `phrase` is how the business refers to the call
 * ("Place Order"). The phrase is recorded with the node's declaration; it names the slot in error messages.
 *
 * ```ts
 * export const orders = cafe.module("orders", {
 *   state: { placed: response<PlaceOrderResponse>("Place Order") },
 * });
 * ```
 */
export function response<T>(phrase: string): ResponseSlot<T> {
  if (typeof phrase !== "string" || phrase.trim() === "") {
    throw invalid('response<T>(phrase) needs a phrase, the business name of the call: response<Order>("Place Order").');
  }
  return Object.freeze({ kind: "response" as const, phrase }) as unknown as ResponseSlot<T>;
}
