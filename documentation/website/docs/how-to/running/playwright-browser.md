---
title: "Use the browser and request fixtures"
sidebar_label: "Playwright fixtures"
description: "Use Playwright's page, context, request and browserName in a scenario's steps and hooks."
slug: /how-to/running/playwright-browser
---

# Use the browser and request fixtures

On Playwright, a scenario's world has the test's own `page`, `context`, `request` and `browserName`, under Playwright's names.

## Before you start

A suite that [runs on Playwright](./playwright.md).

## Declare which scenarios need a browser

Say which scenarios need a browser, and import the types once:

```ts title="src/suite.ts" file=none reason="the smallest form; the example's suite declares much more"
import { defineSuite } from "@autometa/autometa";
// The types of `page`, `context`, `request` and `browserName` on a scenario's world.
import "@autometa/playwright-loader/world";

export const root = defineSuite({});
export const { Given, When, Then } = root;
```

```ts title="src/groups/board/node.ts" file=none reason="a group only a browser can run"
import { root } from "../../suite";

// Every scenario of this group, and of the modules below it, is given a page.
export const board = root.group("board", { playwright: ["page"] });
export const { When, Then, After } = board;
```

```ts title="src/groups/board/board.steps.ts" file=none reason="a group only a browser can run"
import { After, Then, When } from "./node";

// An arrow handler takes the world after the expression's parameters.
When("the board lists the {word} at {int}", async (drink: string, price: number, { page }) => {
  await page.setContent(`<h1>Today</h1><p>${drink} ${price}</p>`);
});

// A `function` handler has the same world as `this`.
Then("the board reads {string}", async function (line: string) {
  await this.page.getByText(line).waitFor();
});

// So does a scenario's hook.
After(async ({ page, ensure }) => {
  ensure(await page.getByRole("heading").textContent()).toBe("Today");
});
```

`request` and `browserName` are there for every scenario on Playwright and need no declaration, so a scenario that only calls an API starts no browser:

```ts title="src/groups/orders/orders.steps.ts" file=none reason="a group only a browser can run"
When("the menu is asked for", async ({ request, ensure }) => {
  const response = await request.get("/menu"); // `baseURL` and headers come from `use` in playwright.config.ts
  ensure(response.ok()).toBe(true);
});
```

`page` and `context` are declared on `defineSuite`, a group or a module: `playwright: ["page"]` gives both (a page is made in a context), and `playwright: ["context"]` gives the context without a page, for a step that opens its own. A node's scenarios get what it and every node above it declare. Playwright reads which fixtures a test asks for before it runs it, which is why a step cannot ask for one as it goes: a scenario that reads an undeclared one fails with [AM2538](../../reference/technical/error-codes.md#am2538), which names the node and the line to add. It is the node of the scenario's feature that counts, wherever the step or hook is written, so put a hook that reads `page` on a node that declares it. Declaring it on the root launches a browser for every scenario.

- **They are the test's own.** `use` in `playwright.config.ts` (projects, `baseURL`, `storageState`, `screenshot`, `video`, `trace`) applies to them, and what a step does with them is shown inside that step in Playwright's report.
- **Who has them.** Steps, scenario hooks (`Before`, `After`, `BeforeStep`, `AfterStep`) and scenario-scoped fixtures. Hooks and fixtures of a wider scope (feature, worker, run) do not: a page belongs to one test.
- **Retries.** Autometa's own retries run inside one Playwright test, so a retried scenario keeps the page and context of the first attempt. Playwright's `retries` starts a new test, with new ones.
- **Other runners.** The declaration is accepted and ignored, and reading any of the four fails with [AM2539](../../reference/technical/error-codes.md#am2539). Skip such a node with [`requires`](../../reference/api/suite-tree-api.md#requires), as the [suite tree example](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe/src/groups/web) does.
- **Types.** The import adds the four to every world of the TypeScript program that includes it, whether or not a node declares them. Give a suite that also runs on another runner a `tsconfig.json` of its own, so its worlds do not offer them.
- **Names.** `page`, `context`, `request` and `browserName` cannot be fixture names, on any runner ([AM2511](../../reference/technical/error-codes.md#am2511)).

## Related

- [Run on Playwright](./playwright.md)
- [`requires`](../../reference/api/suite-tree-api.md#requires): skip a node on the other hosts.
