---
title: "Describe pages with components"
sidebar_label: "Pages and components"
description: "Say where things are on a page once, as typed components and pages, and use them in steps."
slug: /how-to/ui/describe-pages-with-components
---

# Describe pages with components

This page shows how to declare where things are on a page once, with `@autometa/playwright/ui`, and use those declarations in Playwright steps. The package is new: it holds locators, components, pages, lists, element states, matchers that check what a page shows, and [participants](./write-scenarios-with-several-users.md), who bind the same declarations in browsers of their own. Later releases add behaviours and the `will` chain.

The examples are a café's site, where a customer orders a drink to collect and a barista works the order board.

## Before you start

A suite that [runs on Playwright](../running/playwright.md) and declares [`page` on its scenarios](../running/playwright-browser.md). Add the package beside the host package:

```bash
pnpm add -D @autometa/playwright
```

## 1. Say where an element is

A locator is one of Playwright's `getBy*` calls, written as a value under `by`. Its arguments are Playwright's own, so a role that does not exist is a type error.

```ts title="src/ui/locators.ts" file=none reason="the locators the package offers"
import { by } from "@autometa/playwright/ui";

by.role("button", { name: "Add" });          // getByRole
by.label("Email", { exact: true });          // getByLabel
by.placeholder("Search the menu");           // getByPlaceholder
by.text(/flat white/i);                      // getByText
by.title("Close");                           // getByTitle
by.altText("The café's front");              // getByAltText
by.testId("basket-count");                   // getByTestId
by.css(".receipt > tfoot");                  // locator(selector): the escape hatch

by.role("listitem").filter({ hasText: "latte", has: by.testId("price") });
by.role("listitem").nth(0);
```

Use what a user sees: a role and its name, a label, a text. Keep `by.testId` for things that have neither, and `by.css` for markup you cannot change.

## 2. Declare components

A component is a name and its children. Each child is an element kind (`button`, `input`, `text`, `checkbox`, `select`, `link` or `element`) with a locator, looked up inside the component's own element.

```ts title="src/ui/customer.ts" file=none reason="the café's components"
import { button, by, component, input, text } from "@autometa/playwright/ui";

export const SignInForm = component("sign-in form", {
  email: input(by.label("Email")),
  password: input(by.label("Password")),
  submit: button(by.role("button", { name: "Sign in" })),
});

export const MenuItem = component("menu item", {
  name: text(by.role("heading")),
  price: text(by.testId("price")),
  add: button(by.role("button", { name: "Add" })),
});

export const Basket = component("basket", {
  count: text(by.testId("basket-count")),
  checkout: button(by.role("button", { name: "Check out" })),
});
```

A component says only what is there. What a user does with it is ordinary code that takes the bound component, so one component serves every page it appears on.

## 3. Declare pages

A page is a component with a path. `within` says where a component's own element is; without it, the component is its parent's element.

```ts title="src/ui/customer.ts" file=none reason="the café's pages"
import { by, checkbox, button, list, page, text } from "@autometa/playwright/ui";

export const SignInPage = page("sign-in", "/sign-in", {
  form: SignInForm.within(by.role("form", { name: "Sign in" })),
});

export const MenuPage = page("menu", "/menu", {
  items: list(MenuItem, by.role("listitem")),
  basket: Basket.within(by.role("complementary", { name: "Basket" })),
});

export const CheckoutPage = page("checkout", "/checkout", {
  collect: checkbox(by.label("Collect in store")),
  pay: button(by.role("button", { name: "Pay" })),
});

export const OrderPage = page(
  "order",
  "/orders/:id",
  { number: text(by.testId("order-number")), status: text(by.role("status")) },
  { title: /Your order/ }
);
```

The children are on the declaration, typed, at any depth. `MenuPage.basket.count` is a text element's declaration, and it knows its path, `menu › basket › count`. A child cannot be called `within`, `kind`, `path`, `named`, `at` or `locator`, and a page's child cannot be called `page`: those names are taken by the declaration or the bound element, and the compiler names the child that takes one.

A page can also take `root`, the element its children are found in (the body without it), and `title` and `roles`, which the declaration keeps.

## 4. Declare lists

Plural things are lists: a component, and the locator that matches every one of them.

```ts title="src/ui/staff.ts" file=none reason="the barista's board"
import { button, by, component, list, page, text } from "@autometa/playwright/ui";

export const Ticket = component("ticket", {
  number: text(by.testId("ticket-number")),
  drink: text(by.testId("ticket-drink")),
  ready: button(by.role("button", { name: "Ready" })),
});

export const OrderBoard = page("order board", "/board", { tickets: list(Ticket, by.role("listitem")) }, { roles: ["barista"] });
```

`named(x)` is the item whose text or accessible name matches, and `at(i)` is the item at an index, from 0. A string matches any part of either, whatever its case. Where one name is part of another (`A1` and `A17`), give a regular expression. An accessible name that is not visible text, such as a `title`, is found only where the list's locator is `by.role`: see [how `named` decides](../../reference/api/playwright-ui.md#how-named-decides).

## 5. Use them in a step

`on(page, declaration)` resolves a declaration in a Playwright page. Nothing is looked up until you use it, and nothing is kept: every call looks again.

```ts title="src/groups/shop/shop.steps.ts" file=none reason="a step of the café's shop group"
import { expect } from "@playwright/test";
import { on } from "@autometa/playwright/ui";
import { MenuPage, OrderPage } from "../../ui/customer";
import { Then, When } from "./node";

When("Johnny adds a {word} to the basket", async (drink: string, { page }) => {
  await page.goto(MenuPage.path);
  await on(page, MenuPage).items.named(drink).add.click();
});

Then("the basket holds {int} drink(s)", async (count: number, { page }) => {
  // `.locator` is Playwright's own Locator, so its waiting assertions work on anything bound.
  await expect(on(page, MenuPage).basket.count.locator).toHaveText(String(count));
});

Then("Johnny's order is {string}", async (status: string, { page, ensure }) => {
  ensure(await on(page, OrderPage).status.text()).toBe(status);
});
```

`text()`, `value()` and `isChecked()` read what is there now. To wait for something to appear or change, use [the locator matchers](#7-check-what-the-page-shows).

A declaration can also be resolved inside a `Locator`, such as a dialog:

```ts title="src/groups/shop/dialog.ts" file=none reason="a component inside a dialog"
import type { Page } from "@playwright/test";
import { on } from "@autometa/playwright/ui";
import { Basket } from "../../ui/customer";

export const countInDialog = (page: Page) => on(page.getByRole("dialog"), Basket).count.text();
```

## 6. Element states

`state` holds the states an element can be expected to be in, typed by the element's kind: a checkbox can be `state.checked`, a button cannot.

```ts title="src/ui/states.ts" file=none reason="states and the kinds they fit"
import { state, type Button, type Checkbox, type StatesFor } from "@autometa/playwright/ui";

export const collectIsOn: StatesFor<Checkbox> = state.checked;
export const payIsWaiting: StatesFor<Button> = state.disabled;
```

The values and types are there to build on; to assert a state in a step, use the matchers below (`toBeChecked`, `toBeDisabled`, `toHaveCount`).

## 7. Check what the page shows

`locatorMatchers` puts Playwright's web-first assertions on `ensure`. Declare them on a node, such as the suite's root, and every node below has them:

```ts title="src/suite.ts" file=none reason="the café's suite declares the locator matchers"
import { defineSuite } from "@autometa/autometa";
import { locatorMatchers } from "@autometa/playwright/ui";

export const suite = defineSuite({ assertions: { matchers: { ...locatorMatchers } } });
```

Give `ensure` a Playwright `Locator` or anything `on` bound, and `await` the check:

```ts title="src/groups/shop/order.steps.ts" file=none reason="steps that check the café's order page"
import { on } from "@autometa/playwright/ui";
import { MenuPage, OrderPage } from "../../ui/customer";
import { Then } from "./node";

Then("the order is {string}", async (status: string, { page, ensure, is }) => {
  const order = on(page, OrderPage);
  await ensure(order).toHaveURL(/\/orders\/\d+$/);
  await ensure(order.status).toHaveText(status, { within: "10s" });
  await ensure(order.number).toHaveText(is.stringContaining("A"));
});

Then("the menu offers {int} drinks", async (count: number, { page, ensure }) => {
  const menu = on(page, MenuPage);
  await ensure(menu.items).toHaveCount(count);
  await ensure(menu.items.named("flat white").add).toBeEnabled();
  await ensure(menu.basket.checkout).not.toBeHidden({ label: "the checkout button" });
});
```

Each check waits until it holds, for `within` (`500`, `"500ms"`, `"10s"`) or else for the Playwright config's `expect.timeout`. The step's own timeout still ends the step first.

Always `await` a check. An awaited one fails at its line; one that is not awaited is only reported when the step ends, and the lines after it run before the page has caught up.

A failure names the declaration's path and carries Playwright's call log:

```text
ensure(order › status).toHaveText('Ready')

expect(locator).toHaveText(expected) failed

Locator:  getByRole('status')
Expected: "Ready"
Received: "Pending"
Timeout:  10000ms

Call log:
  - Expect "to.have.text" with timeout 10000ms
  - waiting for getByRole('status')
```

## Check it worked

Run the suite as you run any Playwright suite:

```bash
pnpm exec playwright test
```

A locator that matches two elements fails with Playwright's strict mode error, and its call log shows the locators in the order the declaration nests them.

## Related

- [`@autometa/playwright/ui` reference](../../reference/api/playwright-ui.md#matchers)
- [Use the browser and request fixtures](../running/playwright-browser.md)
