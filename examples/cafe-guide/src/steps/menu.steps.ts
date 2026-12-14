import { PRICES } from "../menu";
import { Given, Then, docStringOf, tableOf } from "../suite";

// #region menu-steps
// `{drink}` arrives as a `Drink`, `{int}` as a number, and the world comes last.
Given("the café sells {drink}", (name, { log }) => {
  log(`selling ${name} at ${PRICES[name]}`);
});

Then("{drink} costs {int}", (name, price: number, { ensure }) => {
  ensure(PRICES[name]).toBe(price);
});
// #endregion

// #region table-step
// A step declares the table it reads. Each cell is matched like step text, so `price` is a number and `drink` a `Drink`.
Then("the board shows these prices:", { table: tableOf({ drink: "drink", price: "int" }) }, ({ table, attach, ensure }) => {
  // The rows go into the report with the step. A name that ends in `.json` gives the attachment its media type.
  attach("the board.json", table.hashes());
  for (const { drink, price } of table.hashes()) {
    ensure(PRICES[drink]).toBe(price);
  }
});
// #endregion

// #region doc-string-step
// A doc string is declared the same way. `content` is the text as written, and `contentType` the tag after the quotes.
Then("the board's special is on the menu:", { docString: docStringOf() }, ({ docString, ensure }) => {
  ensure(docString.contentType).toBe("json");
  const board = JSON.parse(docString.content) as { special: string };
  ensure(board.special in PRICES).toBe(true);
});
// #endregion

// #region menu-call-step
// A step that calls the café: `http` is a fixture of the root, and it arrives with the rest of the world.
Then("the café's menu lists {int} drinks", async (count: number, { http, ensure }) => {
  const menu = await http.route("menu").returns<{ drink: string; price: number }[]>().get();
  ensure(menu.status).toBe(200);
  ensure(menu.data).toHaveLength(count);
});
// #endregion
