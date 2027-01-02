---
title: "Write scenarios with several users"
sidebar_label: "Several users"
description: "Give each person in a scenario a role and a browser of their own, signed in once per worker, with {participant} in the steps."
slug: /how-to/ui/write-scenarios-with-several-users
---

# Write scenarios with several users

This page shows how to write a scenario where two people use the site at once, each in a browser of their own: Johnny orders a drink on the café's site, and Sara, a barista, calls it from the order board on a tablet. Each person is a **participant**: a name, a role, and a Playwright browser context with the role's sign-in, device and options.

## Before you start

A suite that [runs on Playwright](../running/playwright.md), with its pages described as [components and pages](./describe-pages-with-components.md), and the UI package beside the host package:

```bash
pnpm add -D @autometa/playwright
```

The examples use these pages:

```ts title="src/ui/cafe.ts" file=none reason="the pages the examples on this page use"
import { button, by, component, input, list, page, text } from "@autometa/playwright/ui";

export const SignInPage = page("sign-in", "/sign-in", {
  email: input(by.label("Email")),
  password: input(by.label("Password")),
  submit: button(by.role("button", { name: "Sign in" })),
});
export const MenuPage = page("menu", "/menu", {
  drink: input(by.label("Drink")),
  order: button(by.role("button", { name: "Order to collect" })),
});
export const OrderPage = page("order", "/orders/:number", { number: text(by.testId("order-number")), status: text(by.role("status")) });
export const Ticket = component("ticket", { drink: text(by.testId("ticket-drink")), ready: button(by.role("button", { name: "Ready" })) });
export const OrderBoard = page("order board", "/board", { tickets: list(Ticket, by.role("listitem")) });
```

## 1. Declare the roles

`defineRoles` declares the roles your scenarios' people can have. It returns two parameter types typed by them: `{participant}`, a person's name in the step text, and `{role}`, one of the role names.

```ts title="src/roles.ts" file=none reason="the café's roles"
import { defineRoles } from "@autometa/playwright/ui";

export const cafeRoles = defineRoles("customer", "barista");
```

`{participant}` matches "I" or a capitalised word, such as "Johnny". `{role}` matches the role names, and a step receives it typed as `"customer" | "barista"`.

## 2. Say how each role signs in

A role's saved sign-in is an action: a name, and what the person does. Write it once, and pass it the values it needs.

```ts title="src/ui/sign-in.ts" file=none reason="the sign-in action the roles use"
import { act } from "@autometa/playwright/ui";
import { SignInPage } from "./cafe";

export const signInAs = (email: string, password: string) =>
  act("sign in", async (me) => {
    await me.page.goto(SignInPage.path);
    const form = me.on(SignInPage);
    await form.email.fill(email);
    await form.password.fill(password);
    await form.submit.click();
    await me.page.waitForURL((url) => url.pathname !== SignInPage.path);
  });
```

The action runs the first time a worker needs the role, in a fresh browser context, as a step of its own inside the Gherkin step that needed it (`customer › sign in` in Playwright's report). The context's cookies and storage are then kept, and every participant of the role in that worker starts with them, signed in. The report shows the action's name, never what it was given. A failed sign-in fails that step with [`AM3706`](../../reference/technical/error-codes.md#am3706), naming the role, and the next scenario that needs the role tries again.

A role can instead take a file that a Playwright setup project wrote, as Playwright's own authentication guide does: `signIn: ".auth/barista.json"`.

## 3. Declare the participants fixture

On the node whose scenarios have participants, list both parameter types, ask Playwright for its `context`, and declare the `participants` fixture under that name. Every role must be configured, even as `{}`.

```ts title="src/groups/shop/node.ts" file=none reason="the shop group, with its participants"
import { defineEnv, defineSuite, e } from "@autometa/autometa";
import "@autometa/playwright-loader/world";
import { participants } from "@autometa/playwright/ui";
import { cafeRoles } from "../../roles";
import { signInAs } from "../../ui/sign-in";

const cafeEnv = defineEnv({
  SHOP_URL: e.url(), STAFF_URL: e.url(),
  CUSTOMER_EMAIL: e.string(), CUSTOMER_PASSWORD: e.string().secret(),
  BARISTA_EMAIL: e.string(), BARISTA_PASSWORD: e.string().secret(),
});

export const shop = defineSuite({
  env: cafeEnv,
  // The participants' contexts are made from the browser of Playwright's own context.
  playwright: ["context"],
  parameterTypes: [cafeRoles.participant, cafeRoles.role],
  fixtures() {
    return {
      // A function of the world, so `env` is typed here.
      participants: participants(cafeRoles, ({ env }) => ({
        roles: {
          customer: { baseURL: env.SHOP_URL, signIn: signInAs(env.CUSTOMER_EMAIL, env.CUSTOMER_PASSWORD) },
          barista: { baseURL: env.STAFF_URL, signIn: signInAs(env.BARISTA_EMAIL, env.BARISTA_PASSWORD), device: "iPad (gen 7) landscape" },
        },
      })),
    };
  },
});
export const { Given, When, Then } = shop;
```

`device` names one of Playwright's devices, and a name it does not describe is a type error; a custom device goes in the role's `context`, with any other option of `browser.newContext`. The fixture lasts one scenario, and closes every context it opened when the scenario ends.

## 4. Bind the people in a step

Who is who is said in the Gherkin, by a step your suite writes:

```ts title="src/groups/shop/people.steps.ts" file=none reason="the binding steps"
import { Given } from "./node";

// "Johnny" is a customer for this scenario only.
Given("{word} is a {role}", (name, role, { participants }) => participants.bind(name, role));
// "I" is a name like any other.
Given("I am a {role}", (role, { participants }) => participants.bind("I", role));
```

A binding lasts one scenario. A suite that reuses the same names everywhere can list them once instead, as `personas: { Johnny: "customer", Sara: "barista" }` in the fixture's options.

## 5. Use `{participant}` in steps

A step that takes `{participant}` receives that scenario's participant, their browser open. It is opened the first time a step names them. `page` is their current page, `context` their Playwright context, and `on(declaration)` binds a page or component in their browser.

```gherkin title="src/groups/shop/order-ahead.feature" file=none reason="the café's two-person feature"
Feature: Order ahead and collect

  Scenario: A barista calls the order a customer placed
    Given Johnny is a customer
    And Sara is a barista
    When Johnny orders a latte to collect
    And Sara marks Johnny's order as ready
    Then Johnny sees their order is ready to collect
```

```ts title="src/groups/shop/order-ahead.steps.ts" file=none reason="steps with two participants"
import { MenuPage, OrderBoard, OrderPage } from "../../ui/cafe";
import { Then, When } from "./node";

When("{participant} orders a(n) {word} to collect", async (customer, drink, { state }) => {
  await customer.page.goto(MenuPage.path);
  await customer.on(MenuPage).drink.fill(drink);
  await customer.on(MenuPage).order.click();
  await customer.page.waitForURL(/\/orders\//);
  state.order = await customer.on(OrderPage).number.text();
});

// Two participants in one step, each in their own browser.
When("{participant} marks {participant}'s order as ready", async (barista, _customer, { state }) => {
  await barista.page.goto(OrderBoard.path);
  await barista.on(OrderBoard).tickets.named(state.order).ready.click();
});

Then("{participant} sees their order is ready to collect", async (customer, { state, ensure }) => {
  await customer.page.goto(`/orders/${state.order}`);
  ensure(await customer.on(OrderPage).status.text()).toBe("Ready to collect");
});
```

The steps keep the order number in a [state slot](../../guide/part-2/share-values-with-state.md) (`state: { order: slot<string>() }` on the node). A step that names someone nobody bound fails with [`AM3705`](../../reference/technical/error-codes.md#am3705), listing the names that are bound.

## 6. A suite with one user

Where a scenario has one person, steps need not name them: `participants.default` is Playwright's own `page` and `context`, so Playwright's trace, screenshots and video cover it as they cover any test. Give it a name and a role for the report, and declare `playwright: ["page"]`:

```ts title="src/groups/visit/node.ts" file=none reason="the default participant"
participants: participants(cafeRoles, {
  roles: { customer: {}, barista: {} },
  default: { name: "a visitor", role: "customer" },
}),
```

```ts title="src/groups/visit/visit.steps.ts" file=none reason="a step with the default participant"
When("the menu is opened", async ({ participants }) => {
  await participants.default.page.goto(MenuPage.path);
});
```

The project's `use` options apply to the default participant, not the role's: it is Playwright's own context. A step that takes `{participant}` and names the default participant's name gets it too, unless a step has bound that name.

## What the report and Playwright show

- Each participant's browser opening is a `browser` activity record on the step that first named them, with their name, role, browser and device, and each role's sign-in is another, with the action's name (see [browser activities](../../reference/technical/messages.md#browser-activities)).
- A role's sign-in is a step of its own in Playwright's report and trace.
- Where the Playwright project records video (`use.video`), each participant's context records its own, and the video is attached to the test as `video: Johnny`, `video: Sara`. With a `retain-` mode, the videos are kept whether the scenario passed or failed.
- Playwright's trace (`use.trace`) has every participant's context in the test's one trace. A trace holds what was typed, secrets included: keep traces as private as the secrets.

## Check it worked

Run the suite as you run any Playwright suite:

```bash
pnpm exec playwright test
```

A scenario where two people act passes with each person signed in as themselves: their contexts share no cookies. Playwright's report shows `customer › sign in` once in a worker, under the first step that named a customer.

## Related

- [`@autometa/playwright/ui` reference](../../reference/api/playwright-ui.md#roles-and-participants)
- [Describe pages with components](./describe-pages-with-components.md)
- [Use the browser and request fixtures](../running/playwright-browser.md)
