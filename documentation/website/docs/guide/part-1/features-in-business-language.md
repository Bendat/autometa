---
title: "Write features in business language"
sidebar_label: "3 Write features in business language"
description: "Write a feature that states behaviour, match its phrases with Cucumber expressions, and declare a parameter type of your own."
slug: /guide/features-in-business-language
---

# Write features in business language

By the end of this chapter the menu is tested with a Scenario Outline, and `{drink}` is a parameter type that turns the word in a phrase into a value your step can use.

## State behaviour, not mechanism

A feature is a record of what the business wants, written so the business can read it. A step's phrase says what happens in the café's terms: "the café sells latte", "latte costs 4". It does not say which route is called, which status comes back or what the JSON looks like. Those details belong to the step's code, where one change fixes every scenario that uses them.

A **Scenario Outline** runs one scenario once for each row of its examples table. The menu is a good fit, because the same two lines hold for every drink.

```gherkin title="src/features/menu.feature" file=examples/cafe-guide/src/features/menu.feature
Feature: The menu

  Scenario Outline: A drink is priced
    Given the café sells <drink>
    Then <drink> costs <price>

    Examples:
      | drink    | price |
      | espresso | 3     |
      | latte    | 4     |
      | cortado  | 4     |
```

Autometa replaces `<drink>` and `<price>` with the text of each row before it looks for a step, so the steps see "the café sells espresso" and "espresso costs 3".

## Match phrases with Cucumber expressions

A step's phrase is a Cucumber expression: ordinary text, with `{...}` holes that match a part of the phrase and hand it to the function as an argument. Autometa has the usual built-in types: `{int}`, `{float}`, `{word}` and `{string}`.

```ts title="src/steps/menu.steps.ts" file=examples/cafe-guide/integration/stages/parameter-types/src/steps/menu.steps.ts
import { PRICES } from "../menu";
import { Given, Then } from "../suite";

// `{drink}` arrives as a `Drink`, `{int}` as a number, and the world comes last.
Given("the café sells {drink}", (name, { log }) => {
  log(`selling ${name} at ${PRICES[name]}`);
});

Then("{drink} costs {int}", (name, price: number, { ensure }) => {
  ensure(PRICES[name]).toBe(price);
});
```

The function receives one argument for each hole, in order, and the world after them. `{int}` becomes a `number`. `{drink}` is not built in, so it needs a definition.

## Declare a parameter type

`defineParameterType` says what a hole matches and what it becomes. `{drink}` matches the name of a drink the café sells, and becomes a `Drink`, which TypeScript knows to be one of three strings.

```ts title="src/suite.ts" file=examples/cafe-guide/integration/stages/parameter-types/src/suite.ts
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

export const { Given, Then } = root;
```

It reads the menu, so a drink added to `src/menu.ts` is a drink the phrase matches. The type is given to the root with `parameterTypes`. A parameter type declared on a node is seen by that node's steps and by every node below it. The root also exports `Then` beside `Given`, for the steps file to import.

## Run it

```bash
pnpm exec autometa run --standalone src/features/menu.feature
```

```text title="Output" output=run-menu
Feature: The menu
  Scenario Outline: A drink is priced
    ✓ Example: A drink is priced [drink: espresso · price: 3] (5 ms)
    ✓ Example: A drink is priced [drink: latte · price: 4] (5 ms)
    ✓ Example: A drink is priced [drink: cortado · price: 4] (5 ms)
Environment: default | Total: 3 | Passed: 3 | Duration: 300 ms
```

Each row is its own line, named for the values it ran with. A phrase that does not match any step fails like the one in chapter 2, and a drink that is not on the menu fails with the message the transformer throws.

## What you have now

- A feature that a café owner could read, and a Scenario Outline that covers three drinks.
- Two steps that use `{drink}` and `{int}`.
- A parameter type declared once, on the root, from the menu.

## Next

[Steps and the world](./steps-and-the-world.md) adds a data table, a doc string and a pending step.
