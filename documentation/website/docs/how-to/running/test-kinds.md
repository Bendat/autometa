---
title: "Run several kinds of test from one project"
sidebar_label: "Several kinds of test"
description: "Test the same apps in more than one way: an environment for each kind of test, and a group for each app."
slug: /how-to/running/test-kinds
---

# Run several kinds of test from one project

This page sets up a project that tests the same apps in more than one way, such as domain, component and browser tests. A **kind** of test is an environment in `autometa.config.ts`, and an app or area is a group.

## Before you start

A suite with [groups and modules](../../guide/part-3/groups-and-modules.md). The files below are from `examples/test-kinds` in the Autometa repository. It has two apps, `orders` and `loyalty`, and two kinds: `domain` calls each app's model on the [standalone runtime](./standalone.md), and `component` goes through each app's requests and replies on [Vitest](./vitest.md).

## 1. One environment for each kind

Put what the kinds share in `default`: the features folder, and `discover`, which makes a group of each app's folder. Each environment names its host and its step files. Its `roots.steps` takes the place of the default's, and `roots.features` carries over.

```ts title="autometa.config.ts" file=examples/test-kinds/autometa.config.ts region=config
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  // What every kind shares: one features folder, and a group for each app, found from its folder.
  default: {
    roots: { features: ["src/features"], steps: [] },
    modules: { stepScoping: "scoped", discover: "src/features" },
  },
  // One environment for each kind of test, with its own runner and its own glue.
  environments: {
    domain: {
      runner: "standalone",
      roots: { steps: ["src/glue/domain/suite.ts", "src/glue/domain/**/node.ts", "src/glue/domain/**/*.steps.ts"] },
    },
    component: {
      runner: "vitest",
      roots: { steps: ["src/glue/component/suite.ts", "src/glue/component/**/node.ts", "src/glue/component/**/*.steps.ts"] },
    },
  },
  // The kind a run gets when it names none.
  environment: (selector) => selector.defaultTo("domain"),
});
```

The `component` kind also needs [Vitest's own config](./vitest.md):

```ts title="vitest.config.ts" file=examples/test-kinds/vitest.config.ts region=vitest-config
import { defineConfig } from "vitest/config";
import { autometa } from "@autometa/vitest-plugins";

// The `component` kind runs here. The plugin takes its step files from the environment `autometa run -e` selected.
export default defineConfig({
  plugins: [autometa()],
  test: {
    environment: "node",
    include: ["src/features/**/*.feature"],
  },
});
```

## 2. One features folder, glue for each kind

The features say what an app does, so every kind can run them. What differs is how a step reaches the app.

```text title="The folders"
src/
├── features/          one folder for each app
│   ├── loyalty/
│   └── orders/
├── glue/
│   ├── domain/        suite.ts, then a folder for each app: node.ts and its steps
│   └── component/     the same shape
└── lib/               the apps
```

```gherkin title="src/features/orders/orders.feature" file=examples/test-kinds/src/features/orders/orders.feature region=orders-feature
Feature: Orders

  Scenario: The bill is the sum of what was ordered
    Given a new order
    When the customer orders 2 latte
    And the customer orders 1 espresso
    Then the bill is 11
```

For the `domain` kind, the `orders` group holds the app's model, and the steps call it:

```ts title="src/glue/domain/orders/node.ts" file=examples/test-kinds/src/glue/domain/orders/node.ts region=domain-node
import { Till } from "../../../lib/orders/till";
import { root } from "../suite";

/** The `orders` group as the `domain` kind sees it: each scenario has a till of its own. */
export const orders = root.group("orders", {
  fixtures({ fixture }) {
    return { till: fixture(() => new Till()) };
  },
});
export const { Given, When, Then } = orders;
```

```ts title="src/glue/domain/orders/orders.steps.ts" file=examples/test-kinds/src/glue/domain/orders/orders.steps.ts region=domain-steps
import { Given, Then, When } from "./node";

Given("a new order", ({ app, ensure }) => {
  ensure(app.till.bill()).toBe(0);
});

When("the customer orders {int} {word}", (quantity: number, drink: string, { app }) => {
  app.till.add(drink, quantity);
});

Then("the bill is {int}", (total: number, { app, ensure }) => {
  ensure(app.till.bill()).toBe(total);
});
```

For the `component` kind, the group of the same name holds the app's interface, and the same phrases go through it:

```ts title="src/glue/component/orders/node.ts" file=examples/test-kinds/src/glue/component/orders/node.ts region=component-node
import { slot } from "@autometa/autometa";

import { OrdersApi, type OrderReply } from "../../../lib/orders/orders-api";
import { root } from "../suite";

/** The same group for the `component` kind: it holds the app's interface and its last reply. */
export const orders = root.group("orders", {
  state: { reply: slot<OrderReply>() },
  fixtures({ fixture }) {
    return { api: fixture(() => new OrdersApi()) };
  },
});
export const { Given, When, Then } = orders;
```

```ts title="src/glue/component/orders/orders.steps.ts" file=examples/test-kinds/src/glue/component/orders/orders.steps.ts region=component-steps
import { Given, Then, When } from "./node";

Given("a new order", ({ app, ensure }) => {
  ensure(app.api.get().body.bill).toBe(0);
});

When("the customer orders {int} {word}", (quantity: number, drink: string, { app, state, ensure }) => {
  state.reply = app.api.post({ drink, quantity });
  ensure(state.reply.status).toBe(201);
});

Then("the bill is {int}", (total: number, { state, ensure }) => {
  ensure(state.reply.body.bill).toBe(total);
});
```

A run loads one kind's glue, so the two definitions of `the bill is {int}` never meet. Each kind has its own `suite.ts` and nodes, and so its own state and fixtures. Code that kinds share belongs in ordinary modules outside the glue. A kind that cannot run some scenarios leaves them out with `test.tagFilter` in its environment ([tags](./tag-filters.md)).

## 3. Run a kind

```bash
pnpm exec autometa run -e domain
pnpm exec autometa run -e component
pnpm exec autometa run -e component -g orders   # one app, one kind
```

A run is one kind, so CI runs a step or a job for each. When you start a host yourself, name the kind: `AUTOMETA_ENVIRONMENT=component pnpm exec vitest run`. Without it, Vitest gets the default kind's glue, here `domain`, and the run can pass without having tested what you meant.

## 4. Report each kind

Each kind's run writes its own stream, and gets its own report and history:

```bash
pnpm exec autometa run -e domain --format messages:reports/domain.ndjson
pnpm exec autometa run -e component --standalone --format messages:reports/component.ndjson
pnpm exec autometa list -e domain --json --groups --modules --features > reports/project.json
pnpm exec autometa-report reports/domain.ndjson --project reports/project.json --title Domain --history reports/domain.history.jsonl --append
pnpm exec autometa-report reports/component.ndjson --project reports/project.json --title Component --history reports/component.history.jsonl --append
```

[`autometa-report`](../ci-and-reporting/build-a-report.md) is a package of its own, `@autometa/report`. Publish `reports/domain.html` and `reports/component.html` side by side.

- **Only the standalone runtime writes the stream.** Under Vitest, `--format messages` writes nothing ([AM3104](../../reference/technical/error-codes.md#am3104)). `--standalone` runs the `component` kind without Vitest, which works because its steps need nothing from Vitest.
- **One report for each kind.** Several streams are for the [shards of one run](../../reference/technical/report.md#one-report-from-several-shards). Each run records its environment in its stream, so streams of two kinds are refused with [AM3413](../../reference/technical/error-codes.md#am3413), whether or not they run the same features.
- **Keep a history file for each kind.** The same feature files give the same history keys, so in one file a kind would be compared with the runs of another. Appending a run of another environment to a history file is the warning [AM3414](../../reference/technical/error-codes.md#am3414); the run is still appended, because profiles such as `ci` and `nightly` may share one history.
- **Coverage belongs to the kind that has it.** A report has a [Coverage tab](../../reference/technical/report.md#the-coverage-tab) when you give it coverage documents with `--coverage`. For a kind whose HTTP clients have an OpenAPI spec, make them with [`autometa coverage openapi -e <kind>`](../http-and-apis/openapi-coverage.md). Declare `openapi.specs` in that kind's environment, not in `default`: every kind inherits the default's specs, and a kind that makes no calls measures 0%. A kind with no coverage has no tab. Another measure a kind has, such as a host's code coverage, is published beside its report.

A browser kind is one more environment, with `runner: "playwright"` and its own glue, whose steps drive a page. Set Playwright up as in [Run on Playwright](./playwright.md). Its steps need Playwright, so the standalone runtime cannot run them and writes no stream: read its results in [Playwright's reports](./playwright-reports.md).

## Check it worked

`pnpm exec autometa list -e component --groups --modules` prints `Profile: component` and a group for each app. A run on the standalone runtime ends with the kind it ran, such as `Environment: domain`.

## Why a kind is not a group

A folder for each kind, such as `component/orders` and `ui/orders`, looks tidy, but a group is a part of the suite tree inside one run:

- A run has one host, so a group cannot choose its own.
- Each app appears once for each kind, as a module of each. No node stands for the app: there is nowhere to put what is the app's, and `-g orders` does not select it.
- A feature file sits in one folder, so two kinds cannot share it.

## Related

- [Groups and modules](../../guide/part-3/groups-and-modules.md) and [Organise a monorepo](../project/monorepos.md)
- [Select what runs](./select-what-runs.md)
- [Environments (profiles)](../../reference/technical/cli.md#environments-profiles)
