---
title: "Playwright UI: locators, components and pages"
sidebar_label: "Playwright UI"
description: "Every function and type of @autometa/playwright/ui: locators, elements, components, pages, lists, on and state."
slug: /reference/api/playwright-ui
---

# Playwright UI

`@autometa/playwright/ui` declares where things are on a page as typed values, and resolves them in a Playwright page. The package is new. [Describe pages with components](../../how-to/ui/describe-pages-with-components.md) shows it in use.

## Import

```ts
import { button, by, checkbox, component, element, input, link, list, on, page, select, state, text } from "@autometa/playwright/ui";
```

The package takes `@playwright/test` (`^1.51.0`) as a peer dependency. The root `@autometa/playwright` exports nothing.

## Locators

`by.*` returns a `LocatorSpec`: where an element is, inside whatever holds it.

| Call | Playwright | Arguments |
| --- | --- | --- |
| `by.role(role, options?)` | `getByRole` | Playwright's own |
| `by.label(text, options?)` | `getByLabel` | `string \| RegExp`, `{ exact?: boolean }` |
| `by.placeholder(text, options?)` | `getByPlaceholder` | the same |
| `by.text(text, options?)` | `getByText` | the same |
| `by.title(text, options?)` | `getByTitle` | the same |
| `by.altText(text, options?)` | `getByAltText` | the same |
| `by.testId(id)` | `getByTestId` | `string \| RegExp`; the attribute is the config's `use.testIdAttribute` |
| `by.css(selector)` | `locator` | a CSS or XPath selector; the escape hatch |

| Member of a `LocatorSpec` | Meaning |
| --- | --- |
| `filter({ hasText?, hasNotText?, has?, hasNot?, visible? })` | Playwright's `locator.filter`, with specs where Playwright takes locators |
| `nth(index)` | Playwright's `locator.nth` |
| `describe` | The call as Playwright writes it, such as `getByRole('button', { name: 'Add' })` |

## Declarations

```ts
button(at); input(at); text(at); checkbox(at); select(at); link(at); element(at);
component(name, children);
page(name, path, children, options?);
list(item, at);
```

| Function | Returns | Notes |
| --- | --- | --- |
| `button` … `element` | `ElementDecl<kind>` | `at` is a `LocatorSpec` |
| `component(name, children)` | `ComponentDecl` | Its children are on it by key. `within(at)` says where its own element is |
| `page(name, path, children, options?)` | `PageDecl` | `path` keeps its type; `PathParams<"/orders/:id">` is `{ id: string }` |
| `list(item, at)` | `ListDecl` | `item` is a component; `at` matches every item. [`named(string \| RegExp)`](#how-named-decides) and `at(index)` |

| `PageOptions` | Type | Default | Meaning |
| --- | --- | --- | --- |
| `root` | `LocatorSpec` | `body` | The page's own element; its children are found inside it |
| `title` | `string \| RegExp` | none | The page's title, kept on the declaration |
| `roles` | `readonly string[]` | every role | The roles that can open the page, kept on the declaration |

A child cannot be called `within`, `kind`, `path`, `named`, `at` or `locator`, and a page's child cannot be called `page`: the declaration or the bound element uses those names. A page is never a child.

### Paths

Every declaration has a path, which a bound element carries as `path`. A component or page is named by its first argument and a child by its key: `menu › basket › count`. A list's item is named by what picked it: `menu › items › 'flat white' › add`, `menu › items › #2`.

## on

```ts
on(page: Page, declaration): Bound<typeof declaration>;
on(parent: Locator, declaration): Bound<typeof declaration>; // not a page
```

Binding does nothing in the browser. Each use builds the Playwright `Locator` again from the declaration, so nothing is held from an earlier look. A page declaration resolves in the browser page as it is, whatever its address.

Everything bound has `kind`, `path` and `locator` (Playwright's `Locator`). A bound page also has `page`, its Playwright `Page`.

| Bound type | Methods |
| --- | --- |
| `Button` | `click(options?)`, `text()` |
| `Link` | `click(options?)`, `text()`, `href()` |
| `Input` | `fill(value, options?)`, `clear()`, `value()` |
| `Text` | `text()` (`innerText`, trimmed) |
| `Checkbox` | `check()`, `uncheck()`, `isChecked()` |
| `Select` | `selectOption(value)`, `value()` |
| `Element` | none |
| `BoundList` | `named(name)`, `at(index)`, `count()`, `all()`, `for await` |
| `BoundComponent`, `BoundPage` | the children, bound |

`click` and `fill` take Playwright's own options.

### How `named` decides

`named(name)` matches an item on either of two counts:

| Count | What is compared | Notes |
| --- | --- | --- |
| Text | The item's text, as Playwright's `hasText` reads it: all the text inside it | A button input's `value` counts as its text |
| Accessible name | Where the list's locator is `by.role` (with or without `filter` and `nth`): `getByRole(role, { name })` for that role, with the role's own options | `aria-label`, `aria-labelledby`, a `<label>`, a `title`, an image's `alt`, whatever the browser names the item by |
| Label | Where the list's locator is anything else: `getByLabel(name)` | `aria-label`, `aria-labelledby` and a `<label>` only |

Playwright reads an accessible name only together with a role, so find items by role where their names are not visible text.

A string matches **any part** of the text or name, whatever its case, as Playwright's own string matching does: `named("Save")` matches both "Save" and "Save draft", and acting on the two fails with Playwright's strict mode error. Where one name is part of another, give a regular expression, such as `/^Save$/`. It is tested against the whole of the item's text too, so an anchored one matches by text only where the name is all the text the item has. An `exact` given to `by.role` belongs to the locator's own `name`, not to `named`.

A list's item that has its own `within` applies it inside each match.

### Frames

A declaration can be bound inside a frame: `on(page.frameLocator("iframe").locator("body"), Shelf)`, or inside any `Locator` of a `Frame`. `has`, `hasNot` and `named` are looked up in that frame.

## state

`state.visible`, `hidden`, `enabled`, `disabled`, `checked`, `unchecked`, `editable`, `focused`, `empty` and `state.count(n)`. `StatesFor<BoundType>` is the states a kind takes:

| Kind | States |
| --- | --- |
| `Checkbox` | visible, hidden, enabled, disabled, checked, unchecked, focused |
| `Input`, `Select` | visible, hidden, enabled, disabled, editable, focused, empty |
| `Button`, `Link` | visible, hidden, enabled, disabled, focused |
| `BoundList` | visible, hidden, empty, count |
| anything else | visible, hidden |

## Errors

| Code | When |
| --- | --- |
| [AM3701](../technical/error-codes.md#am3701) | A child has a name a declaration keeps for itself |
| [AM3702](../technical/error-codes.md#am3702) | A child, a list's item or what `on` was given is not a declaration that fits |
| [AM3703](../technical/error-codes.md#am3703) | A page was bound inside a `Locator` |

## Example

```ts
import type { Page } from "@playwright/test";
import { button, by, component, list, on, page, text } from "@autometa/playwright/ui";

const MenuItem = component("menu item", { add: button(by.role("button", { name: "Add" })) });
const Basket = component("basket", { count: text(by.testId("basket-count")) });
const MenuPage = page("menu", "/menu", {
  items: list(MenuItem, by.role("listitem")),
  basket: Basket.within(by.role("complementary", { name: "Basket" })),
});

export async function order(browser: Page, drink: string): Promise<string> {
  const menu = on(browser, MenuPage);
  await menu.items.named(drink).add.click();
  return menu.basket.count.text();
}
```

## Limits

- There are no participants, behaviours or `will` chain, and no matchers of its own: assert on `.locator` with Playwright's `expect`.
- `state` values are typed values; nothing in the package reads them.
- Path parameters are typed, and nothing fills them in: build the address for `page.goto` yourself.
- `on` takes a `Page` or a `Locator`, not a `FrameLocator`.

## See also

- [Describe pages with components](../../how-to/ui/describe-pages-with-components.md)
- [Use the browser and request fixtures](../../how-to/running/playwright-browser.md)
