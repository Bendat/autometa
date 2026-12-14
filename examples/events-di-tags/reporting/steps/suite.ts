import { defineParameterType, defineSuite, slot } from "@autometa/autometa";

/** A price as written in the feature files, e.g. `£3.50`. */
export interface Price {
  readonly amount: number;
  readonly currency: "GBP";
}

export interface BasketLine {
  readonly item: string;
  readonly quantity: number;
  readonly unitPrice: Price;
}

/**
 * `{price}` turns "£3.50" into `{ amount: 3.5, currency: "GBP" }`. The transformed value is what the handler receives,
 * and it is also what the reporter sees in `step.started` / `step.completed` metadata `args`. The capture group keeps
 * the `£` so the transformer sees the text as written.
 */
const price = defineParameterType({
  name: "price",
  regexp: /(£\S+)/,
  transformer: (raw: string): Price => {
    const amount = Number(raw.slice(1));
    if (!Number.isFinite(amount)) {
      throw new Error(`"${raw}" is not a price`);
    }
    return { amount, currency: "GBP" };
  },
});

/**
 * The root of the checkout tree. Every step file in `roots.steps` adds its steps to it. What a scenario remembers is
 * state: the basket is opened by the Background (or the first step) of each scenario, so the slots start empty.
 */
export const root = defineSuite({
  parameterTypes: [price],
  state: {
    customer: slot<string>(),
    lines: slot<BasketLine[]>(),
    discount: slot<number>(),
  },
});

export const { Given, When, Then, BeforeStep } = root;
