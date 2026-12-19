import { Then } from "../suite";

// #region menu-matcher-step
// `is.toBeOnTheMenu()` is the matcher as a value: each item of the list must match it.
Then("every drink on the café's menu is one it sells", async ({ http, ensure, is }) => {
  const menu = await http.route("menu").returns<{ drink: string; price: number }[]>().get();
  ensure(menu.data.map(({ drink }) => drink)).toEqual([is.toBeOnTheMenu(), is.toBeOnTheMenu(), is.toBeOnTheMenu()]);
});
// #endregion
