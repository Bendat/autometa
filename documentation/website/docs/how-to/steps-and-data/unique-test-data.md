---
title: "Unique test data"
sidebar_label: "Unique test data"
description: "Make ids and integers that no other call of the run makes, name the run's data, and find and clean up what a run wrote."
slug: /how-to/steps-and-data/unique-test-data
---

# Unique test data

A scenario that creates an order, a customer or a reference needs a value that cannot already exist, however many workers and runs are going at the same time. This page shows how to make one with `unique`, how to read the run's own identity with `run`, how to find what a run wrote afterwards and how to clean it up, and what each host guarantees.

## Before you start

You have a [suite tree](../../guide/suite-tree.md) with steps that create something in a system under test. Nothing is declared: `unique` and `run` are members of the [world](../../reference/api/suite-tree-api.md#the-world) every step, hook and fixture receives, so a step reads them from its first argument like `log` or `env`.

## 1. Make a value

`unique.id()` is a string and `unique.int()` is an integer. Each call gives a value no other call of the run has made, in any worker.

```ts title="src/steps/orders.steps.ts" file=none reason="a step of the page's own, not a file of the example"
import { Given } from "../suite";

Given("a new order is placed", async ({ unique, app }) => {
  const reference = unique.id();           // "1zk3q8w0m4d7x-1-k2x9a-0": run, worker, process, count
  const table = unique.int();              // 194996606: an integer from 1 to 2147483646
  await app.orders.create({ reference, table });
});
```

An id reads `<run>-<worker>-<proc>-<n>`: the run's id, the number of the worker that made it, a short random text (nine base 36 characters) chosen once for each process, and a count that starts at `0` in that process. The worker is written in decimal, exactly as `run.worker` is, so `${run.id}-${run.worker}-` is the prefix of one worker's ids (the hyphen after the number keeps worker `1` apart from worker `10`); the count is in base 36. It is lower-case letters, digits and `-`, so it is safe in a URL, a file name and a database key. The process text is there because a host can start a worker again under the number it had, and the new process counts from `0` again: its ids differ from the old process's by it. An integer is from `1` to `2147483646`, so it fits a signed 32-bit column.

## 2. Name a value to use it twice

In a step, a call with a name gives the same value for the rest of the scenario, and a new one in the next scenario. A step that places an order and a step that reads it back need not pass the reference between them:

```ts title="src/steps/orders.steps.ts" file=none reason="a step of the page's own, not a file of the example"
Given("a new order is placed", async ({ unique, app }) => {
  await app.orders.create({ reference: unique.id("order") });
});

Then("the order is listed", async ({ unique, app, ensure }) => {
  const listed = await app.orders.find({ reference: unique.id("order") });   // the same id
  ensure(listed).toBeDefined();
});
```

A name is a non-empty string; anything else is [AM2502](../../reference/technical/error-codes.md#am2502). A name is its own for each kind: `unique.id("order")` and `unique.int("order")` are two values. Without a name, every call is a new value, so two calls in a step are two values.

### Every scope has its own names

`unique` is on every world from a worker's down: `BeforeAll`, `BeforeFeature`, `BeforeRule` and their `After` hooks, worker-, vu-, feature- and scenario-scoped fixtures, scenario hooks and steps. A name holds for as long as what the world is for:

| Asked on the world of | `unique.id("order")` is one value |
| --- | --- |
| a step, a scenario hook, a scenario-scoped fixture | for the scenario |
| `BeforeRule`, `AfterRule` | for the rule |
| `BeforeFeature`, `AfterFeature`, a feature-scoped fixture | for the feature. A feature the host runs again gets a new one |
| a `vu` fixture | for the virtual user of a load; on any other run, for the worker |
| `BeforeAll`, `AfterAll`, a worker-scoped fixture | for the worker, as long as a [worker-scoped fixture](../../reference/api/suite-tree-api.md#scopes-on-each-host) lives: a test file on Vitest and Jest |

Scopes do not share names and none inherits another's: a scenario's `unique.id("order")` is not its feature's `"order"`. All of them are still unique across the run. A run-scoped fixture and `BeforeRun` have no `unique`, because a run is no one worker's; they have `run`, below.

### Seed data once for a feature

A feature-scoped fixture seeds data once, with ids no other feature or worker of the run makes. What it returns is how the scenarios learn those ids:

```ts title="src/suite.ts" file=none reason="a fixture of the page's own, not a file of the example"
import { defineEnv, defineSuite, e } from "@autometa/autometa";

export const root = defineSuite({
  env: defineEnv({ CAFE_API_URL: e.url() }),
  fixtures({ fixture }) {
    return {
      // Built on the first read in a feature; every scenario of the feature reads the same menu.
      menu: fixture(
        async ({ env, unique, cleanup }) => {
          const id = unique.id("menu");
          await fetch(new URL("/menus", env.CAFE_API_URL), { method: "POST", body: JSON.stringify({ id }) });
          cleanup.add("delete the seeded menu", async () => {
            await fetch(new URL(`/menus/${id}`, env.CAFE_API_URL), { method: "DELETE" });
          });
          return { id };
        },
        { scope: "feature" }
      ),
    };
  },
});
```

A step reads `app.menu.id`. Calling `unique.id("menu")` in the step would not find it: that is the scenario's own `"menu"`.

## In HTTP steps

The HTTP steps write the same values in a placeholder, so a feature can say what must be unique without a step of your own. `#(unique)` and `#(uniqueInt)` are a new id and integer each time; with a name in quotes they are the scenario's named value, the same wherever it is written:

```gherkin title="src/features/orders.feature" file=none reason="shows the placeholders; the example suite does not use them"
Scenario: An order is created once
  Given the request body is:
    """json
    { "reference": "#(unique('order'))", "table": "#(uniqueInt('table'))" }
    """
  When I POST /orders
  And I save the response as "created"
  Then the status is 201
```

`#(unique('order'))` is the step's `unique.id('order')`, and `#(uniqueInt('order'))` is its `unique.int('order')`. The same placeholders work in a [mapped pack](../http-and-apis/mapped-http-steps.md#2-placeholders-) and in the [technical steps](../http-and-apis/technical-http-steps.md#unique-values). The two names are reserved there: a pack cannot declare a function, an argument or a saved response called `unique` or `uniqueInt`.

## 3. Read the run's identity

`run` is the identity of the run, on every world: a run fixture, a hook, a step.

| Member | What it is |
| --- | --- |
| `run.id` | The run's id: 13 lower-case letters and digits. The same in every worker of the run, and the same as the `id` of `testRunStarted` in the [Messages stream](../../reference/technical/messages.md). Random, from 64 bits, so it differs between runs going at the same time |
| `run.worker` | The number of the worker the code runs in: from `1` on the standalone runtime with `--workers`, `0` when the run has no workers. It can be higher than the number of workers: a standalone worker that replaces one that ended gets the next number, so a run with `--workers 2` can have a worker `3`. Vitest numbers a worker for each test file and Jest and Playwright number theirs by the host's own rule, so read it as a label for the process, not as a position among a fixed number of workers |

Both are read-only. `run.id` is where the run's id comes from, [below](#where-the-run-id-comes-from).

## Find what this run wrote

A run that writes to a shared system leaves data behind, and a test run is easier to trust when you can say exactly which data it left. Put the run's id in what the run writes, and the run's id finds it again, in the system and in the Messages stream.

An id from `unique.id()` already starts with it, and the worker's number follows. For a value of your own format, build it from `run.id` and `run.worker`. Here, a house reference that reads `CAF-<run>-<worker>-<number>`, as a function the steps share:

```ts title="src/support/references.ts" file=none reason="a helper of the page's own, not a file of the example"
import type { RunInfo, Unique } from "@autometa/autometa";

/** The café's reference format: `CAF-`, the run's id in capitals, the worker's number, then a number no other call makes. */
export const orderReference = ({ run, unique }: { run: RunInfo; unique: Unique }, name?: string): string =>
  `CAF-${run.id.toUpperCase()}-${run.worker}-${unique.int(name)}`;
```

A step calls `orderReference(world, "order")`; the same name gives the same reference in the scenario. The run's id is part of every reference, so the prefix `CAF-1ZK3Q8W0M4D7X-` finds all of the run's orders, and `CAF-1ZK3Q8W0M4D7X-2-` finds only the orders worker `2` wrote.

## Clean up what the run wrote

Cleaning up by the run's prefix deletes everything the run wrote, so it must happen when **no worker is still using** it: after the last worker, not when one worker ends. A run-scoped fixture does that, because it ends after all the workers. It deletes what the run wrote when the run ends, whether or not a scenario failed:

```ts title="src/suite.ts" file=none reason="a fixture of the page's own, not a file of the example"
import { defineEnv, defineSuite, e } from "@autometa/autometa";

export const root = defineSuite({
  env: defineEnv({ CAFE_API_URL: e.url() }),
  fixtures({ fixture }) {
    return {
      // Built on the first read in the run; its teardown runs when the run ends.
      tidy: fixture(
        ({ env, run, cleanup }) => {
          const prefix = `CAF-${run.id.toUpperCase()}-`;
          cleanup.add("delete the orders this run wrote", async () => {
            await fetch(new URL(`/orders?referencePrefix=${prefix}`, env.CAFE_API_URL), { method: "DELETE" });
          });
          return { prefix };
        },
        { scope: "run" }
      ),
    };
  },
});
```

Nothing in the fixture is shared between runs: another run going at the same time has another id, so its prefix matches none of this run's data.

A run fixture is built once for the whole run, so only a host that can build it once for the whole run has one: the standalone runtime, with or without [`--workers`](../running/share-set-up-data.md). Vitest, Jest and Playwright refuse it ([AM2534](../../reference/technical/error-codes.md#am2534)), because no process is the whole run. On those hosts:

- **Clean up once for the whole run in the host's own global teardown** (Vitest's `globalSetup` teardown, Jest's `globalTeardown`, Playwright's `globalTeardown`). It runs once, in the process that started the workers, after the last one, and reads the run's id from `AUTOMETA_RUN_ID` ([Where the run id comes from](#where-the-run-id-comes-from)). [Start the services a run needs](../running/services-for-a-run.md) says why a run-wide step belongs there.
- **Or clean up for each worker, with the worker's own prefix.** A worker-scoped fixture (`{ scope: "worker" }`) ends when its worker ends, while other workers are still running. If it deleted by the run's prefix it would delete their records while they are in use. Give it the prefix of its own worker, `CAF-<run>-<worker>-`, so it deletes only what it wrote:

  ```ts title="src/suite.ts" file=none reason="a fixture of the page's own, not a file of the example"
  tidy: fixture(
    ({ env, run, cleanup }) => {
      // The worker's own records only: other workers of the run are still writing theirs.
      const prefix = `CAF-${run.id.toUpperCase()}-${run.worker}-`;
      cleanup.add("delete the orders this worker wrote", async () => {
        await fetch(new URL(`/orders?referencePrefix=${prefix}`, env.CAFE_API_URL), { method: "DELETE" });
      });
      return { prefix };
    },
    { scope: "worker" }
  ),
  ```

  The same holds for ids from `unique.id()`, which start `<run>-<worker>-`: the prefix `${run.id}-${run.worker}-` is the worker's.
- **Or track what the suite wrote**, and delete exactly that: keep the references a step creates in a list on a fixture and delete them in `cleanup`, so no prefix is involved.

## What is guaranteed

The guarantees depend on what is the same across the processes of a run, and on whether a process can know that no process before it used its worker number. Read this section before you rely on one.

| Value | Within one run, on any host | Across runs going at the same time |
| --- | --- | --- |
| `unique.id()` | **Guaranteed: no two collide.** An id carries the run's id, the worker's number, the process's own random text and a count, so two workers, two processes that share a worker number (a recycled worker) and two runs make different ids | **Guaranteed.** The id carries the run's id, which is 64 random bits |
| `unique.int()` | Depends on the host, as the table below says | **Not guaranteed.** There are only 2^31 integers, so two runs can draw the same one. Each run starts its circle at a random place, which makes a collision rare, not impossible |

Integers are one circle of 2,147,483,647 values, split into 4,096 stretches of 524,287, one for each worker number. Two workers with different numbers draw from different stretches, so they cannot collide. What can collide is two processes that had the same worker number in one run, and the hosts differ in whether that can happen:

| Host | Integers within one run | Why |
| --- | --- | --- |
| Standalone runtime (`autometa run`, with or without `--workers`) | **Guaranteed: no two collide.** | Each process it forks has a number no earlier process had, and counts from the start of its stretch |
| Vitest, Jest, Playwright | **Very unlikely to collide, not guaranteed.** | A worker number is the host's, and a host may start a worker again under a number it used (Jest does when it recycles a worker). A process cannot know its number is new, so it starts at a random place of its stretch instead of the start |

- **The chance on those hosts.** A collision needs two processes of one run under one worker number. For two such processes drawing `k1` and `k2` integers, the chance is about `(k1 + k2 − 1) / 524287`: 100 integers each is about 1 in 2,600, and 1,000 each is about 1 in 260. A run in which no host starts a worker again under an old number has no such pair, and so no collision. When an integer must never collide, use `unique.id()`, or run on the standalone runtime.
- **A worker's stretch.** A worker that makes more than 524,287 integers in one run, or a run with more than 4,096 worker numbers, is refused with [AM2536](../../reference/technical/error-codes.md#am2536). A process that starts part of the way round its stretch goes on from the start of it, and is refused only after it has made every integer. `unique.id()` has no such limit.
- **The chance across runs.** Two runs at the same time, with `W` workers each drawing `k` integers, share an integer with a chance of about `(2W − 1)(2k − 1) / 2147483647`. With 4 workers drawing 2,500 each that is about 1 in 61,000; with one worker drawing 100 it is about 1 in 10 million. With `m` runs going at once, multiply by `m(m − 1) / 2`. The collision only matters if both values reach the same place at the same time.
- **Ids on every host.** The process text is nine base 36 characters. Even when a host starts one worker number again 1,000 times in a run, two of those processes share it about once in 200 million runs. That is the one way two ids can collide.
- **No fake guarantee.** Where a host cannot share the run's id with its workers, each worker makes an id of its own, and the guarantees above hold between workers only as they do between runs. The next section says which hosts those are.

## Where the run id comes from

`run.id` is the id of the run, and what shares it with the workers depends on the host.

| Host | `run.worker` is | `run.id` is shared with the workers by |
| --- | --- | --- |
| Standalone runtime, one worker | `0` | `autometa run`, which makes it |
| Standalone runtime, `--workers n` | `1` to `n`, and `n + 1` onwards for a worker that replaces one that ended | `autometa run`, which makes it and forks every worker with it |
| Vitest | `VITEST_WORKER_ID`: one number for each test file's run | The Vitest plugin, which sets `AUTOMETA_RUN_ID` in the process that starts the workers; `autometa run` sets it too |
| Playwright | `TEST_WORKER_INDEX`: never reused | The loader's `register` entry, which sets `AUTOMETA_RUN_ID` in Playwright's runner process; `autometa run` sets it too |
| Jest | `JEST_WORKER_ID`: `1` to the pool's size, `1` with `--runInBand` | `autometa run` only. A bare `jest` has nothing that runs before its workers: set `AUTOMETA_RUN_ID` yourself, as below |

Under `autometa run`, every host shares one id, and it is the one the Messages stream carries. Without it:

- **Vitest and Playwright** share an id from their own setup, so `run.id` is the same in every worker, and a run's data can be found by it. It is not the id of a Messages stream, because `autometa` did not start one.
- **Jest** has no setup that runs in the process that starts the workers of a plain `jest` run, so each test file makes an id of its own. `unique.id()` still never collides, because every id carries 64 random bits, and `unique.int()` partitions by worker only as far as it shares an id: it is as safe as between two runs. `run.id` is the id of the test file, not of the run, so it cannot find a run's data. Give the run one id in a `globalSetup`, which Jest runs once in the process that starts the workers:

  ```ts title="jest.global-setup.ts" file=none reason="a file of the page's own, not a file of the example"
  import { randomBytes } from "node:crypto";

  export default function globalSetup(): void {
    // 16 lower-case letters and digits: a run id (8 to 32 of them) of 64 random bits.
    process.env.AUTOMETA_RUN_ID ??= randomBytes(8).toString("hex");
  }
  ```

Set `AUTOMETA_RUN_ID` on purpose to name a run, such as a CI build: 8 to 32 lower-case letters and digits, or [AM2537](../../reference/technical/error-codes.md#am2537). Two runs that share an id can make the same `unique.id()` values, so name each run once.

## Check it worked

Five feature files run on two workers, writing the Messages stream. The step logs the id of an order it names, the worker and the run:

```sh
pnpm exec autometa run --standalone --workers 2 --format messages:run.ndjson
grep -o '"testRunStarted":{"id":"[^"]*"' run.ndjson
grep -o 'order [0-9a-z-]* placed by worker [0-9]* of run [0-9a-z]*' run.ndjson | sort -u
```

```text
"testRunStarted":{"id":"14noens1eufe8"
order 14noens1eufe8-1-uqh6l-0 placed by worker 1 of run 14noens1eufe8
order 14noens1eufe8-1-uqh6l-1 placed by worker 1 of run 14noens1eufe8
order 14noens1eufe8-1-uqh6l-2 placed by worker 1 of run 14noens1eufe8
order 14noens1eufe8-2-45e78-0 placed by worker 2 of run 14noens1eufe8
order 14noens1eufe8-2-45e78-1 placed by worker 2 of run 14noens1eufe8
```

`run.id` is the id of `testRunStarted`, every id starts with it, then come the worker's number, the process's own text (the same for every id one worker made) and the count, which is new for each scenario's order. A second run prints another id.

## Related

- [`run` and `unique` in the world](../../reference/api/suite-tree-api.md#the-world)
- [`AUTOMETA_RUN_ID` and `AUTOMETA_WORKER`](../../reference/technical/cli.md)
- [AM2536](../../reference/technical/error-codes.md#am2536) and [AM2537](../../reference/technical/error-codes.md#am2537)
- [Start the services a run needs](../running/services-for-a-run.md)
- [HTTP placeholders](../http-and-apis/mapped-http-steps.md#2-placeholders-)
