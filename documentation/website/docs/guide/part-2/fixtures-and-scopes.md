---
title: "Fixtures and scopes"
sidebar_label: "6 Fixtures and scopes"
description: "Declare fixtures that start the café and open a tab, choose how long each lasts, and clean up after them."
slug: /guide/fixtures-and-scopes
---

# Fixtures and scopes

By the end of this chapter the suite starts the café's API itself, once, and stops it when it is done, and each scenario has a tab of its own, which starts empty.

## What a fixture is

A fixture is a value a step needs, built by a function you write, when a step first asks for it. It has a **scope**, which says how long the value lives, and it can register **cleanup**, which runs when the scope ends. A step never starts or stops one: it reads `app.<name>` from its world, and the fixture is there.

## A fixture that lasts for the worker

The café the suite tests is started by a fixture, so nothing has to be running before a run. Its factory starts the services, registers how to stop them, and returns them.

```ts title="src/suite.ts" file=examples/cafe-guide/src/suite.ts region=cafe-fixture
// The café's API, started once per worker and stopped when the worker ends.
cafe: fixture(
  async ({ env, cleanup }) => {
    const api = await startCafeApi({ apiKey: env.CAFE_API_KEY });
    cleanup.add("stop the café API", () => api.close());
    return api;
  },
  { scope: "worker" }
),
```

`fixture(factory, { scope })` takes the factory and the scope. The factory receives a world of its own, with `env` for the key and `cleanup` for the way to stop what it started. `cleanup.add(label, fn)` runs `fn` when the scope ends, and the label is what a failing cleanup is named by. The factory may be `async`, and a step that reads the fixture waits for it.

`scope: "worker"` means one café for each worker. A **worker** is what a host keeps while it runs scenarios. On the standalone runtime it is the one process, so the café starts once for the whole run, before the first scenario that needs it, and stops after the last, and a hundred scenarios share one café. On Vitest and Jest a worker is one test file, so the café starts once for each feature file there, and chapter 16 comes back to that.

The other scopes are `feature`, once for each feature file, and `scenario`, the default, once for each scenario. `vu` is once for each virtual user of a [load](../../how-to/running/run-a-load-test.md#sign-in-once-per-virtual-user). There is also `run`, once for everything one command runs, which only the standalone runtime can honour. This guide writes `worker` where a service is wanted once, so the suite runs on every host without a change.

## A fixture that lasts for one scenario

The tab is the opposite: a new one for each customer. It lives for the scenario. A tab is a small class of its own, which knows what a drink costs and adds up what is put on it:

```ts title="src/lib/tab.ts" file=examples/cafe-guide/src/lib/tab.ts
import { PRICES, type Drink } from "../menu";

/** What one customer owes: the price of each drink put on the tab. */
export class Tab {
  private sum = 0;

  add(drink: Drink): void {
    this.sum += PRICES[drink];
  }

  get total(): number {
    return this.sum;
  }
}
```

The fixture builds one for each scenario:

```ts title="src/suite.ts" file=examples/cafe-guide/src/suite.ts region=tab-fixture
// A new tab for each scenario: what the customer in it has put on it.
tab: fixture(() => new Tab(), { scope: "scenario" }),
```

The steps that use it say what the customer does, and ask the tab for its total.

```ts title="src/steps/tab.steps.ts" file=examples/cafe-guide/src/steps/tab.steps.ts
import { Then, When } from "../suite";

// `app.tab` is a fixture of the root: a new tab for each scenario, built the first time a step of the scenario reads it.
When("the customer puts a {drink} on the tab", (name, { app }) => {
  app.tab.add(name);
});

Then("the tab is {int}", (total: number, { app, ensure }) => {
  ensure(app.tab.total).toBe(total);
});
```

```gherkin title="src/features/tabs.feature" file=examples/cafe-guide/src/features/tabs.feature
Feature: The tab

  Scenario: A customer puts a drink on the tab
    When the customer puts a latte on the tab
    Then the tab is 4

  Scenario: Each scenario starts with an empty tab
    Then the tab is 0
```

The second scenario is the point of the scope. It asks for the tab without putting anything on it, after a scenario that put four on its own, and finds it empty. A value that lasts for the worker, kept in a variable, would not.

## Put the fixtures on the root

The fixtures are declared in the `fixtures` function of `defineSuite`. It receives `fixture` and `layers`, and returns the fixtures by name. `layers` takes one object of fixtures for each layer: a fixture in a layer may read the fixtures of the layers before it, and not those beside it. The café and the tab depend on nothing, so they share the first layer. Chapter 7 adds a second.

<details>
<summary><code>src/suite.ts</code> at the end of this chapter</summary>

```ts title="src/suite.ts" file=examples/cafe-guide/integration/stages/fixtures/src/suite.ts
import { defineEnv, defineParameterType, defineSuite, e } from "@autometa/autometa";
import { startCafeApi } from "./cafe-api/server";
import { Tab } from "./lib/tab";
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
  fixtures({ fixture, layers }) {
    return layers(
      {
        // The café's API, started once per worker and stopped when the worker ends.
        cafe: fixture(
          async ({ env, cleanup }) => {
            const api = await startCafeApi({ apiKey: env.CAFE_API_KEY });
            cleanup.add("stop the café API", () => api.close());
            return api;
          },
          { scope: "worker" }
        ),
        // A new tab for each scenario: what the customer in it has put on it.
        tab: fixture(() => new Tab(), { scope: "scenario" }),
      }
    );
  },
});

export const { Given, When, Then, tableOf, docStringOf } = root;
```

</details>

A step finds these under `app`, as `app.cafe` and `app.tab`. The root also exports `When` now, for the steps file.

## Why not a global

You could start the café at the top of a step file, and keep the tab in a variable. It works until it does not. The café starts when the file is imported, even for a run that needs none of it. It has no moment to be stopped. On a host that runs scenarios in several workers, each has its own copy of every module, so a variable is not shared in the way it looks. A tab kept in a variable has to be reset by hand, and one scenario that forgets passes a value to the next.

A fixture has the answer to each: it is built when something reads it, torn down by its cleanup with the last one built going first, and shared exactly as far as its scope says.

## Run it

```bash
pnpm exec autometa run --standalone src/features/tabs.feature
```

```text title="Output" output=run-tabs
Feature: The tab
  ✓ Scenario: A customer puts a drink on the tab (5 ms)
  ✓ Scenario: Each scenario starts with an empty tab (5 ms)
Environment: default | Total: 2 | Passed: 2 | Duration: 300 ms
```

Both scenarios passed. The café fixture has not been built, because no step has read `app.cafe` yet: a fixture is built when something first reads it. Chapter 7's client is that reader.

## What you have now

- A worker fixture that starts the café's API, with its cleanup.
- A `Tab` class in `src/lib/`, and a scenario fixture that gives each scenario one of its own.
- A `fixtures` function with one layer on the root.
- The files `src/lib/tab.ts`, `src/steps/tab.steps.ts` and `src/features/tabs.feature`.

## Next

[Call the API: the http fixture](./call-the-api.md) makes the first request to the café.
