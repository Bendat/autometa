---
title: "Playwright UI: locators, components and pages"
sidebar_label: "Playwright UI"
description: "Every function and type of @autometa/playwright/ui: locators, elements, components, pages, lists, on, state, the locator matchers, roles and participants."
slug: /reference/api/playwright-ui
---

# Playwright UI

`@autometa/playwright/ui` declares where things are on a page as typed values, and resolves them in a Playwright page, and gives a scenario participants: named users with a role and a browser context each. The package is new. [Describe pages with components](../../how-to/ui/describe-pages-with-components.md) and [Write scenarios with several users](../../how-to/ui/write-scenarios-with-several-users.md) show it in use.

## Import

```ts
import { button, by, checkbox, component, element, input, link, list, locatorMatchers, on, page, select, state, text } from "@autometa/playwright/ui";
import { act, defineRoles, participants } from "@autometa/playwright/ui";
```

The package takes `@playwright/test` (`^1.51.0`) and `@autometa/suite-tree` (the version released with it, which `@autometa/autometa` brings) as peer dependencies, and depends on `@autometa/assertions`. The root `@autometa/playwright` exports nothing.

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

## Matchers

`locatorMatchers` is a record of suite-tree matchers that hand their check to Playwright's `expect`. A node that declares the [`participants`](#participants) fixture has them; one without declares them with `assertions: { matchers: { ...locatorMatchers } }`. Either way they are on that node's `ensure`, and on every node below.

| Matcher | Subject | Arguments |
| --- | --- | --- |
| `toBeVisible`, `toBeHidden`, `toBeEnabled`, `toBeDisabled`, `toBeChecked` | `Locatable` | `options?` |
| `toHaveText` | `Locatable` | `expected: string \| RegExp \| Matcher<string>`, `options?` |
| `toContainText` | `Locatable` | `expected: string \| RegExp`, `options?` |
| `toHaveValue` | `Locatable` | `expected: string \| RegExp`, `options?` |
| `toHaveCount` | `Locatable` | `expected: number`, `options?` |
| `toHaveAttribute` | `Locatable` | `name: string`, `value?: string \| RegExp`, `options?` |
| `toHaveURL`, `toHaveTitle` | a `Page` or a bound page | `expected: string \| RegExp`, `options?` |

Each is Playwright's matcher of the same name. `Locatable` is a Playwright `Locator`, or anything `on` bound: an element, a component, a page (its own element) or a list (all its items). `ensure` offers a matcher only where the subject fits, so `ensure("Latte").toBeVisible()` does not compile.

| `SeeOptions` | Type | Default | Meaning |
| --- | --- | --- | --- |
| `within` | [`Duration`](./assertions.md) | the participant's `patience`, else Playwright's `expect.timeout` | How long to wait: `500`, `"500ms"`, `"5s"`, `{ duration: 5, unit: "s" }`. `0` looks once |
| `label` | `string` | the declaration's path | What the failure and the report call the subject |

A raw `Locator` with no label is called as Playwright writes it, and a raw `Page` is called `page`.

- **Awaiting.** Every matcher is asynchronous: `await` it, and it fails at that line. `.not` is Playwright's `.not`. The step's own timeout applies over `within`: no check is given longer than the step has left. A scenario's timeout does not shorten it, and with no `within` and no patience inside a Playwright test Playwright keeps its `expect.timeout`.
- **Patience.** An element or page in a participant's browser is waited for as long as their role's `patience`, else the fixture's. The default participant's is Playwright's own page, so it has theirs once a step has used `participants.default`.
- **Matcher values.** `is.stringContaining(x)` on `toHaveText` is `toContainText(x)`, and `is.stringMatching(x)` is `toHaveText` with the pattern. Any other `Matcher<string>` is polled with `expect.poll` on the element's text, with spaces collapsed as `toHaveText` does. One element has to match, negated or not.
- **Failures** are `EnsureError`s: the declaration's path, then Playwright's message and call log.
- **Report records.** Each check is one [assertion record](../technical/messages.md): `label` is the path, `delegate` is `"playwright"`. A polled check has `mode: "polled"` and `attempts` instead of `delegate`.
- **Playwright's report** shows one `expect` step for each check. A polled one holds its attempts inside it.

## Roles and participants

### defineRoles

```ts
defineRoles<const R extends string>(...names: [R, ...R[]]): Roles<R>;

interface Roles<R extends string> {
  readonly names: readonly R[];
  readonly participant: ParameterType<"participant", Participant<R>>; // {participant}
  readonly role: ParameterType<"role", R>;                            // {role}
}
```

| Parameter type | Matches | A step receives |
| --- | --- | --- |
| `{participant}` | `I`, or a capitalised word (`Johnny`) | That scenario's `Participant<R>`, their browser open. Its transformer keeps the text; its `resolve` looks the name up in the world's `participants` when the step runs |
| `{role}` | One of the role names, the longest first | The name, typed as `R` |

List both on the node: `parameterTypes: [roles.participant, roles.role]`.

### participants

```ts
participants<const R extends string, const Pn extends string = never>(
  roles: Roles<R>,
  options: ParticipantsOptions<R, Pn> | ((world) => ParticipantsOptions<R, Pn>)
): FixtureDef<Participants<R>, "scenario", Spec, "top">;
```

A package fixture, one per scenario, at the top of the world. Declare it under the name `participants`, which `{participant}` reads, on a node that declares `playwright: ["context"]` or `["page"]`. Each participant's context is made with `context.browser().newContext(...)`, and every context the fixture opened is closed when the scenario ends.

| `ParticipantsOptions` | Type | Default | Meaning |
| --- | --- | --- | --- |
| `roles` | `{ [role]: RoleOptions }` | required | Every role, and only those: a role left out is a type error |
| `personas` | `{ [name]: role }` | none | Names known without a binding step |
| `default` | `{ name, role }` | `{ name: "default" }`, the first role | Who `participants.default` is: Playwright's own page and context |
| `patience` | `Duration` | none | How long the [matchers](#matchers) wait for a participant when neither `within` nor the role says |

| `RoleOptions` | Type | Default | Meaning |
| --- | --- | --- | --- |
| `signIn` | `Action \| string` | signed out | An action run once per worker for the role, whose context's state every participant of the role then starts with; or the path of a `storageState` file |
| `baseURL` | `string` | the project's | What page paths resolve against |
| `device` | `DeviceName` | none | One of Playwright's `devices`, by name |
| `patience` | `Duration` | the fixture's | How long the [matchers](#matchers) wait for this role's users when there is no `within` |
| `context` | `BrowserContextOptions` without `baseURL` and `storageState` | none | Any other option of `browser.newContext`, applied after the device |

`DeviceName` is the names of Playwright's `devices`, typed from its literal keys: `devices` has an index signature, so a custom device goes in `context`.

### Participants

| Member | Meaning |
| --- | --- |
| `bind(name, role, { device? })` | Binds a name to a role for this scenario. A name bound again before they act takes the later role; after their browser opened, it is refused |
| `get(name)` | `Promise<Participant<R>>`: the participant, their context opened on first use. A name that is not bound, a persona or the default's fails with `AM3705` |
| `default` | The default participant: Playwright's own `page` and `context` |
| `names` | The configured personas, then the bound names, in binding order |

### Participant

| Member | Meaning |
| --- | --- |
| `name`, `role` | As bound |
| `page` | Their current page: the last page their context opened that is still open |
| `context` | Their Playwright `BrowserContext` |
| `on(declaration)` | A declaration bound in their browser. A page binds in the last of their open pages whose address ends with its path (`:name` segments match any segment), else in their current page |

### act

```ts
act(name: string, run: (participant: Participant) => unknown): Action;
```

An action: a name for the report, and what the participant does. A role's `signIn` takes one. The sign-in runs as a `test.step` titled `<role> › <name>` inside the Gherkin step that first needed the role, in a fresh context.

### What the fixture records

- A `browser` activity record when a participant joins and when a role signs in ([browser activities](../technical/messages.md#browser-activities)), with secrets masked.
- Where the project's `use.video` records (`on`, a `retain-` mode, or `on-first-retry` on a retry), each participant's context records video, attached to the test as `video: <name>` when the scenario ends.
- With a Playwright test running, each role's saved state is also written under the project's output folder, as `sign-in/participants-<k>/<role>-<hash>.worker-<n>.json`: `participants-<k>` is the fixture (the `k`th `participants(...)` declared in the worker), `<hash>` is eight hex digits of the role's name, and the file is written whole, then renamed into place.
- Each `participants(...)` fixture keeps its own saved sign-ins: two fixtures never share one, even with the same roles, base URL and action names.

## Errors

| Code | When |
| --- | --- |
| [AM3701](../technical/error-codes.md#am3701) | A child has a name a declaration keeps for itself |
| [AM3702](../technical/error-codes.md#am3702) | A child, a list's item or what `on` was given is not a declaration that fits |
| [AM3703](../technical/error-codes.md#am3703) | A page was bound inside a `Locator` |
| [AM3704](../technical/error-codes.md#am3704) | Roles or participants were declared wrongly, or a step bound a name wrongly |
| [AM3705](../technical/error-codes.md#am3705) | A step named a participant nobody bound |
| [AM3706](../technical/error-codes.md#am3706) | A role's sign-in failed, or its `storageState` file does not exist |
| [AM3707](../technical/error-codes.md#am3707) | `{participant}` found no `participants` fixture, or Playwright's context has no browser |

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

- There are no behaviours besides `act` with a name and a function, no `will` chain and no memory.
- The matchers are for suite-tree nodes. Elsewhere, assert on `.locator` with Playwright's `expect`.
- `toHaveText` and `toContainText` take one string or pattern, not Playwright's arrays or its other options (`ignoreCase`, `useInnerText`).
- Participants run on Playwright only: their contexts are made from the browser of Playwright's `context`.
- A participant's API calls (Playwright's `request` as a transport) are not there yet; use `participant.context.request`.
- The participants' own traces are Playwright's: every context is in the test's one trace, which is not masked.
- `state` values are typed values; nothing in the package reads them.
- Path parameters are typed, and nothing fills them in: build the address for `page.goto` yourself.
- `on` takes a `Page` or a `Locator`, not a `FrameLocator`.

## See also

- [Describe pages with components](../../how-to/ui/describe-pages-with-components.md)
- [Write scenarios with several users](../../how-to/ui/write-scenarios-with-several-users.md)
- [Use the browser and request fixtures](../../how-to/running/playwright-browser.md)
