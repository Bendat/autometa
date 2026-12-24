---
title: "Assert with ensure"
sidebar_label: "7 Assert with ensure"
description: "Check values with ensure, match a list against matcher values with is, write a matcher of your own, and read a failure and its diff."
slug: /guide/assert-with-ensure
---

# Assert with ensure

By the end of this chapter the café has a matcher called `toBeOnTheMenu`, a scenario uses it through `ensure` and `is`, and you can read what a failed assertion prints.

## ensure

`ensure(value)` is how a step says what it expects. It is on every step's world, and it reads like a sentence: `ensure(menu.status).toBe(200)`, `ensure(menu.data).toHaveLength(3)`. When the expectation does not hold, the step fails with a message that shows what was expected and what was received. A step that makes several assertions stops at the first that fails, unless you ask `ensure` to collect them.

`ensure` has the usual matchers: equality (`toBe`, `toEqual`), size (`toHaveLength`), truthiness, strings, numbers, and `not` to flip any of them. You have used `toBe` and `toHaveLength` already, in chapters 3, 4 and 6. [Assertions](../../reference/api/assertions.md) lists every matcher.

## A matcher of your own

The café knows what is on its menu, and the same question comes up in more than one step: is this a drink we sell? A matcher gives the question a name. `defineMatcher` makes one from a check that returns whether it passed.

```ts title="src/suite.ts" file=examples/cafe-guide/src/suite.ts region=matcher
/** `ensure(name).toBeOnTheMenu()`, and `is.toBeOnTheMenu()` inside `toEqual`. */
const toBeOnTheMenu = defineMatcher({
  check: (actual: string) => ({ pass: isDrink(actual) }),
});
```

Give it to the root with `assertions: { matchers: { toBeOnTheMenu } }` in `defineSuite`, and it is on `ensure` in every step of the tree: `ensure(name).toBeOnTheMenu()`. A matcher declared on a node is seen by that node and the nodes below it, the same rule as a step.

## A matcher as a value

`is` holds the same matchers as values, for the expected side of a comparison. Where `ensure(x).toEqual(y)` asks whether two values are equal, `y` can contain `is.toBeOnTheMenu()` to say "anything the café sells goes here".

```gherkin title="src/features/matching.feature" file=examples/cafe-guide/src/features/matching.feature
Feature: The menu matches what the café sells

  Scenario: Every drink on the menu is one the café sells
    Then every drink on the café's menu is one it sells
```

```ts title="src/steps/matching.steps.ts" file=examples/cafe-guide/src/steps/matching.steps.ts region=menu-matcher-step
// `is.toBeOnTheMenu()` is the matcher as a value: each item of the list must match it.
Then("every drink on the café's menu is one it sells", async ({ http, ensure, is }) => {
  const menu = await http.route("menu").returns<{ drink: string; price: number }[]>().get();
  ensure(menu.data.map(({ drink }) => drink)).toEqual([is.toBeOnTheMenu(), is.toBeOnTheMenu(), is.toBeOnTheMenu()]);
});
```

The step calls the café, takes the name of each drink on the menu and compares the list with three matcher values. It reads the way the sentence in the feature does, and the matcher is the single place that says what "on the menu" means.

Declare `is` and `http` in the step's world, as the block does, and put the step in `src/steps/matching.steps.ts`. Remember to import `Then` from `../suite`.

## Run it

```bash
pnpm exec autometa run --standalone src/features/matching.feature
```

```text title="Output" output=run-matching
Feature: The menu matches what the café sells
  ✓ Scenario: Every drink on the menu is one the café sells (5 ms)
Environment: default | Total: 1 | Passed: 1 | Duration: 300 ms
```

## Read a failure

An assertion that fails is the most useful thing a suite prints, so it is worth reading once while nothing is wrong. Add a feature that asks for one drink too many.

```gherkin title="src/features/five-drinks.feature" file=examples/cafe-guide/integration/drafts/five-drinks.feature
Feature: The published menu, with a count that does not add up

  Scenario: The café publishes its menu
    Then the café's menu lists 4 drinks
```

```bash
pnpm exec autometa run --standalone src/features/five-drinks.feature
```

```text title="Output" output=run-five-drinks
Feature: The published menu, with a count that does not add up
  ✗ Scenario: The café publishes its menu (5 ms)
    ✗ Then the café's menu lists 4 drinks  src/features/five-drinks.feature:4
        attached GET /menu 200 (text/plain, 389 B)

        EnsureError: ensure(received).toHaveLength(expected)
        Length does not match expectation

        Expected: 4
        Received: 3

        src/steps/menu.steps.ts:42:21
          40 |   const menu = await http.route("menu").returns<{ drink: string; price: number }[]>().get();
          41 |   ensure(menu.status).toBe(200);
        > 42 |   ensure(menu.data).toHaveLength(count);
             |                     ^
          43 | });
        16 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
Environment: default | Total: 1 | Failed: 1 | Duration: 300 ms
```

From the top: the scenario and the step that failed, with the line of the feature it is on. The `attached` line is the call the step made, which the report holds in full (chapter 6). Then the assertion: which one failed, what it expected and what it received. Last, the line of your step that asked, with the lines around it and a caret under the call that failed. The frames of Autometa's own code are hidden, and the line says how many. Delete the feature when you have read it.

## What you have now

- `ensure` and its matchers, and what a failure prints.
- A matcher of your own, declared once on the root, available as `ensure(...)` and as `is`.
- The files `src/features/matching.feature` and `src/steps/matching.steps.ts`.

## Next

[Share values between steps: state](./share-values-with-state.md) keeps the response of an order so that a later step can check it.
