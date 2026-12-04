import { Pending } from "@autometa/core";
import { CucumberRunner } from "@autometa/core/runner";
import type { HookLifecycleMetadata } from "@autometa/core/executor";
import type { ParameterTypeDefinition } from "@autometa/cucumber-expressions";

/** A price as written in the feature files, e.g. `£3.50`. */
export interface Price {
  readonly amount: number;
  readonly currency: "GBP";
}

interface BasketLine {
  readonly item: string;
  readonly quantity: number;
  readonly unitPrice: Price;
}

export interface CheckoutWorld {
  customer?: string;
  lines: BasketLine[];
  discount: number;
}

interface CheckoutExpressionTypes extends Record<string, unknown> {
  readonly price: Price;
}

// `{price}` turns "£3.50" into `{ amount: 3.5, currency: "GBP" }`. The
// transformed value is what the handler receives, and it is also what the
// reporter sees in `step.started` / `step.completed` metadata `args`.
const priceParameterType: ParameterTypeDefinition<CheckoutWorld> = {
  name: "price",
  pattern: /£\S+/,
  transform: (value: unknown): Price => {
    const raw = String(value);
    const amount = Number(raw.slice(1));
    if (!Number.isFinite(amount)) {
      throw new Error(`"${raw}" is not a price`);
    }
    return { amount, currency: "GBP" };
  },
};

const runner = CucumberRunner.builder()
  .expressionMap<CheckoutExpressionTypes>()
  .withWorld<CheckoutWorld>(() => ({ lines: [], discount: 0 }))
  .parameterTypes([priceParameterType]);

export const stepsEnvironment = runner.steps();
const { Given, When, Then, BeforeStep } = stepsEnvironment;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const totalOf = (world: CheckoutWorld): number => {
  const gross = world.lines.reduce(
    (sum, line) => sum + line.quantity * line.unitPrice.amount,
    0
  );
  return Math.round(gross * (1 - world.discount) * 100) / 100;
};

// A slow hook. Its time is reported on hook events and in the scenario
// duration, but NOT in the step's `durationMs`, which covers the handler only.
// Its log line is printed outside the step's console group.
BeforeStep(async ({ metadata }) => {
  const step = (metadata as HookLifecycleMetadata | undefined)?.step;
  if (step?.text?.startsWith("the barista takes")) {
    console.log("[hook] warming up the coffee machine");
    await sleep(300);
  }
});

Given("a basket for {string}", (customer: string, world: CheckoutWorld) => {
  console.log(`opening a basket for ${customer}`);
  world.customer = customer;
  world.lines = [];
  world.discount = 0;
});

Given("the till is offline", () => {
  throw new Error("The till is offline");
});

When(
  "I add {int} {string} at {price}",
  (quantity: number, item: string, unitPrice: Price, world: CheckoutWorld) => {
    console.log(`adding ${quantity} x ${item}`);
    world.lines.push({ item, quantity, unitPrice });
  }
);

When(
  "the barista takes {int} milliseconds to prepare the order",
  async (ms: number) => {
    await sleep(ms);
  }
);

When("I apply the discount code {string}", (code: string, world: CheckoutWorld) => {
  world.discount = code === "HALF" ? 0.5 : 0;
});

When("the payment provider declines the card", () => {
  console.log("contacting the payment provider");
  throw new Error("Card declined by the payment provider");
});

When("I redeem my loyalty points", Pending("loyalty points are not supported yet"));

Then("the basket total is {price}", (expected: Price, world: CheckoutWorld) => {
  const actual = totalOf(world);
  if (actual !== expected.amount) {
    throw new Error(`Expected a total of £${expected.amount} but it was £${actual}`);
  }
});

Then("a receipt is emailed", () => {
  // Never reached in the failure scenarios: reported as skipped.
});
