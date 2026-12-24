import { PRICES } from "../menu";
import { Given, Then } from "../suite";

// `{drink}` arrives as a `Drink`, `{int}` as a number, and the world comes last.
Given("the café sells {drink}", (name, { log }) => {
  log(`selling ${name} at ${PRICES[name]}`);
});

Then("{drink} costs {int}", (name, price: number, { ensure }) => {
  ensure(PRICES[name]).toBe(price);
});
