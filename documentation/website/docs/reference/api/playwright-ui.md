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
| `list(item, at)` | `ListDecl` | `item` is a component; `at` matches every item. `named(string \| RegExp)` and `at(index)` |

| `PageOptions` | Type | Default | Meaning |
| --- | --- | --- | --- |
| `root` | `LocatorSpec` | `body` | The page's own element; its children are found inside it |
| `title` | `string \| RegExp` | none | The page's title, kept on the declaration |
| `roles` | `readonly string[]` | every role | The roles that can open the page, kept on the declaration |

A child cannot be called `within`, `kind`, `path`, `named` or `at`. A page is never a child.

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

`named(name)` matches the items whose text holds the name, or whose accessible name does. A string matches any part, whatever its case, as Playwright's `hasText` does. A list's item that has its own `within` applies it inside each match.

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
- Do not call a child `locator`, or a page's child `page`: a bound element's own members come first, and the child is not there to use.
- Path parameters are typed, and nothing fills them in: build the address for `page.goto` yourself.
- `on` takes a `Page` or a `Locator`, not a `FrameLocator`.

## See also

- [Describe pages with components](../../how-to/ui/describe-pages-with-components.md)
- [Use the browser and request fixtures](../../how-to/running/playwright-browser.md)
