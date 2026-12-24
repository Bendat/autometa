---
title: "Configuration and environment"
sidebar_label: "5 Configuration and environment"
description: "Declare the values a suite reads from its environment, keep them in .env files, choose a profile, and read them typed in a step."
slug: /guide/configuration-and-environment
---

# Configuration and environment

By the end of this chapter the café's name comes from the environment instead of from a step, the suite has a `ci` profile with its own values, and you know where each value is read from.

## The config and the environment are different things

`autometa.config.ts` says how Autometa runs: where the features and steps are (`roots`), how long a scenario may take, which profiles exist. The **environment** is what the suite under test needs to know: a base URL, a key, a name. The config is the same on every machine. The environment is what changes between your laptop and CI.

Chapter 2 gave the config its `roots`. It can also set a timeout for a scenario, as `test: { timeout: "30s" }` in `default`, and a scenario that runs longer than that fails.

## Declare the variables

`defineEnv` says which variables a node reads, and what each one is. A variable is **required until you say otherwise**, so a missing one is found before a scenario runs on it.

```ts title="src/suite.ts" file=examples/cafe-guide/src/suite.ts region=env
/**
 * What the café reads from its environment. The values come from `.env` (committed, with demo values), then
 * `.env.<profile>`, `.env.local` (never committed) and the process environment.
 */
const cafeEnv = defineEnv({
  CAFE_NAME: e.string().default("The Corner Cafe"),
  // Unset, the scenarios call the café the worker started (see the `cafe` fixture).
  CAFE_URL: e.url().optional(),
  LOYALTY_URL: e.url().optional(),
  // Sent with every call as the `api-key` header. A secret: it is masked wherever the client writes text.
  CAFE_API_KEY: e.string().secret().default("demo-cafe-key-0001"),
  // Optional at the root: only the loyalty group needs the key.
  CAFE_LOYALTY_KEY: e.string().secret().optional(),
});
```

Each `e.` builder says how to read the text of a variable: `e.string()` keeps it, `e.url()` checks that it is a URL, and there are builders for numbers, booleans, durations and lists. Add `.default(value)` for a value to use when nothing sets it, `.optional()` when a step can do without, and `.secret()` when the value must never appear in output. A secret is masked, as `‹CAFE_API_KEY›`, wherever Autometa or the HTTP client writes text.

The declaration is given to the root with `env: cafeEnv`, and `defineEnv` and `e` come from `@autometa/autometa`. `CAFE_URL` and `LOYALTY_URL` are optional so that, by default, the scenarios call the café that the project starts itself. Chapter 6 starts that café, and chapter 7 calls it. Set them and the same scenarios run against a deployed café.

<details>
<summary><code>src/suite.ts</code> at the end of this chapter</summary>

```ts title="src/suite.ts" file=examples/cafe-guide/integration/stages/environment/src/suite.ts
import { defineEnv, defineParameterType, defineSuite, e } from "@autometa/autometa";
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
 * What the café reads from its environment. The values come from `.env` (committed, with demo values), then
 * `.env.<profile>`, `.env.local` (never committed) and the process environment.
 */
const cafeEnv = defineEnv({
  CAFE_NAME: e.string().default("The Corner Cafe"),
  // Unset, the scenarios call the café the worker started (see the `cafe` fixture).
  CAFE_URL: e.url().optional(),
  LOYALTY_URL: e.url().optional(),
  // Sent with every call as the `api-key` header. A secret: it is masked wherever the client writes text.
  CAFE_API_KEY: e.string().secret().default("demo-cafe-key-0001"),
  // Optional at the root: only the loyalty group needs the key.
  CAFE_LOYALTY_KEY: e.string().secret().optional(),
});

/**
 * The root of the tree. Every group and module below it sees these steps, hooks, parameter types and matchers.
 * `defineSuite` returns the node, and the functions that declare on it.
 */
export const root = defineSuite({
  env: cafeEnv,
  parameterTypes: [drink],
});

export const { Given, Then, tableOf, docStringOf } = root;
```

</details>

## Read a value in a step

A step receives `env` in its world, with each variable parsed and typed by its builder.

```gherkin title="src/features/environment.feature" file=examples/cafe-guide/src/features/environment.feature
Feature: The café's environment

  Scenario: The café is called what the environment says
    Given the café is called "The Corner Cafe"
```

```ts title="src/steps/opening.steps.ts" file=examples/cafe-guide/src/steps/opening.steps.ts region=env-step
// `env` is typed from the schema: CAFE_NAME is a string.
Given("the café is called {string}", (name: string, { env, ensure }) => {
  ensure(env.CAFE_NAME).toBe(name);
});
```

Nothing in a step reads `process.env`. `env.CAFE_NAME` is a `string`, and `env.CAFE_NAME2` is a compile error. This step goes in `src/steps/opening.steps.ts`, below the one from chapter 2:

```ts title="src/steps/opening.steps.ts" file=examples/cafe-guide/src/steps/opening.steps.ts
import { Given } from "../suite";

Given("the café is open", ({ log }) => {
  log("the doors are unlocked");
});

// `env` is typed from the schema: CAFE_NAME is a string.
Given("the café is called {string}", (name: string, { env, ensure }) => {
  ensure(env.CAFE_NAME).toBe(name);
});
```

## Run it

```bash
pnpm exec autometa run --standalone src/features/environment.feature
```

```text title="Output" output=run-environment
Feature: The café's environment
  ✓ Scenario: The café is called what the environment says (5 ms)
Environment: default | Total: 1 | Passed: 1 | Duration: 300 ms
```

## Where the values come from

Autometa reads these layers, and a later one wins:

1. `.env`, at the project root, committed with harmless demo values.
2. `.env.<profile>`, only when you run a profile. `-e ci` reads `.env.ci`.
3. `.env.local`, yours alone. Git-ignore it. It is skipped when the `CI` variable is set.
4. The process environment, as in `CAFE_NAME="Maya's Corner" pnpm exec autometa run`.

```bash title=".env" file=examples/cafe-guide/.env
CAFE_NAME=The Corner Cafe
CAFE_API_KEY=demo-cafe-key-0001
CAFE_LOYALTY_KEY=demo-loyalty-key-0001
```

A real secret is never in a committed file. Put it in `.env.local` on your machine, and in your CI system's secrets for the run.

A feature written for another name needs another value. Say the owner renames the café:

```gherkin title="src/features/renamed.feature" file=examples/cafe-guide/integration/drafts/renamed.feature
Feature: The café has a new name

  Scenario: The café is called what the environment says
    Given the café is called "Maya's Corner"
```

The process environment wins over every file, so setting `CAFE_NAME` for one run is enough.

```bash
CAFE_NAME="Maya's Corner" pnpm exec autometa run --standalone src/features/renamed.feature
```

```text title="Output" output=run-renamed
Feature: The café has a new name
  ✓ Scenario: The café is called what the environment says (5 ms)
Environment: default | Total: 1 | Passed: 1 | Duration: 300 ms
```

Delete `renamed.feature` afterwards, as the rest of the guide expects the name in `.env`.

## A profile

A **profile** is a named set of values, and a name in the config's `environments` makes one. `-e ci` selects it, and Autometa reads `.env.ci` on top of `.env`.

```ts title="autometa.config.ts" file=examples/cafe-guide/autometa.config.ts region=config-profile
// `-e ci` reads `.env.ci` on top of `.env`.
environments: {
  ci: {},
},
```

This block goes beside `default`, inside the object `defineConfig` receives:

```ts title="autometa.config.ts" file=examples/cafe-guide/integration/stages/environment/autometa.config.ts
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: {
      features: ["src/features"],
      steps: ["src/suite.ts", "src/steps/**/*.ts"],
    },
  },
  // `-e ci` reads `.env.ci` on top of `.env`.
  environments: {
    ci: {},
  },
});
```

The profile's values are in the file:

```bash title=".env.ci" file=examples/cafe-guide/.env.ci
CAFE_API_KEY=ci-cafe-key-0002
```

`autometa env check` asks whether this machine, in this profile, has everything the scenarios need, without running anything. It names the layers it read.

```bash
pnpm exec autometa env check -e ci src/features/environment.feature
```

```text title="Output" output=env-check-ci
Env for the profile "ci": .env, .env.ci, the process environment

  ok       root  1 scenario

ok: the env of every selected node is complete (1 scenario).
```

A variable that is missing, or that does not parse, stops a scenario with [AM2524](../../reference/technical/error-codes.md#am2524). The message names every such variable of the node at once, and where each value came from.

## What you have now

- An environment declared in one place, typed in every step.
- Values in `.env`, a `ci` profile in `.env.ci`, and a rule for which one wins.
- A secret that is masked wherever it would be printed.
- The files `.env`, `.env.ci` and `src/features/environment.feature`, a `cafeEnv` on the root and a `ci` profile in `autometa.config.ts`.

## Next

[Fixtures and scopes](./fixtures-and-scopes.md) starts the café itself and gives each customer a tab.
