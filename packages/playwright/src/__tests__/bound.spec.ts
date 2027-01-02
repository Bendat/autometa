import type { Locator } from "@playwright/test";
import { describe, expect, it } from "vitest";

import { button, by, checkbox, component, element, input, link, list, on, page, select, text, type LocatorSpec } from "../ui";
import { chainOf, fakePage } from "./fake-page";

const MenuItem = component("menu item", { add: button(by.role("button", { name: "Add" })) });
const Basket = component("basket", { count: text(by.testId("basket-count")) });
const MenuPage = page("menu", "/menu", {
  items: list(MenuItem, by.role("listitem")),
  basket: Basket.within(by.role("complementary")),
  totals: Basket,
});

describe("on(page, declaration)", () => {
  it("does nothing in the browser until used", () => {
    const { page: browser, calls } = fakePage();
    on(browser, MenuPage).basket.count;
    expect(calls).toEqual([]);
  });

  it("finds a child inside its parent's element", () => {
    const menu = on(fakePage().page, MenuPage);
    expect(chainOf(menu)).toBe("locator('body')");
    expect(chainOf(menu.basket)).toBe("getByRole('complementary')");
    expect(chainOf(menu.basket.count)).toBe("getByRole('complementary').getByTestId('basket-count')");
    expect(menu.basket.count.path).toBe("menu › basket › count");
    expect(menu.basket.count.kind).toBe("text");
  });

  it("takes a component without within as its parent's element", () => {
    const menu = on(fakePage().page, MenuPage);
    expect(chainOf(menu.totals)).toBe("locator('body')");
    expect(chainOf(menu.totals.count)).toBe("getByTestId('basket-count')");
  });

  it("binds a child declaration on its own, through its parents", () => {
    const count = on(fakePage().page, MenuPage.basket.count);
    expect(chainOf(count)).toBe("getByRole('complementary').getByTestId('basket-count')");
  });

  it("finds everything inside a page's root, when it has one", () => {
    const Till = page("till", "/till", { pay: button(by.label("Pay")) }, { root: by.role("main") });
    const { page: browser } = fakePage();
    expect(chainOf(on(browser, Till))).toBe("getByRole('main')");
    expect(chainOf(on(browser, Till).pay)).toBe("getByRole('main').getByLabel('Pay')");
    expect(chainOf(on(browser, Till.pay))).toBe("getByRole('main').getByLabel('Pay')");
  });

  it("finds a declaration inside a Locator", () => {
    const { page: browser } = fakePage();
    const dialog = browser.getByRole("dialog");
    expect(chainOf(on(dialog, Basket))).toBe("getByRole('dialog')");
    expect(chainOf(on(dialog, Basket).count)).toBe("getByRole('dialog').getByTestId('basket-count')");
    expect(chainOf(on(dialog, MenuItem.add))).toBe("getByRole('dialog').getByRole('button', {name: 'Add'})");
  });

  it("gives a bound page the Playwright page it is on", () => {
    const { page: browser } = fakePage();
    expect(on(browser, MenuPage).page).toBe(browser);
  });

  it("refuses a page inside a Locator, and what is not a declaration", () => {
    const { page: browser } = fakePage();
    const dialog = browser.getByRole("dialog") as Locator;
    expect(() => on(dialog, MenuPage as never)).toThrow('AM3703: "menu" is a page');
    expect(() => on(browser, {} as never)).toThrow("AM3702");
  });

  it("binds a child whose name every object has", () => {
    const Form = component("form", { constructor: button(by.label("Build")), toString: text(by.label("Print")) });
    const bound = on(fakePage().page, Form);
    expect(chainOf(bound.constructor)).toBe("getByLabel('Build')");
    expect(bound.toString.path).toBe("form › toString");
  });

  it("resolves again each time it is used", () => {
    const menu = on(fakePage().page, MenuPage);
    expect(menu.basket.count.locator).not.toBe(menu.basket.count.locator);
  });
});

describe("a list", () => {
  const items = () => on(fakePage({ count: 2 }).page, MenuPage).items;
  const named = (name: string) =>
    `getByRole('listitem').filter({hasText: ${name}}).or(getByRole('listitem').and(getByRole('listitem', {name: ${name}})))`;

  it("finds the item whose text or accessible name matches", () => {
    expect(chainOf(items().named("flat white"))).toBe(named("'flat white'"));
    expect(chainOf(items().named("flat white").add)).toBe(`${named("'flat white'")}.getByRole('button', {name: 'Add'})`);
  });

  const namedIn = (at: LocatorSpec) => chainOf(on(fakePage().page, list(MenuItem, at)).named("Save"));

  it("asks a role's accessible name with the role's own options, kept through filter and nth", () => {
    const at = by.role("button", { name: "x", exact: true, includeHidden: true }).filter({ hasText: "a" }).nth(0);
    expect(namedIn(at)).toContain(".and(getByRole('button', {name: 'Save', includeHidden: true}))");
  });

  it("asks for a label where the items were not found by role", () => {
    expect(namedIn(by.css("li"))).toBe("locator('li').filter({hasText: 'Save'}).or(locator('li').and(getByLabel('Save')))");
  });

  it("finds an item by index", () => {
    expect(chainOf(items().at(1).add)).toBe("getByRole('listitem').nth(1).getByRole('button', {name: 'Add'})");
  });

  it("applies an item's own within inside each match", () => {
    const Rows = page("rows", "/rows", { rows: list(MenuItem.within(by.role("group")), by.role("row")) });
    expect(chainOf(on(fakePage().page, Rows).rows.at(0).add)).toBe("getByRole('row').nth(0).getByRole('group').getByRole('button', {name: 'Add'})");
  });

  it("counts, and hands out every item", async () => {
    expect(chainOf(items())).toBe("getByRole('listitem')");
    expect(await items().count()).toBe(2);
    expect((await items().all()).map((item) => item.path)).toEqual(["menu › items › #0", "menu › items › #1"]);
    const paths: string[] = [];
    for await (const item of items()) paths.push(item.add.path);
    expect(paths).toEqual(["menu › items › #0 › add", "menu › items › #1 › add"]);
  });
});

describe("inside a child frame", () => {
  const Row = component("row", { add: button(by.label("Add")) });

  it("builds has, hasNot and a name's match from the frame, not the page", () => {
    const { inFrame } = fakePage();
    const priced = by.role("listitem").filter({ has: by.testId("price").filter({ has: by.text("£") }), hasNot: by.text("Sold") });
    const chain = chainOf(on(inFrame("getByRole('list')"), list(Row, priced)).named("flat white"));
    expect(chain).toContain("has: frame.getByTestId('price').filter({has: frame.getByText('£')})");
    expect(chain).toContain("hasNot: frame.getByText('Sold')");
    expect(chain).toContain(".and(frame.getByRole('listitem', {name: 'flat white'}))");
  });
});

describe("element kinds", () => {
  const Form = component("form", {
    pay: button(by.label("pay")),
    help: link(by.label("help")),
    note: input(by.label("note")),
    total: text(by.label("total")),
    collect: checkbox(by.label("collect")),
    size: select(by.label("size")),
    logo: element(by.label("logo")),
  });
  const bind = (answers: Record<string, unknown> = {}) => {
    const fake = fakePage(answers);
    return { form: on(fake.page, Form), calls: fake.calls };
  };

  it("call Playwright's actions", async () => {
    const { form, calls } = bind();
    await form.pay.click({ force: true });
    await form.help.click();
    await form.note.fill("no sugar");
    await form.note.clear();
    await form.collect.check();
    await form.collect.uncheck();
    await form.size.selectOption("large");
    await form.size.selectOption(["small", "large"]);
    expect(calls).toEqual([
      "getByLabel('pay') click({force: true})",
      "getByLabel('help') click()",
      "getByLabel('note') fill('no sugar')",
      "getByLabel('note') clear()",
      "getByLabel('collect') check()",
      "getByLabel('collect') uncheck()",
      "getByLabel('size') selectOption('large')",
      "getByLabel('size') selectOption({0: 'small', 1: 'large'})",
    ]);
  });

  it("read what is there now", async () => {
    const { form } = bind({ innerText: "  flat white \n", inputValue: "large", getAttribute: "/help", isChecked: true });
    expect(await form.pay.text()).toBe("flat white");
    expect(await form.help.text()).toBe("flat white");
    expect(await form.total.text()).toBe("flat white");
    expect(await form.note.value()).toBe("large");
    expect(await form.size.value()).toBe("large");
    expect(await form.help.href()).toBe("/help");
    expect(await form.collect.isChecked()).toBe(true);
  });

  it("gives an element only its locator, kind and path", () => {
    const { form } = bind();
    expect(Object.keys(form.logo).sort()).toEqual(["kind", "locator", "path"]);
  });
});
