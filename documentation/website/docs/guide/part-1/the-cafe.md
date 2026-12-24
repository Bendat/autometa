---
title: "The café, and what you will build"
sidebar_label: "1 The café, and what you will build"
description: "The café API the guide tests, the finished project it builds towards, and what a run of it looks like."
slug: /guide/the-cafe
---

# The café, and what you will build

This chapter introduces the café API that every later chapter tests, shows the finished project, and runs it once so you know what a run looks like. You write nothing yet.

## The café you will test

The guide tests a small café. It has two services, and both run inside the test process, on ports the operating system picks, so you need no network and nothing running beforehand.

- The **café service** has a menu, takes orders and keeps them. A call must carry an `api-key` header. The café sells espresso, latte and cortado, and a decaf is sold out.
- The **loyalty service** keeps a stamp card for each regular customer, behind a key of its own.

The menu is written once, and the parameter type, the matcher and the API all read it.

```ts title="src/menu.ts" file=examples/cafe-guide/src/menu.ts
/** What the café sells, and for how much. The menu is written once: the parameter type, the matcher and the API all read it. */
export const PRICES = { espresso: 3, latte: 4, cortado: 4 } as const;

export type Drink = keyof typeof PRICES;

export const DRINKS = Object.keys(PRICES) as readonly Drink[];

export const isDrink = (text: string): text is Drink => text in PRICES;
```

The services are in [`src/cafe-api/server.ts`](https://github.com/Bendat/autometa/blob/main/examples/cafe-guide/src/cafe-api/server.ts) of the example. Copy that file and `src/menu.ts` into your project: the guide tests the café and does not build it, so it never shows the server's code again.

## The finished project

The project is `examples/cafe-guide` in the Autometa repository. Every code block in this guide is a part of one of its files, and a check fails when a page and its file differ, so what you read here is what runs.

```text title="The finished project" output=tree
cafe/
├── .github/
│   └── workflows/
│       └── features.yml
├── src/
│   ├── cafe-api/
│   │   └── server.ts
│   ├── features/
│   │   ├── loyalty/
│   │   │   ├── loyalty.feature
│   │   │   └── waking.feature
│   │   ├── orders/
│   │   │   ├── counter/
│   │   │   │   └── counter.feature
│   │   │   ├── takeaway/
│   │   │   │   └── takeaway.feature
│   │   │   ├── customers.feature
│   │   │   └── orders.feature
│   │   ├── board.feature
│   │   ├── collecting.feature
│   │   ├── environment.feature
│   │   ├── matching.feature
│   │   ├── menu.feature
│   │   ├── opening.feature
│   │   ├── ordering.feature
│   │   ├── payment.feature
│   │   ├── published-menu.feature
│   │   ├── tabs.feature
│   │   └── vouchers.feature
│   ├── glue/
│   │   ├── loyalty/
│   │   │   ├── loyalty.steps.ts
│   │   │   └── node.ts
│   │   └── orders/
│   │       ├── counter/
│   │       │   ├── counter.pack.ts
│   │       │   └── node.ts
│   │       ├── takeaway/
│   │       │   ├── node.ts
│   │       │   └── takeaway.steps.ts
│   │       ├── node.ts
│   │       └── orders.steps.ts
│   ├── lib/
│   │   ├── loyalty/
│   │   │   └── loyalty-cards.ts
│   │   └── tab.ts
│   ├── steps/
│   │   ├── hooks.steps.ts
│   │   ├── matching.steps.ts
│   │   ├── menu.steps.ts
│   │   ├── opening.steps.ts
│   │   ├── ordering.steps.ts
│   │   ├── payment.steps.ts
│   │   ├── tab.steps.ts
│   │   └── vouchers.steps.ts
│   ├── features.spec.ts
│   ├── menu.ts
│   └── suite.ts
├── .env
├── .env.ci
├── autometa.config.ts
├── autometa.quarantine.json
├── jest.config.cjs
├── openapi.json
├── package.json
├── playwright.config.ts
├── README.md
├── ts-transform.cjs
├── tsconfig.json
└── vitest.config.ts
```

You do not write all of it at once. Each chapter adds files, or adds to files, and never rewrites what an earlier chapter wrote. Chapter 2 adds the first feature, its step and the config. Chapter 16 adds the files of the other hosts, and chapter 17 the CI workflow.

## Run it

Clone the repository, install and build it once, and run the café from its folder.

```bash
pnpm install
pnpm build
cd examples/cafe-guide
pnpm exec autometa run --standalone
```

```text title="Output" output=run-standalone
Feature: The board
  ✓ Scenario: The board shows the prices (5 ms)
  ✓ Scenario: The chalkboard has a special (5 ms)
Feature: Collecting an order
  ✓ Scenario: A customer collects what they ordered (5 ms)
  ✓ Scenario: Each scenario starts with nothing ordered (5 ms)
Feature: The café's environment
  ✓ Scenario: The café is called what the environment says (5 ms)
Feature: Loyalty cards
  ✓ Scenario: A customer's card shows her stamps (5 ms)
Feature: A slow loyalty service
  ✓ Scenario: The loyalty service is slow to wake (flaky: passed on attempt 2 of 3) (5 ms)
    attempt 1 failed: expect(received).toHaveStatus(200)
Feature: The menu matches what the café sells
  ✓ Scenario: Every drink on the menu is one the café sells (5 ms)
  ✓ Scenario: An order for a drink on the menu is queued (5 ms)
Feature: The menu
  Scenario Outline: A drink is priced
    ✓ Example: A drink is priced [drink: espresso · price: 3] (5 ms)
    ✓ Example: A drink is priced [drink: latte · price: 4] (5 ms)
    ✓ Example: A drink is priced [drink: cortado · price: 4] (5 ms)
Feature: Opening the café
  ✓ Scenario: The café opens (5 ms)
Feature: Ordering a drink
  ✓ Scenario: A customer orders a latte (5 ms)
Feature: Orders at the counter
  ✓ Scenario: An order is taken at the counter (5 ms)
  ✓ Scenario: A sold-out drink is refused (5 ms)
  ✓ Scenario: An order is looked up at the counter (5 ms)
Feature: Walk-ins and regulars
  ✓ Scenario: A walk-in customer orders a cortado (5 ms)
  ✓ Scenario: A regular's order carries their name (5 ms)
Feature: Orders for a customer
  ✓ Scenario: A customer orders two lattes (5 ms)
Feature: Takeaway orders
  ✓ Scenario: A takeaway cup names the customer and the drink (5 ms)
Feature: Payment
  ◌ Scenario: Paying with a gift card (pending: the café does not take gift cards yet) (5 ms)
    ✓ Before
        starting "Paying with a gift card"
    ○ Given a gift card is presented
    ✓ After
        pending: "Paying with a gift card"
Feature: The published menu
  ✓ Scenario: The café publishes its menu (5 ms)
Feature: The tab
  ✓ Scenario: A customer puts a drink on the tab (5 ms)
  ✓ Scenario: Each scenario starts with an empty tab (5 ms)
Feature: Vouchers
  ◇ Scenario: Paying with a voucher (quarantined: The café does not accept vouchers: it answers 501, payments-team, since 2026-12-14) (5 ms)
    attempt 1 failed: expect(received).toHaveStatus(201)
    attempt 2 failed: expect(received).toHaveStatus(201)
    ✓ Before
        starting "Paying with a voucher"
    ✓ When a customer orders a latte and pays with a voucher
        attached POST /orders 501 (text/plain, 389 B)
    ✗ Then the café accepts the order  src/features/vouchers.feature:6
        EnsureError: expect(received).toHaveStatus(201)
        Expected response status to be 201

        Expected: '201'
        Received: 501

        src/steps/ordering.steps.ts:16:23
          14 | // #region order-then
          15 | Then("the café accepts the order", ({ state, ensure }) => {
        > 16 |   ensure(state.order).toHaveStatus(201);
             |                       ^
          17 | });
        2 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
    ✓ After
        failed: "Paying with a voucher"
Environment: default | Total: 26 | Passed: 24 | Held: 1 | Pending: 1 | Duration: 300 ms
quarantined: 1 held, 0 passing
  ◇ Vouchers › Paying with a voucher (The café does not accept vouchers: it answers 501; payments-team, since 2026-12-14)
```

Each line is a scenario, grouped by the feature it belongs to. A tick is a scenario that passed. A scenario outline shows a line for each row of its examples.

Three scenarios did not pass in the plain sense, and each is there on purpose:

- **Paying with a gift card** is pending. A step ended the scenario and said why, so it is reported and never counted as passed or failed. Chapter 4 writes it.
- **The loyalty service is slow to wake** is flaky. It failed once, passed when it ran again, and says so. Chapter 15 sets that up.
- **Paying with a voucher** is held. It fails, an entry in `autometa.quarantine.json` names an owner and a date, and the run does not fail for it. Chapter 15 covers that too.

The last lines count the outcomes. Nothing here is red, and nothing is hidden.

## What you have now

You know the system under test, the shape of the finished project and what a run prints. Nothing is installed in your own project yet.

## Next

[Install and run a scenario](./install-and-run.md) starts your project: the config, the root, one feature and one step.
