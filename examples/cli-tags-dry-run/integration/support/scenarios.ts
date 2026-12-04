/**
 * Scenario names from features/, grouped the way the tag expressions in the tests select them.
 * Kept sorted because CliRun.scenarios is sorted.
 */
const sorted = (...names: string[]): string[] => [...names].sort();

/** Everything except @wip: what `autometa run` executes with the project's test.tagFilter. */
export const DEFAULT_SELECTION = sorted(
  "Order a single espresso",
  "Order a round for the whole office",
  "Order a small latte",
  "Order a giant latte",
  "A member orders an espresso",
  "A member orders a medium latte",
  "Pay by card",
  "Pay with exact cash"
);

/** @smoke on a scenario, on an Examples block and on a scenario inside a Rule. */
export const SMOKE = sorted(
  "Order a single espresso",
  "Order a small latte",
  "A member orders a medium latte",
  "Pay by card"
);

/** Feature tag @orders, minus @slow. */
export const ORDERS_NOT_SLOW = sorted(
  "Order a single espresso",
  "Order a small latte",
  "Order a giant latte",
  "A member orders an espresso",
  "A member orders a medium latte"
);

/** Rule tag @loyalty, inherited by both scenarios in the Rule. */
export const LOYALTY = sorted("A member orders an espresso", "A member orders a medium latte");

/** @seasonal (Examples tag) or @cash (scenario tag). */
export const SEASONAL_OR_CASH = sorted("Order a giant latte", "Pay with exact cash");

/** (@smoke or @loyalty) and not @payments. */
export const SMOKE_OR_LOYALTY_NOT_PAYMENTS = sorted(
  "Order a single espresso",
  "Order a small latte",
  "A member orders an espresso",
  "A member orders a medium latte"
);

/** Feature tag @payments. */
export const PAYMENTS = sorted("Pay by card", "Pay with exact cash");

/** @slow, in two different features. */
export const SLOW = sorted("Order a round for the whole office", "Pay with exact cash");
