import { describe, expect, it } from "vitest";

import { button, by, component, list, page, state, text } from "../ui";
import { pathOf } from "./path-of";

const MenuItem = component("menu item", { add: button(by.role("button", { name: "Add" })) });
const Basket = component("basket", { count: text(by.testId("basket-count")) });
const MenuPage = page("menu", "/menu", {
  items: list(MenuItem, by.role("listitem")),
  basket: Basket.within(by.role("complementary")),
});

describe("names and paths", () => {
  it("names a component or page by the first argument", () => {
    expect(pathOf(Basket)).toBe("basket");
    expect(pathOf(Basket.count)).toBe("basket › count");
    expect(pathOf(MenuPage)).toBe("menu");
    expect(MenuPage.path).toBe("/menu");
  });

  it("names children by their key, at any depth", () => {
    expect(pathOf(MenuPage.basket)).toBe("menu › basket");
    expect(pathOf(MenuPage.basket.count)).toBe("menu › basket › count");
    expect(pathOf(page("till", "/till", { total: Basket }).total.count)).toBe("till › total › count");
  });

  it("names a list's items by what picked them", () => {
    expect(pathOf(MenuPage.items)).toBe("menu › items");
    expect(pathOf(MenuPage.items.named("flat white").add)).toBe("menu › items › 'flat white' › add");
    expect(pathOf(MenuPage.items.named(/latte/))).toBe("menu › items › /latte/");
    expect(pathOf(MenuPage.items.at(2).add)).toBe("menu › items › #2 › add");
  });

  it("names what stands on its own: a list by its item, an element by its locator", () => {
    expect(pathOf(list(MenuItem, by.role("listitem")))).toBe("menu item");
    expect(pathOf(button(by.label("Pay")))).toBe("getByLabel('Pay')");
  });

  it("does not change a declaration that is used somewhere else", () => {
    Basket.within(by.role("form"));
    expect(pathOf(Basket.count)).toBe("basket › count");
  });
});

describe("what a declaration refuses", () => {
  it.each(["within", "kind", "path", "named", "at", "locator"])("a child called %s, naming it", (name) => {
    const children = { [name]: button(by.role("button")) };
    expect(() => component("till", children)).toThrow(`AM3701: "${name}" in "till"`);
    expect(() => page("till", "/till", children)).toThrow("AM3701");
  });

  it("a page's child called page, which a component can have", () => {
    const children = { page: button(by.role("button")) };
    expect(() => page("till", "/till", children)).toThrow('AM3701: "page" in "till"');
    expect(pathOf(component("pager", children).page)).toBe("pager › page");
  });

  it("a child that is not an element, a component or a list", () => {
    const inner = page("inner", "/inner", {});
    expect(() => component("till", { inner: inner as never })).toThrow('AM3702: "inner" in "till" is a page');
    expect(() => component("till", { inner: undefined as never })).toThrow("AM3702");
    expect(() => component("till", { inner: by.role("button") as never })).toThrow("AM3702");
    expect(() => list(button(by.role("button")) as never, by.role("listitem"))).toThrow("AM3702");
  });
});

describe("state", () => {
  it("is a value for each state, and a count", () => {
    const states = [state.visible, state.hidden, state.enabled, state.disabled, state.checked, state.unchecked, state.editable, state.focused, state.empty];
    expect(new Set(states).size).toBe(9);
    expect(states.every((value) => Object.isFrozen(value))).toBe(true);
    const read = (value: object) => (value as Record<symbol, unknown>)[Symbol.for("@autometa/playwright/state")];
    expect(read(state.checked)).toEqual({ name: "checked" });
    expect(read(state.count(3))).toEqual({ name: "count", count: 3 });
  });
});
