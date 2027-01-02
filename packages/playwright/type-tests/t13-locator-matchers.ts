// The locator matchers are on `ensure` only where the subject fits: a `Locator` or something bound, and for the page's
// address and title a `Page` or a bound page.
import type { Locator, Page } from "@playwright/test";
import { is } from "@autometa/assertions";
import { defineSuite } from "@autometa/suite-tree";
import { locatorMatchers, on } from "@autometa/playwright/ui";
import { some } from "./expect";
import { MenuPage } from "./cafe/ui/customer";

const suite = defineSuite({ assertions: { matchers: { ...locatorMatchers } } });

suite.Then("the matchers", async ({ ensure }) => {
  const menu = on(some<Page>(), MenuPage);
  const locator = some<Locator>();

  await ensure(menu.basket.count).toHaveText("1").toContainText(/1/).toHaveText(is.stringContaining("1"));
  await ensure(menu.basket).toBeVisible({ within: "5s", label: "the basket" });
  await ensure(menu.items).toHaveCount(3, { within: 100 });
  await ensure(menu.basket.checkout).not.toBeDisabled();
  await ensure(locator).toBeHidden().toBeEnabled().toBeChecked();
  await ensure(locator).toHaveValue("x").toHaveAttribute("href");
  await ensure(locator).toHaveAttribute("href", "/checkout", { within: "1s" });
  await ensure(locator).toHaveAttribute("href", { within: "1s" });
  await ensure(menu).toBeVisible().toHaveURL("/menu").toHaveTitle(/Menu/);
  await ensure(some<Page>()).toHaveURL(/menu/);

  // @ts-expect-error: a string is not something on a page
  ensure("Latte").toBeVisible();
  // @ts-expect-error: nor is a number
  ensure(1).toHaveCount(1);
  // @ts-expect-error: a declaration has not been bound
  ensure(MenuPage.basket.count).toHaveText("1");
  // @ts-expect-error: an element has no address
  ensure(menu.basket.count).toHaveURL("/menu");
  // @ts-expect-error: a locator has no title
  ensure(locator).toHaveTitle("Menu");
  // @ts-expect-error: a page that was not bound has no element to be visible
  ensure(some<Page>()).toBeVisible();
  // @ts-expect-error: a count is a number
  await ensure(menu.items).toHaveCount("3");
  // @ts-expect-error: `within` is a duration
  await ensure(locator).toBeVisible({ within: "soon" });
  // @ts-expect-error: a string matcher, not a number one
  await ensure(locator).toHaveText(is.closeTo(1));
});
