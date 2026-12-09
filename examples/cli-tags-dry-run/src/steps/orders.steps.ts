import { Given, Then, When } from "../step-definitions";
import { journal } from "../support/journal";
import { MENU, type Drink } from "../support/parameter-types";

Given("the coffee bar is open", ({ app }) => {
  journal("step:the coffee bar is open");
  app.cafe.open = true;
});

Given("I am a loyalty member", ({ app }) => {
  journal("step:I am a loyalty member");
  app.cafe.member = true;
});

// `{drink}` is the custom parameter type from support/parameter-types.ts and `(s)` makes the
// plural optional, so this matches "I order 1 espresso" and "I order 12 flat whites".
When("I order {int} {drink}(s)", (quantity: number, drink: Drink, { app, ensure }) => {
  journal(`step:I order ${quantity} ${drink}`);
  ensure(app.cafe.open).toStrictEqual(true);
  const price = quantity * MENU[drink];
  app.cafe.total += app.cafe.member ? price * 0.9 : price;
});

const SIZE_SURCHARGE: Record<string, number> = { small: 0, medium: 0.5, giant: 2.5 };

When("I order 1 {word} latte", (size: string, { app, ensure }) => {
  journal(`step:I order 1 ${size} latte`);
  ensure(app.cafe.open).toStrictEqual(true);
  const surcharge = SIZE_SURCHARGE[size];
  if (surcharge === undefined) {
    throw new Error(`Unknown size ${size}`);
  }
  const price = MENU.latte + surcharge;
  app.cafe.total += app.cafe.member ? price * 0.9 : price;
});

Then("the order total is {float} EUR", (expected: number, { app, ensure }) => {
  journal(`step:the order total is ${expected} EUR`);
  ensure(Math.round(app.cafe.total * 100)).toStrictEqual(Math.round(expected * 100));
});
