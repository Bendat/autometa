---
title: "See what a step asserted"
sidebar_label: "See what a step asserted"
description: "Read each assertion a step made in the report, passed and failed, and name its rows."
slug: /how-to/assertions/see-what-a-step-asserted
---

# See what a step asserted

Every `ensure` records what it checked on the step or hook it ran in. There is nothing to switch on.

The café guide checks an order in two steps:

```ts title="src/steps/ordering.steps.ts" file=examples/cafe-guide/src/steps/ordering.steps.ts region=order-then
Then("the café accepts the order", ({ state, ensure }) => {
  ensure(state.order.status).toBe(201);
});

Then("the order is for a {drink}", (name, { state, ensure }) => {
  ensure(state.order.data.drink).toBe(name);
  ensure(state.order.data.drink).toBeOnTheMenu();
});
```

Run it with a Messages stream and [build the report](../ci-and-reporting/build-a-report.md):

```sh
pnpm exec autometa run --standalone --format messages:reports/run.ndjson
pnpm exec autometa-report build reports/run.ndjson --out reports/report.html
```

Open the scenario. A step that passed stays closed, with a quiet count under it. Press the count to list its rows:

```text
✓ Then the café accepts the order
    › 1 assertion
✓ And the order is for a latte
    ⌄ 2 assertions
      ✓ value is 'latte'
      ✓ value is on the menu
```

A step that failed opens on its own. Its soft assertions are listed in the order they ran, each with what it got:

```text
✗ Then the bill is right
    ⌄ 2 assertions
      ✗ total is '10.00' (got '9.5')   soft
      ✓ currency is 'GBP'              soft
```

The built-in HTTP status steps list their check too, as *status is 201*.

## Name a row

A row starts with the assertion's label, and says `value` when it has none. Pass a label to say what was checked:

```ts file=none reason="a variation on the step above"
ensure(state.order.status, { label: "status" }).toBe(201); // status is 201
```

## What a row holds

A passing row holds the matcher, the label, where it is written and what was expected, not the value that passed. A comparison also keeps what it compared, closed under **compared**, up to 2 KB; a table matcher keeps its columns and row count. A failing row holds the message and the expected and actual values. Declared secrets are masked in all of it.

[What is recorded](../../reference/api/assertions.md#what-is-recorded) has the full list.
