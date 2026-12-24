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

The HTTP steps list their checks too, one row for the status, each header and the body, naming the response they read: *status of the order*, *header "content-type" of the response*, *body of the order*. A row holds the expected and received values with the client's [mask rules](../http-and-apis/mask-secrets.md) applied, so a masked field shows `‹masked›`, and the row is marked `masked`. A `check` of your own in a mapping records its assertions with no values.

## Name a row

A row starts with the assertion's label, and says `value` when it has none. Name the subject with `.as`, or pass the same name as the `label` option:

```ts file=none reason="a variation on the step above"
ensure(state.order.status).as("the order's status").toBe(201); // the order's status is 201
ensure(state.order.status, { label: "status" }).toBe(201);     // status is 201
```

`.as` and `label` are one thing: the name is in the row and in the failure message. Put `.as` before `resolves`; `ensure.eventually` takes `label`.

A [domain matcher](domain-matchers.md) can name its own subject, so that nobody has to:

```ts file=none reason="a sketch of the shape"
export const toHaveOutcome = defineMatcher({
  subject: "the repair job",
  check: (actual: RepairJob, expected: string) => ({ pass: actual.outcome === expected }),
});

ensure(job).toHaveOutcome("applied");                    // the repair job has outcome 'applied'
ensure(second).as("the second job").toHaveOutcome("applied"); // the second job has outcome 'applied'
```

## What a row holds

A passing row holds the matcher, the label, where it is written and what was expected, not the value that passed. A comparison also keeps what it compared, closed under **compared**, up to 2 KB: what the matcher read, so `toHaveLength` keeps the length and `toHaveProperty` the property, not the whole value; a table matcher keeps its columns, row count and the rows it compared, cut to the table's columns. A failing row holds the message and the expected and actual values. Declared secrets are masked in all of it.

[What is recorded](../../reference/api/assertions.md#what-is-recorded) has the full list.
