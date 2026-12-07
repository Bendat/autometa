import { state } from "#groups/api/orders";

/**
 * A helper that reads the scenario's state without being handed the world: `state` is imported from the node, and
 * `.get()` finds the scenario that is running. It works from any step or hook of the orders module, or below it.
 */
export function receiptLine(): string {
  const { body } = state.placed.get();
  const tip = state.tip.has() ? state.tip.get() : 0;
  return `${state.customer.get()}: ${body.quantity} ${body.drink}, ${(body.total ?? 0) + tip}`;
}
