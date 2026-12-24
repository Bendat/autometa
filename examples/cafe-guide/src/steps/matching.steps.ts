import { Then } from "../suite";

// #region menu-matcher-step
// `pluck` takes the drink of each item, and `toSatisfyAll` asks the matcher of every one, however long the menu is.
Then("every drink on the café's menu is one it sells", async ({ http, ensure, is }) => {
  const menu = await http.route("menu").returns<{ drink: string; price: number }[]>().get();
  ensure(menu.data).pluck("drink").toSatisfyAll(is.toBeOnTheMenu());
});
// #endregion

// #region queued-step
// The domain matcher says the order in one line. `is` holds the matchers as values, for a field inside an object.
Then("a {drink} is queued to be made", (name, { state, ensure, is }) => {
  ensure(state.order).toBeAQueuedOrderFor(name);
  ensure(state.order.data).toMatchObject({ drink: is.toBeOnTheMenu(), total: is.any(Number) });
});
// #endregion
