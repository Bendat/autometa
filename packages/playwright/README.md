# @autometa/playwright

Autometa's UI layer for Playwright. `@autometa/playwright/ui` declares where things are on a page as typed values,
locators, components, pages and lists, and resolves them in a Playwright page. Participants are the people of a
scenario: each a name, a role and a browser context of their own, signed in once per worker per role.

```bash
pnpm add -D @autometa/playwright @playwright/test
```

```ts
import { button, by, component, list, on, page } from "@autometa/playwright/ui";

const MenuItem = component("menu item", { add: button(by.role("button", { name: "Add" })) });
const MenuPage = page("menu", "/menu", { items: list(MenuItem, by.role("listitem")) });

// In a step, with the world's `page`:
await on(page, MenuPage).items.named("flat white").add.click();
```

```ts
import { defineRoles, participants } from "@autometa/playwright/ui";

export const cafeRoles = defineRoles("customer", "barista");
// On the node: playwright: ["context"], parameterTypes: [cafeRoles.participant, cafeRoles.role], and
// fixtures() { return { participants: participants(cafeRoles, { roles: { customer: {}, barista: { device: "iPad (gen 7) landscape" } } }) }; }

When("{participant} orders a {word}", async (customer, drink) => {
  await customer.page.goto(MenuPage.path);
  await customer.on(MenuPage).items.named(drink).add.click();
});
```

See [Describe pages with components](https://bendat.github.io/autometa/docs/how-to/ui/describe-pages-with-components) and
[Write scenarios with several users](https://bendat.github.io/autometa/docs/how-to/ui/write-scenarios-with-several-users).
