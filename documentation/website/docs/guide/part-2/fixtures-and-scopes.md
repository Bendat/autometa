---
title: "Fixtures and scopes"
sidebar_label: "9 Fixtures and scopes"
description: "Declare fixtures that start the café and open a tab, choose how long each lasts, and clean up after them."
slug: /guide/fixtures-and-scopes
---

# Fixtures and scopes

By the end of this chapter the suite starts the café's API itself, once, and stops it when it is done, and each scenario has a tab of its own that is closed when the scenario ends.

## What a fixture is

Chapter 6 gave the root an `http` fixture. A fixture is a value a step needs, built by a function you write, when a step first asks for it. It has a **scope**, which says how long the value lives, and it can register **cleanup**, which runs when the scope ends. A step never starts or stops one: it reads `app.<name>` from its world, and the fixture is there.

## A fixture that lasts for the worker

The café the suite calls is started by a fixture. Its factory starts the services, registers how to stop them, and returns them.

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

`scope: "worker"` means one café for each worker. A **worker** is what a host keeps while it runs scenarios. On the standalone runtime it is the one process, so the café starts once for the whole run, before the first scenario that needs it, and stops after the last, and a hundred scenarios share one café. On Vitest and Jest a worker is one test file, so the café starts once for each feature file there, and chapter 14 comes back to that.

The other scopes are `feature`, once for each feature file, and `scenario`, the default, once for each scenario. `vu` is once for each virtual user of a [load](../../how-to/running/run-a-load-test.md#sign-in-once-per-virtual-user). There is also `run`, once for everything one command runs, which only the standalone runtime can honour. This guide writes `worker` where a service is wanted once, so the suite runs on every host without a change.

## A fixture that lasts for one scenario

The tab is the opposite: a new one for each customer. It lives for the scenario and is closed when the scenario ends.

```ts title="src/suite.ts" file=examples/cafe-guide/src/suite.ts region=tab-fixture
// One tab per scenario: the totals of what the scenario ordered. It is closed when the scenario ends.
tab: fixture(
  ({ cleanup }) => {
    const tab = { totals: [] as number[], closed: false };
    cleanup.add("close the tab", () => {
      tab.closed = true;
    });
    return tab;
  },
  { scope: "scenario" }
),
```

The steps that use it are two lines each. One puts the total of the order on the tab, and one checks the sum.

```ts title="src/steps/tab.steps.ts" file=examples/cafe-guide/src/steps/tab.steps.ts region=tab-steps
// `app.tab` is a fixture of the root: a new tab for each scenario, built the first time a step of the scenario reads it.
When("the customer puts the order on the tab", ({ app, state }) => {
  app.tab.totals.push(state.order.data.total);
});

Then("the tab is {int}", (total: number, { app, ensure }) => {
  ensure(app.tab.totals.reduce((sum, each) => sum + each, 0)).toBe(total);
});
```

```gherkin title="src/features/tabs.feature" file=examples/cafe-guide/src/features/tabs.feature
Feature: The tab

  Scenario: A customer puts an order on the tab
    When a customer orders a latte
    And the customer puts the order on the tab
    Then the tab is 4

  Scenario: Each scenario starts with an empty tab
    Then the tab is 0
```

The second scenario is the point of the scope. It asks for the tab without ordering anything, after a scenario that put four on its own, and finds it empty. A value that lasts for the worker, kept in a variable, would not.

## Put the fixtures on the root

The fixtures are declared in the `fixtures` function of `defineSuite`. It receives `fixture` and `layers`, and returns the fixtures by name.

```ts title="src/suite.ts" file=examples/cafe-guide/src/suite.ts region=fixtures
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
      // One tab per scenario: the totals of what the scenario ordered. It is closed when the scenario ends.
      tab: fixture(
        ({ cleanup }) => {
          const tab = { totals: [] as number[], closed: false };
          cleanup.add("close the tab", () => {
            tab.closed = true;
          });
          return tab;
        },
        { scope: "scenario" }
      ),
    },
    {
      // The HTTP client. Its base URL and header come from `env`, so the same suite runs against
      // a deployment. It takes the café's OpenAPI document by the name the config gives it
      // (`openapi.specs.cafe`), so each call is named by the operation it belongs to. It has the
      // worker's scope, so a hook that runs once per worker, like `BeforeAll`, reads it as a step does.
      http: httpClient(
        ({ env, app }) => ({
          baseUrl: env.CAFE_URL ?? app.cafe.url,
          headers: { "api-key": env.CAFE_API_KEY },
          spec: "cafe",
          capture: true,
        }),
        { scope: "worker" }
      ),
    }
  );
},
```

`layers` takes one object of fixtures for each layer. A fixture in a layer may read the fixtures of the layers before it, and not those beside it. The café and the tab depend on nothing, so they are the first layer. `http` reads `app.cafe.url`, so it is the second. A fixture that reads one from its own layer or a later one does not compile, and the message names the layer, so a mistake in the order is found in your editor and not in the middle of a run.

The whole `fixtures` function is the block above. `http` is a package fixture, so a step finds it at the top of its world as `http`, and the others under `app`: `app.cafe` and `app.tab`.

## Why not a global

You could start the café at the top of a step file, and keep the tab in a variable. It works until it does not. The café starts when the file is imported, even for a run that needs none of it. It has no moment to be stopped. On a host that runs scenarios in several workers, each has its own copy of every module, so a variable is not shared in the way it looks. A tab kept in a variable has to be reset by hand, and one scenario that forgets passes a value to the next.

A fixture has the answer to each: it is built when something reads it, torn down by its cleanup with the last one built going first, and shared exactly as far as its scope says.

## Run it

```bash
pnpm exec autometa run --standalone src/features/tabs.feature
```

```text title="Output" output=run-tabs
Feature: The tab
  ✓ Scenario: A customer puts an order on the tab (5 ms)
  ✓ Scenario: Each scenario starts with an empty tab (5 ms)
Environment: default | Total: 2 | Passed: 2 | Duration: 300 ms
```

Both scenarios passed. The café started when the first of them needed it, and stopped after the second.

## What you have now

- A worker fixture that starts the café's API with its cleanup, and a scenario fixture for the tab.
- A `fixtures` function with two layers on the root.
- A way to choose how long a value lives, and a place for the code that tears it down.

The suite is a working one: a feature, steps in business language, a typed environment, a client, assertions, state and fixtures, all on the root. Part 3 gives it a second area to test, and the structure to hold it.

## Next

[Groups and modules](../part-3/groups-and-modules.md) starts part 3.
