---
title: "Steps and the world"
sidebar_label: "4 Steps and the world"
description: "What a step receives, how to read a data table and a doc string, how to log and attach, and how a step ends a scenario as pending."
slug: /guide/steps-and-the-world
---

# Steps and the world

By the end of this chapter the café has a price board that a step reads as a table, a chalkboard it reads as a doc string, and a payment scenario that ends as pending because the step behind it is not ready.

## What a step receives

Every step function is called with the values its phrase matched, in the order they appear, and then the **world**. You met this in chapter 3: `"{drink} costs {int}"` receives a `Drink`, a number and the world, in that order. The world is what the scenario has to hand. The members you use first are:

- `ensure(value)` makes an assertion. Chapter 9 is about it.
- `log(text)` writes a line against the step. It is kept in the report, and the terminal shows it under the step when the scenario does not pass.
- `attach(name, data)` attaches text, bytes or JSON to the step. A name that ends in `.json` or `.png` gives the attachment its media type.
- `skip(reason)` ends the scenario as pending.
- `table` and `docString` hold the data a step declared it reads.

Later chapters add `env`, `state`, `app` and `http` to this list, as the root declares them. [What a step's world holds](../../reference/api/suite-tree-api.md#the-world) lists every member.

## A data table

A table under a step is data the step reads. A step has to say so: it declares the table in its options, and Autometa checks it against the feature before the step runs.

```gherkin title="src/features/board.feature" file=examples/cafe-guide/src/features/board.feature
Feature: The board

  Scenario: The board shows the prices
    Then the board shows these prices:
      | drink    | price |
      | espresso | 3     |
      | latte    | 4     |

  Scenario: The chalkboard has a special
    Then the chalkboard names one drink we sell:
      """
      Today's special: a cortado and a biscuit
      """
```

The first scenario has a table under its step, and the second a doc string. The table comes first.

`tableOf` declares which columns the step reads and how each cell is matched. It comes from the root, as `Given` does, so `src/suite.ts` exports `tableOf` and `docStringOf` too.

```ts title="src/suite.ts" file=examples/cafe-guide/integration/stages/tables-and-doc-strings/src/suite.ts
import { defineParameterType, defineSuite } from "@autometa/autometa";
import { DRINKS, isDrink, type Drink } from "./menu";

/** `{drink}` in a step's text: one of the drinks the café sells, handed to the step as a `Drink`. */
const drink = defineParameterType({
  name: "drink",
  regexp: new RegExp(DRINKS.join("|")),
  transformer: (text: string): Drink => {
    if (!isDrink(text)) throw new Error(`"${text}" is not on the menu`);
    return text;
  },
});

/**
 * The root of the tree. Every group and module below it sees these steps, hooks, parameter types and matchers.
 * `defineSuite` returns the node, and the functions that declare on it.
 */
export const root = defineSuite({
  parameterTypes: [drink],
});

export const { Given, Then, tableOf, docStringOf } = root;
```

```ts title="src/steps/menu.steps.ts" file=examples/cafe-guide/src/steps/menu.steps.ts region=table-step
// A step declares the table it reads. Each cell is matched like step text, so `price` is a
// number and `drink` a `Drink`.
Then("the board shows these prices:", { table: tableOf({ drink: "drink", price: "int" }) }, ({ table, attach, ensure }) => {
  // The rows go into the report with the step. A name ending in `.json` sets the media type.
  attach("the board.json", table.hashes());
  for (const { drink, price } of table.hashes()) {
    ensure(PRICES[drink]).toBe(price);
  }
});
```

Each cell is matched with the same types as step text: the `price` column is read as `{int}` and the `drink` column as `{drink}`, so `hashes()` gives rows typed `{ drink: Drink; price: number }`. A cell that does not match its type fails the step.

## A doc string

A doc string is a block of text under a step, between triple quotes. A step declares it in the same way.

```ts title="src/steps/menu.steps.ts" file=examples/cafe-guide/src/steps/menu.steps.ts region=doc-string-step
// A doc string is declared the same way. `content` is the text as written.
Then("the chalkboard names one drink we sell:", { docString: docStringOf() }, ({ docString, ensure }) => {
  const named = DRINKS.filter((drink) => docString.content.includes(drink));
  ensure(named).toHaveLength(1);
});
```

`content` is the text as it was written. The feature says what is chalked up in the café's words, and the step checks that exactly one drink the café sells is named in it. A doc string that opens with a type after the quotes, such as `"""json`, carries it in `contentType`, and [`docStringOf.json(schema)`](../../reference/api/data-tables.md) parses and checks one.

<details>
<summary><code>src/steps/menu.steps.ts</code> at the end of this chapter</summary>

```ts title="src/steps/menu.steps.ts" file=examples/cafe-guide/integration/stages/tables-and-doc-strings/src/steps/menu.steps.ts
import { DRINKS, PRICES } from "../menu";
import { Given, Then, docStringOf, tableOf } from "../suite";

// `{drink}` arrives as a `Drink`, `{int}` as a number, and the world comes last.
Given("the café sells {drink}", (name, { log }) => {
  log(`selling ${name} at ${PRICES[name]}`);
});

Then("{drink} costs {int}", (name, price: number, { ensure }) => {
  ensure(PRICES[name]).toBe(price);
});

// A step declares the table it reads. Each cell is matched like step text, so `price` is a
// number and `drink` a `Drink`.
Then("the board shows these prices:", { table: tableOf({ drink: "drink", price: "int" }) }, ({ table, attach, ensure }) => {
  // The rows go into the report with the step. A name ending in `.json` sets the media type.
  attach("the board.json", table.hashes());
  for (const { drink, price } of table.hashes()) {
    ensure(PRICES[drink]).toBe(price);
  }
});

// A doc string is declared the same way. `content` is the text as written.
Then("the chalkboard names one drink we sell:", { docString: docStringOf() }, ({ docString, ensure }) => {
  const named = DRINKS.filter((drink) => docString.content.includes(drink));
  ensure(named).toHaveLength(1);
});
```

</details>

## Pending: a step that is not ready

A scenario can be written for a feature that does not exist yet. The step ends it as pending, with its reason, and the scenario is reported with that reason and never counted as passed or failed.

```gherkin title="src/features/payment.feature" file=examples/cafe-guide/src/features/payment.feature
Feature: Payment

  Scenario: Paying with a gift card
    Given a gift card is presented
```

```ts title="src/steps/payment.steps.ts" file=examples/cafe-guide/src/steps/payment.steps.ts
import { Given } from "../suite";

// A step can end its scenario as pending: it is reported with its reason, and it is never failed or passed.
Given("a gift card is presented", ({ skip }) => {
  skip("the café does not take gift cards yet");
});
```

`skip` never returns: the step ends where it is called, and the steps after it do not run.

## Run it

```bash
pnpm exec autometa run --standalone src/features/board.feature src/features/payment.feature
```

```text title="Output" output=run-board
Feature: The board
  ✓ Scenario: The board shows the prices (5 ms)
  ✓ Scenario: The chalkboard has a special (5 ms)
Feature: Payment
  ◌ Scenario: Paying with a gift card (pending: the café does not take gift cards yet) (5 ms)
    ○ Given a gift card is presented
Environment: default | Total: 3 | Passed: 2 | Pending: 1 | Duration: 300 ms
```

`◌` marks the pending scenario, with its reason. The step that called `skip` is listed under it with `○`. A run with a pending scenario still exits with success: pending is a statement that work is waiting, and a failing run is for a scenario that is wrong. [Statuses and outcomes](../../reference/technical/statuses.md) lists every outcome a scenario can have.

## What you have now

- Steps that read a typed table and a doc string.
- `log`, `attach` and `skip` from the world.
- A pending scenario that is reported, with its reason, and never mistaken for a pass.
- The files `src/features/board.feature`, `src/features/payment.feature` and `src/steps/payment.steps.ts`, more steps in `src/steps/menu.steps.ts`, and two more exports in `src/suite.ts`.

## Next

[Configuration and environment](../part-2/configuration-and-environment.md) starts part 2: where the café's name and keys come from.
