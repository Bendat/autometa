import { DRINKS, PRICES } from "../menu";
import { Given, Then, docStringOf, tableOf } from "../suite";

// `{drink}` arrives as a `Drink`, `{int}` as a number, and the world comes last.
Given("the café sells {drink}", (name, { log }) => {
  log(`selling ${name} at ${PRICES[name]}`);
});

Then("{drink} costs {int}", (name, price: number, { ensure }) => {
  ensure(PRICES[name]).toBe(price);
});

// A step declares the table it reads. Each cell is matched like step text, so `price` is a
// number and `drink` a `Drink`.
Then("the board shows these prices:", { table: tableOf({ drink: "drink", price: "int" }) }, ({ table, attach, ensure }) => {
  // The rows go into the report with the step. A name ending in `.json` sets the media type.
  attach("the board.json", table.hashes());
  for (const { drink, price } of table.hashes()) {
    ensure(PRICES[drink]).toBe(price);
  }
});

// A doc string is declared the same way. `content` is the text as written.
Then("the chalkboard names one drink we sell:", { docString: docStringOf() }, ({ docString, ensure }) => {
  const named = DRINKS.filter((drink) => docString.content.includes(drink));
  ensure(named).toHaveLength(1);
});
