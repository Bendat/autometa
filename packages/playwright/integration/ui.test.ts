import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, expect as see, type Browser, type Page } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { button, by, checkbox, component, input, link, list, on, page, select, text } from "../src/ui";

// Declarations bound in a real browser, on a page served locally.

const HTML = `<!doctype html>
<title>Your order</title>
<body>
  <main>
    <form aria-label="Order">
      <label>Name <input name="name"></label>
      <label>Size <select name="size"><option value="small">Small</option><option value="large">Large</option></select></label>
      <label><input type="checkbox"> Collect in store</label>
      <button type="button" onclick="document.querySelector('[role=status]').textContent = 'Sent'">Order</button>
      <button type="button" disabled>Pay</button>
    </form>
    <p role="status">Pending</p>
    <ul>
      <li><h2>flat white</h2><button>Add</button></li>
      <li><h2>oat latte</h2><button>Add</button></li>
      <li aria-label="house blend"><button>Add</button></li>
    </ul>
    <aside aria-label="Basket"><span data-testid="basket-count">0</span> <a href="/checkout">Check out</a></aside>
  </main>
</body>`;

const MenuItem = component("menu item", { add: button(by.role("button", { name: "Add" })) });
const Basket = component("basket", {
  count: text(by.testId("basket-count")),
  checkout: link(by.role("link", { name: "Check out" })),
});
const OrderForm = component("order form", {
  name: input(by.label("Name")),
  size: select(by.label("Size")),
  collect: checkbox(by.label("Collect in store")),
  order: button(by.role("button", { name: "Order" })),
  pay: button(by.role("button", { name: "Pay" })),
});
const MenuPage = page(
  "menu",
  "/menu",
  {
    form: OrderForm.within(by.role("form", { name: "Order" })),
    status: text(by.role("status")),
    items: list(MenuItem, by.role("listitem")),
    basket: Basket.within(by.role("complementary", { name: "Basket" })),
  },
  { title: "Your order" }
);

// CI installs the browser, so there a missing one is a failure. Elsewhere the tests are skipped.
// eslint-disable-next-line turbo/no-undeclared-env-vars -- every CI sets it
const hasBrowser = Boolean(process.env["CI"]) || existsSync(chromium.executablePath());

describe.skipIf(!hasBrowser)("the UI layer in a browser", () => {
  let server: Server;
  let browser: Browser;
  let browserPage: Page;

  beforeAll(async () => {
    server = createServer((_, response) => {
      response.setHeader("content-type", "text/html");
      response.end(HTML);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    browser = await chromium.launch();
    browserPage = await browser.newPage();
    await browserPage.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/menu`);
  });

  afterAll(async () => {
    await browser?.close();
    server?.close();
  });

  it("resolves a page's components and acts on their elements", async () => {
    const menu = on(browserPage, MenuPage);
    expect(await menu.status.text()).toBe("Pending");

    await menu.form.name.fill("Johnny");
    await menu.form.size.selectOption("large");
    await menu.form.collect.check();
    expect(await menu.form.name.value()).toBe("Johnny");
    expect(await menu.form.size.value()).toBe("large");
    expect(await menu.form.collect.isChecked()).toBe(true);
    await menu.form.collect.uncheck();
    expect(await menu.form.collect.isChecked()).toBe(false);
    await menu.form.name.clear();
    expect(await menu.form.name.value()).toBe("");

    expect(await menu.basket.count.text()).toBe("0");
    expect(await menu.basket.checkout.href()).toBe("/checkout");
    await menu.form.order.click();
    expect(await menu.status.text()).toBe("Sent");
  });

  it("gives Playwright's Locator, which reads the states of an element", async () => {
    const menu = on(browserPage, MenuPage);
    await see(menu.locator).toBeVisible();
    await see(menu.form.pay.locator).toBeDisabled();
    await see(menu.form.order.locator).toBeEnabled();
    await see(menu.items.locator).toHaveCount(3);
  });

  it("picks a list's items by text, by accessible name and by index", async () => {
    const items = on(browserPage, MenuPage).items;
    expect(await items.count()).toBe(3);
    await see(items.named("flat white").locator).toContainText("flat white");
    await see(items.named(/OAT/i).locator).toContainText("oat latte");
    await see(items.named("house blend").locator).toHaveAttribute("aria-label", "house blend");
    await see(items.named("flat white").add.locator).toHaveCount(1);
    await see(items.at(1).locator).toContainText("oat latte");
    expect((await items.all()).length).toBe(3);
  });

  it("finds a declaration inside a Locator", async () => {
    const aside = browserPage.getByRole("complementary");
    expect(await on(aside, Basket.count).text()).toBe("0");
    expect(await on(browserPage.getByRole("main"), MenuPage.basket.count).text()).toBe("0");
  });

  it("looks again each time, and finds an element that appears later", async () => {
    const late = on(browserPage, text(by.testId("late")));
    await see(late.locator).toHaveCount(0);
    await browserPage.evaluate(() => document.body.insertAdjacentHTML("beforeend", '<p data-testid="late">ready</p>'));
    expect(await late.text()).toBe("ready");
  });
});
