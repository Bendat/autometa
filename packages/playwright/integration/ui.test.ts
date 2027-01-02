import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, expect as see, type Browser, type Frame, type Page } from "@playwright/test";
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
    <div role="toolbar" aria-label="Till">
      <input type="button" value="Save">
      <input type="button" value="Save draft">
      <button aria-label="Discard">x</button>
      <span id="receipt">Print receipt</span> <button aria-labelledby="receipt">p</button>
      <button title="Refresh"></button>
      <button>Pay now</button>
      <button><img alt="Archive" src="data:,"></button>
      <input type="reset">
    </div>
    <iframe title="Shelf" src="/shelf"></iframe>
  </main>
</body>`;

const SHELF = `<!doctype html>
<ul>
  <li><h2>scone</h2><span data-testid="price"><b>2</b></span></li>
  <li><h2>brownie</h2></li>
  <li aria-label="day-old loaf"><span data-testid="price">1</span></li>
</ul>`;

// A list whose items are told apart by filters that hold locators of their own.
const Cake = component("cake", { name: text(by.role("heading")) });
const priced = by.role("listitem").filter({ has: by.testId("price") });
const Shelf = component("shelf", {
  priced: list(Cake, priced),
  unpriced: list(Cake, by.role("listitem").filter({ hasNot: by.testId("price") })),
  bold: list(Cake, by.role("listitem").filter({ has: by.testId("price").filter({ has: by.css("b") }) })),
});

const Tool = component("tool", {});
const Till = component("till", {
  tools: list(Tool, by.role("button")),
  byCss: list(Tool, by.css("input, button")),
}).within(by.role("toolbar", { name: "Till" }));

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
    server = createServer((request, response) => {
      response.setHeader("content-type", "text/html");
      response.end(request.url === "/shelf" ? SHELF : HTML);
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

  it.each([
    ["a title", "Refresh", "title"],
    ["aria-label", "Discard", "aria-label"],
    ["aria-labelledby", "Print receipt", "aria-labelledby"],
  ])("names an item by its accessible name: %s", async (_, name, attribute) => {
    const item = on(browserPage, Till).tools.named(name);
    await see(item.locator).toHaveCount(1);
    await see(item.locator).toHaveAttribute(attribute, /./);
  });

  it("names an item by an image's alt, and by a name the browser gives", async () => {
    const tools = on(browserPage, Till).tools;
    await see(tools.named("Archive").locator).toHaveCount(1);
    await see(tools.named("Reset").locator).toHaveAttribute("type", "reset");
  });

  it("names an item by the value of a button input, and by its text", async () => {
    const tools = on(browserPage, Till).tools;
    await see(tools.named(/^Save$/).locator).toHaveValue("Save");
    await see(tools.named("draft").locator).toHaveValue("Save draft");
    await see(tools.named("Pay now").locator).toHaveText("Pay now");
  });

  it("matches a string as any part of a name, and a regular expression exactly", async () => {
    const tools = on(browserPage, Till).tools;
    // Two names hold "save": Playwright's strict mode refuses to act on both.
    await see(tools.named("save").locator).toHaveCount(2);
    await see(tools.named(/^Save$/).locator).toHaveCount(1);
  });

  it("knows only text and labels for items not found by role", async () => {
    const tools = on(browserPage, Till).byCss;
    await see(tools.named("Discard").locator).toHaveCount(1);
    await see(tools.named("Print receipt").locator).toHaveCount(1);
    // Playwright counts a button input's value as its text. A title or an image's alt is neither text nor a label.
    await see(tools.named("Save").locator).toHaveCount(2);
    await see(tools.named("Refresh").locator).toHaveCount(0);
    await see(tools.named("Archive").locator).toHaveCount(0);
  });

  it.each([
    ["a Frame's locator", () => (browserPage.frame({ url: /shelf/ }) as Frame).getByRole("list")],
    ["a FrameLocator's locator", () => browserPage.frameLocator("iframe").getByRole("list")],
    ["the Frame's body", () => (browserPage.frame({ url: /shelf/ }) as Frame).locator("body")],
  ])("filters and names inside a child frame, from %s", async (_, parent) => {
    const shelf = on(parent(), Shelf);
    await see(shelf.priced.locator).toHaveCount(2);
    await see(shelf.unpriced.locator).toHaveCount(1);
    await see(shelf.bold.locator).toHaveCount(1);
    await see(shelf.priced.named("scone").name.locator).toHaveText("scone");
    await see(shelf.priced.named("day-old loaf").locator).toHaveCount(1);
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
