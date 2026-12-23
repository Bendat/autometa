---
title: "Share set-up data with every worker"
sidebar_label: "Share set-up data"
description: "Make something once for a whole run, and read it from every worker process of the standalone runtime."
slug: /how-to/running/share-set-up-data
---

# Share set-up data with every worker

Some set-up belongs to the run and not to a worker: a tenant created for the tests, a menu published once, a token that is slow to get. This page shows how to make it once and read it from every scenario, on one process or on several.

## Before you start

You need a suite that runs on the standalone runtime (`pnpm exec autometa run --standalone`). Vitest, Jest and Playwright have no process that is the whole run, so they do not load a feature that a run fixture reaches ([AM2534](../../reference/technical/error-codes.md#am2534)). There, use [the host's global setup](./services-for-a-run.md#7-on-vitest-jest-and-playwright).

## 1. Declare a run fixture

A fixture with `scope: "run"` is built on its first read, once for everything one command runs. Its value is [data](../../reference/api/suite-tree-api.md#a-run-fixtures-value-is-data): strings, numbers, dates, bytes, arrays and plain objects. What closes it goes in `cleanup.add`.

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";
import { publishMenu, withdrawMenu } from "./services/menu";

export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      menu: fixture(
        async ({ cleanup }) => {
          const published = await publishMenu(["espresso", "mocha"]);
          cleanup.add("withdraw the menu", () => withdrawMenu(published.id));
          return { id: published.id, drinks: published.drinks };
        },
        { scope: "run" }
      ),
    };
  },
});
export const { Given, When, Then } = root;
```

## 2. Read it as any fixture

A step, a hook or a narrower fixture reads it from `app`. A client or a connection is not data, so build it in a `worker` fixture from what the run fixture returned.

```ts title="src/steps/menu.steps.ts"
import { Then } from "../suite";

Then("the menu offers {string}", (drink: string, { app, ensure }) => {
  ensure(app.menu.drinks).toContain(drink);
});
```

## 3. Run it on several workers

```bash
pnpm exec autometa run --standalone --workers 4
```

With workers, the fixture is built in the command's own process, the first time any worker reads it. Every worker is given a copy of the value, so `publishMenu` runs once, and `withdrawMenu` runs once, after the last worker has ended.

| | One process (`--workers 1`) | Several workers |
| --- | --- | --- |
| Where the factory and its cleanup run | the one process | the command's process |
| What a step reads | the value | a copy of it, frozen, one for each worker |
| How long the first read takes | as long as the factory | the factory, or the wait for it, and the copy |

Three things follow.

**A read waits.** In a worker the value arrives from another process, so a run fixture is read as an asynchronous one even when its factory is not. A step, hook or factory that names it in its text (`app.menu`) has it awaited before it starts. A read the text does not show, through a helper or a computed name, is [AM2517](../../reference/technical/error-codes.md#am2517): write `await ready("menu")` there.

**The value cannot be changed.** It is frozen, deeply, with one process or several. A step that writes to it fails with a `TypeError` at the line that wrote. Keep what changes in a `worker` or `scenario` fixture.

**A failure is shared.** A factory that throws is not run again: every scenario that reads the fixture, in any worker, fails with [AM2515](../../reference/technical/error-codes.md#am2515) and what the factory threw.

A value over 8 MB once encoded is copied into every worker all the same, and the run warns once with [AM2540](../../reference/technical/error-codes.md#am2540). Return an address, a path or ids, and fetch the rest where it is used.

## Set-up that returns nothing

`BeforeRun` and `AfterRun` are for work that produces no value: seeding a database, warming a cache. With workers they run in the command's process, `BeforeRun` before any worker starts and `AfterRun` after the last one has ended, also after Ctrl-C. Only the hooks that a feature with something to run reaches are run. A `BeforeRun` hook that fails runs once and fails those features. With workers its error is written once, under the hook's name, and each scenario it reaches says which hook stopped it.

A worker is a process of its own, so **a module variable that `BeforeRun` sets is not there for a step**. Two things do reach a worker:

- **`process.env`.** Workers start after `BeforeRun`, with the environment as it is then. A variable set by a run fixture's factory does not reach them, because the factory runs when a worker first asks: return it from the fixture.
- **A run fixture's value**, as above.

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";
import { seedOrders } from "./services/orders";

export const root = defineSuite({});
export const { BeforeRun } = root;

BeforeRun(async () => {
  const seeded = await seedOrders();
  process.env.CAFE_ORDERS_BATCH = seeded.batch;   // every worker starts with it
});
```

A run hook reads run fixtures and nothing narrower: a `worker` fixture in one is [AM2513](../../reference/technical/error-codes.md#am2513).

## Check it worked

Add `--workers 2` to a project with at least two feature files. The summary line ends with `Workers: 2`, and the service the fixture calls records one request.

## Related

- [Run feature files in parallel](./parallel-feature-files.md)
- [Start services for a run](./services-for-a-run.md)
- [Hooks per worker and per run](../../guide/suite-tree.md#hooks-per-worker-and-per-run)
