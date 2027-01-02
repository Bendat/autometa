import { describe, expect, it } from "vitest";

import { button, by, on, type LocatorSpec } from "../ui";
import { chainOf, fakePage } from "./fake-page";

const chain = (spec: LocatorSpec) => chainOf(on(fakePage().page, button(spec)));

describe("by", () => {
  it.each([
    ["role", by.role("button"), "getByRole('button')"],
    ["role with options", by.role("button", { name: "Add", exact: true }), "getByRole('button', {name: 'Add', exact: true})"],
    ["label", by.label("Email"), "getByLabel('Email')"],
    ["label, exact", by.label("Email", { exact: true }), "getByLabel('Email', {exact: true})"],
    ["placeholder", by.placeholder("Search"), "getByPlaceholder('Search')"],
    ["text", by.text(/flat white/i), "getByText(/flat white/i)"],
    ["title", by.title("Close"), "getByTitle('Close')"],
    ["altText", by.altText("Logo"), "getByAltText('Logo')"],
    ["testId", by.testId("price"), "getByTestId('price')"],
    ["css", by.css(".basket > li"), "locator('.basket > li')"],
  ])("by.%s is Playwright's call", (_, spec, call) => {
    expect(chain(spec)).toBe(call);
  });

  it.each([
    [by.role("button", { name: "Add" }), "getByRole('button', { name: 'Add' })"],
    [by.label("Barista's note", { exact: true }), "getByLabel('Barista\\'s note', { exact: true })"],
    [by.text(/flat/i), "getByText(/flat/i)"],
    [by.css(".basket"), "locator('.basket')"],
    [by.role("listitem").nth(2), "getByRole('listitem').nth(2)"],
    [by.role("listitem").filter({ hasText: "latte", has: by.testId("price"), visible: true }), "getByRole('listitem').filter({ hasText: 'latte', has: getByTestId('price'), visible: true })"],
  ])("describes itself as Playwright writes it", (spec, described) => {
    expect(spec.describe).toBe(described);
  });

  it("filters, with specs where Playwright takes locators", () => {
    const spec = by.role("listitem").filter({ hasText: "latte", hasNotText: "oat", has: by.testId("price"), hasNot: by.text("Sold out") });
    expect(chain(spec)).toBe("getByRole('listitem').filter({hasText: 'latte', hasNotText: 'oat', has: getByTestId('price'), hasNot: getByText('Sold out')})");
  });

  it("takes an item by index, and leaves the spec it came from alone", () => {
    const items = by.role("listitem");
    expect(chain(items.nth(1))).toBe("getByRole('listitem').nth(1)");
    expect(chain(items)).toBe("getByRole('listitem')");
  });
});
