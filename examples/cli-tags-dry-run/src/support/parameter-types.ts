import type { ParameterTypeDefinition } from "@autometa/core";

import type { CafeWorld } from "../world";

export type Drink = "espresso" | "flat white" | "latte";

export const MENU: Record<Drink, number> = {
  espresso: 2.5,
  "flat white": 3.5,
  latte: 3,
};

/**
 * `{drink}` only matches drinks on the menu. A step that names anything else (for example
 * "mocha") does not match `I order {int} {drink}(s)`, so a dry run reports it as undefined.
 */
export const cafeParameterTypes: ParameterTypeDefinition<CafeWorld>[] = [
  {
    name: "drink",
    pattern: /espresso|flat white|latte/,
    transform: (value: unknown): Drink => String(value) as Drink,
  },
];
