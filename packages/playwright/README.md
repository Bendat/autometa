# @autometa/playwright

Autometa's UI layer for Playwright. `@autometa/playwright/ui` declares where things are on a page as typed values,
locators, components, pages and lists, and resolves them in a Playwright page.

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

See [Describe pages with components](https://bendat.github.io/autometa/docs/how-to/ui/describe-pages-with-components).
