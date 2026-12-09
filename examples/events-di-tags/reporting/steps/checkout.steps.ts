import { BeforeStep, Given, Then, When, type BasketLine, type Price } from "./suite";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const totalOf = (lines: readonly BasketLine[], discount: number): number => {
  const gross = lines.reduce((sum, line) => sum + line.quantity * line.unitPrice.amount, 0);
  return Math.round(gross * (1 - discount) * 100) / 100;
};

// A slow hook. Its time is reported on hook events and in the scenario
// duration, but NOT in the step's `durationMs`, which covers the handler only.
// Its log line is printed outside the step's console group.
BeforeStep(async ({ step }) => {
  if (step.text.startsWith("the barista takes")) {
    console.log("[hook] warming up the coffee machine");
    await sleep(300);
  }
});

Given("a basket for {string}", (customer: string, { state }) => {
  console.log(`opening a basket for ${customer}`);
  state.customer = customer;
  state.lines = [];
  state.discount = 0;
});

Given("the till is offline", () => {
  throw new Error("The till is offline");
});

When("I add {int} {string} at {price}", (quantity: number, item: string, unitPrice: Price, { state }) => {
  console.log(`adding ${quantity} x ${item}`);
  state.lines.push({ item, quantity, unitPrice });
});

When("the barista takes {int} milliseconds to prepare the order", async (ms: number) => {
  await sleep(ms);
});

When("I apply the discount code {string}", (code: string, { state }) => {
  state.discount = code === "HALF" ? 0.5 : 0;
});

When("the payment provider declines the card", () => {
  console.log("contacting the payment provider");
  throw new Error("Card declined by the payment provider");
});

When("I redeem my loyalty points", ({ skip }) => skip("loyalty points are not supported yet"));

Then("the basket total is {price}", (expected: Price, { state }) => {
  const actual = totalOf(state.lines, state.discount);
  if (actual !== expected.amount) {
    throw new Error(`Expected a total of £${expected.amount} but it was £${actual}`);
  }
});

Then("a receipt is emailed", () => {
  // Never reached in the failure scenarios: reported as skipped.
});
