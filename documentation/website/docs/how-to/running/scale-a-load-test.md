---
title: "Shape a load: groups, periods and workers"
sidebar_label: "Groups, periods and workers"
description: "Give groups of scenarios a model each, compare periods of a load, spread it over worker processes, and see what the target guard covers."
slug: /how-to/running/scale-a-load-test
---

# Shape a load: groups, periods and workers

One model on one process answers the first questions. This page is for the next ones: two kinds of load at once, figures for one stretch of a load against another, and more users than one process carries. It ends with what the guard on `targets` does and does not check.

## Before you start

- A load you can already run: see [Run your suite as a load test](./run-a-load-test.md).

## Give groups of scenarios a model each

Some questions need two kinds of load at once: how does the menu search hold up while prices arrive in a steady stream? One model cannot say that, since it picks every iteration from one mix. In place of `model`, declare `groups`. Each group has a tag expression that selects its scenarios, a model of its own, and, when you want it to join later, a `startAt` and a `warmUp`:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["src/features"], steps: ["src/steps"] },
  },
  environments: {
    load: {
      perf: {
        targets: ["http://127.0.0.1:4000"],
        groups: {
          feed: {
            select: "@feed",
            startAt: "45s",
            warmUp: "15s",
            model: { kind: "open", rate: 200, duration: "5m", maxVus: 50 },
          },
          search: { select: "@search", model: { kind: "closed", vus: 20, duration: "6m" } },
        },
      },
    },
  },
});
```

The scenarios are tagged `@perf` as before, and with whatever their group selects:

```gherkin title="src/features/ordering.feature"
@perf @search
Feature: Ordering

  Scenario: Read the menu
    When I read the menu

  Scenario: Search the menu
    When I search the menu for "espresso"
```

```gherkin title="src/features/menu-updates.feature"
@perf @feed
Feature: Menu updates

  Scenario: Change a price
    When the price of an espresso changes
```

`model` and `groups` are one or the other. A config with `model` behaves as a single group of every tagged scenario, named `default`: its header and report read as for one model, and its record has that one group.

A dry run says what each group will do:

```text
Load: the "load" environment, against http://127.0.0.1:4000
Groups: feed · open, 200 a second · starts 0:45 · measured from 1:00 · for 5m (up to 50 users) · 1 scenario
        search · closed, 20 users · starts 0:00 · for 6m · 2 scenarios
Limits: 70 of 100 users at the peak (0:45), 200 of 200 a second, 6m of 15m
Transport: undici (a client given its own transport keeps it)
Workers: 1 · repeat with --seed 1 --workers 1
Mix (seed 1):
  feed
    100.0%  Menu updates › Change a price
  search
     50.0%  Ordering › Read the menu
     50.0%  Ordering › Search the menu
Dry run: nothing was sent.
```

- **Each scenario of the load is in one group.** A scenario that two groups select, one that no group selects, and a group that selects none are refused before anything is sent ([AM3610](../../reference/technical/error-codes.md#am3610)). Narrowing the load with `-t` or a path can leave a group with nothing to run, which is refused too.
- **A weight is a share of its group.** `@perf:weight=3` makes a scenario three times as likely as another of its group. It moves nothing between groups.
- **The clock is the load's.** It starts after the untimed smoke run. A group waits until its `startAt`, runs its `warmUp` (or `perf.warmUp`) of its model unmeasured, then starts its measured schedule: the feed above puts load on the target from 0:45 and is measured from 1:00. The load ends when its last group ends.
- **The limits are of all of them at once.** The users and arrivals of the groups running at the same moment are added, warm-ups included, and a load whose peak is above a limit names the moment it would get there. Duration is up to the end of the last group, and a group that only counts iterations is stopped there.
- **The mix of a group does not move with the others.** Each picks its own sequence from the seed and its name, so changing one group leaves another's sequence as it was.
- **`--vus`, `--rate`, `--duration` and `--iterations` are refused**, since they set one model. Change the group's model in the config.

While it runs, the live line has a part for each group, the arrivals a second of an open one, and the users and p95 of a closed one:

```text
feed 198/s · search 20 users p95 212 ms · errors 0.1% · 2:14 of 6:00
```

The summary at the end of a load of two or more groups has a line for each, before the scenarios. It reads as the report's **Run details** row does, with the iterations the group ran and, when any failed, its errors:

```text
Groups
  feed · open, 200 a second · starts 0:45 · measured from 1:00 · for 5m · 60,000 iterations
  search · closed, 20 users · starts 0:00 · for 6m · 41,280 iterations · 12 errors
```

A load of one group has no `Groups` block.

The record lists the groups, each with its model, its `startAtMs` and `warmUpMs` as declared, when it was measured (`startMs` and `endMs`, on the load's clock), its scenarios and its iterations, and each scenario says its `group`, with its `share` of that group. A threshold on a scenario is judged over its group's measured time, so a `rate` bound on the feed is of the feed's five minutes, not the load's six. In the report, the line under the verdict says each group in a few words (`2 groups: feed open 200/s from 0:45, search closed 20 users`), **Run details** has a row for each (`feed · open, 200 a second · starts 0:45 · measured from 1:00 · for 5m`) and the arrival stages of each open one, **Scenarios** has a switch, `All · feed · search`, that narrows the list to a group, and a threshold on a scenario says which group it is in: `Scenario in search · from when the iteration was due`.

## Compare periods

"Search p95 is 480 ms" says little until you know what it is when nothing else is happening. Name stretches of the load in `perf.periods`, and each keeps figures of its own, so you can set bounds on one and compare it with another. This load searches the menu for six minutes, and a feed of new prices joins it after 45 seconds:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["src/features"], steps: ["src/steps"] },
  },
  environments: {
    load: {
      perf: {
        targets: ["http://127.0.0.1:4000"],
        groups: {
          feed: {
            select: "@feed",
            startAt: "45s",
            warmUp: "15s",
            model: { kind: "open", rate: 200, duration: "5m", maxVus: 50 },
          },
          search: { select: "@search", model: { kind: "closed", vus: 20, duration: "6m" } },
        },
        periods: {
          "search alone": { from: "0s", to: "45s", baseline: true },
          "search under the feed": { from: "1m30s", to: "6m" },
        },
        thresholds: {
          run: { errorRate: "< 1%" },
          periods: {
            "search under the feed": {
              operations: { searchMenu: { p95: "< 500ms" } },
            },
          },
        },
      },
    },
  },
});
```

`from` and `to` are times from the start of the load, after the untimed smoke run, in whole seconds. The header, on a dry run too, says them:

```text
Periods: search alone 0:00-0:45 (baseline) · search under the feed 1:30-6:00
```

- **An iteration belongs to the period the time it was due falls in**, from `from`, up to and not including `to`, however late it ran. One due at 0:44 that finished at 0:52 counts in `search alone`, with all eight seconds of its latency. Its steps and HTTP calls count in the same period.
- **Periods may leave gaps and may not overlap** ([AM3611](../../reference/technical/error-codes.md#am3611)). Here the minute in which the feed warms up and settles is in neither. The load's own figures still hold all of it.
- **There are no periods unless you declare them**: a warm-up, a stage or a group makes none.
- **One period at most is the `baseline`**, the one the report compares the others with. With none, the report sets the periods side by side.

### Set a threshold on a period

`thresholds.periods.<name>` takes the same `run`, `scenarios`, `steps` and `operations` as `thresholds`, and judges them on that period's figures only. A terminal line says which period:

```text
Thresholds
  ✓ run errorRate < 1%  (0.2%)
  ✗ operation "searchMenu" p95 < 500ms in search under the feed  (612 ms)
1 of 2 thresholds failed.
```

- A `rate` in a period is over the part of the period that was measured, and `dropped` counts the arrivals due in it.
- A period that nothing was due in, because the load was stopped before it opened, leaves its bounds not measured, which fails them.
- A `stopOnFail` bound in a period is checked only while the period is open, so a bound on a later period never stops the load early. Its `delay` is counted from the period's start, not the load's: with a period from `1m` and a `delay` of `30s`, the bound is first checked a minute and a half in.
- A name that `perf.periods` does not declare is refused before the load starts ([AM3606](../../reference/technical/error-codes.md#am3606)).

### Read the periods in the terminal

The summary at the end of the load has a `Periods` block, before the scenarios. With a baseline, each line compares one target with it: a scenario, a step or HTTP operation a threshold names, or the whole run when a bound is on its time. A target past a period's bound comes first, then the largest change.

```text
Periods
  search alone 0:00-0:45 (baseline) · search under the feed 1:30-6:00
  ✗ searchMenu p95 120 ms → 612 ms (×5.1) · search alone → search under the feed
    Ordering › Search the menu p95 131 ms → 630 ms (×4.8) · search alone → search under the feed
    Ordering › Read the menu p95 22.1 ms → 31.0 ms (×1.4) · search alone → search under the feed
    Menu updates › Change a price p95 not measured → 88.0 ms · search alone → search under the feed
```

- A line starts with `✗` when a threshold of a period on that target failed. The `Thresholds` lines below say which bound, and in which period. A rise alone marks nothing.
- The time compared is the one the target's bound is on, and `p95` when it has none. Errors are added, as `errors 0 → 3`, when either period had any.
- With three periods or more, a target's other comparisons follow it, indented.
- Five targets are listed, then `… and 3 more` counts the rest. The report has them all.

With no baseline, each line says each period's figure and compares nothing, and a target past a bound still comes first:

```text
Periods
  search alone 0:00-0:45 · search under the feed 1:30-6:00
  ✗ searchMenu · search alone p95 120 ms · search under the feed p95 612 ms
    Ordering › Read the menu · search alone p95 22.1 ms · search under the feed p95 31.0 ms
```

### Read the periods in the report

A load with periods has a **Periods** card in the report, which compares each target with the baseline. [Periods](../../reference/technical/report.md#periods) on the Load tab says how to read it.

The load-summary record has `periods`, each with its name, `fromMs` and `toMs`, and a latency histogram and error count for each scenario (`id` is its file and full name), and for each step definition and operation a threshold names; a threshold's outcome says its `period`.

## Carry more users with workers

One process carries many virtual users, since a user spends most of its time waiting on the network. When the summary says the load generator may be the bottleneck, spread the load over more processes with `workers` in the environment's `perf`, or `--workers` for one run (it overrides the config):

```bash
pnpm exec autometa perf -e load --workers 4
```

The header says so:

```text
Workers: 4 · repeat with --seed 1 --workers 4
```

What changes, and what does not:

- **Each worker carries a share of the model.** A closed model's users are split as evenly as can be: 10 users over 4 workers is 3, 3, 2 and 2. An open model's rate and `maxVus`, and the queue of arrivals waiting for a free user, are divided between them, and each worker starts a fraction of an arrival later than the one before, so their arrivals interleave.
- **The figures are of the whole load.** Each worker sends what it measured once a second; the summary, the live line, the thresholds and `stopOnFail` all read the sum.
- **The smoke iteration runs once**, in the main process, before any worker starts.
- **What belongs to the run happens once.** A `run` fixture is built once for the whole load, workers included, and `BeforeRun` and `AfterRun` each run once, all in the command's process, as they do for `autometa run --standalone --workers`. Each worker reads a copy of the fixture's value, which is data ([Share set-up data with every worker](./share-set-up-data.md)). A `BeforeRun` or `BeforeAll` hook that throws stops the load, and what was set up is still torn down, `AfterAll` and `AfterRun` included.
- **Each worker runs the set-up of its own.** A `BeforeAll` hook and a worker-scope fixture run once in each worker, and once in the main process for the smoke iteration: with `--workers 4`, five times. The load starts once every worker has run its set-up, all workers together, so a slow `BeforeAll` in one worker does not leave it behind the others, and the grace does not count the time set-up takes. A [`vu` fixture](./run-a-load-test.md#sign-in-once-per-virtual-user) runs once for each virtual user.

  So set-up that creates data must not collide between processes. `unique` is unique across the run's workers in every scope ([Every scope has its own names](../steps-and-data/unique-test-data.md#every-scope-has-its-own-names)), so a worker-scoped fixture that seeds with it gets its own value in each process:

  ```ts title="src/suite.ts" file=none reason="a fixture of the page's own, not a file of the example"
  import { defineEnv, defineSuite, e } from "@autometa/autometa";

  export const root = defineSuite({
    env: defineEnv({ CAFE_API_URL: e.url() }),
    fixtures({ fixture }) {
      return {
        // Seeded once in each process of the load: the main process and every worker get a table of their own.
        table: fixture(
          async ({ env, unique }) => {
            const id = unique.id("table");
            await fetch(new URL("/tables", env.CAFE_API_URL), { method: "POST", body: JSON.stringify({ id }) });
            return { id };
          },
          { scope: "worker" }
        ),
      };
    },
  });
  ```

- **The mix is picked per worker.** Worker k picks with the seed plus k − 1, so `--workers 1` picks exactly the sequence a load without workers does. The weights hold over the whole load; the order of scenarios depends on the seed and the worker count, which is why the header prints both as the flags that pick it again.
- **Each worker keeps to the targets.** A request a worker sends to an origin `perf.targets` does not list stops every worker, as it would stop a load without them.

With [groups](#give-groups-of-scenarios-a-model-each), each worker carries a share of every group. A group with fewer users than there are workers gives one to each of the first workers.

A load cannot have more workers than virtual users, those of every group together ([AM3607](../../reference/technical/error-codes.md#am3607)). A worker that ends before its share is done stops the load: the others are stopped, the figures so far are printed with a line that names the worker and what it said, the record's `stoppedBy` is `{ worker, error }`, and the command exits with `1`, or `8` when a threshold failed as well ([AM3608](../../reference/technical/error-codes.md#am3608)). A worker sends its figures before it tears down, so one that ends while tearing down is not such a loss: its share is counted, the others carry on, and it is listed with the [failed tear-downs](./run-a-load-test.md#sign-in-once-per-virtual-user) as `Teardown failed · worker 2`. The command exits with `1`, or `8` when a threshold failed as well.

## What the target guard covers

[`targets`](./run-a-load-test.md#declare-the-load-in-an-environment) lists the origins the load may reach. A request to any other origin is refused before it is sent, and the load stops ([AM3601](../../reference/technical/error-codes.md#am3601)).

The check covers requests through `fetch` and Autometa's HTTP clients, redirects included: each hop is checked before it is sent. It does **not** cover:

- an undici call given a dispatcher of its own, such as `request(url, { dispatcher })`;
- a `Client` or `Pool` set as the global dispatcher, which sends to its own origin whatever the request names;
- `node:http`, `node:https` or other clients that open sockets themselves;
- redirects followed inside a client: a client given a transport of your own that follows them itself (an axios one, say) is checked before it sends, not at each hop.

During a load the global dispatcher is a guard around yours. A dispatcher you set during a load, with `setGlobalDispatcher`, is put behind the guard when the next scenario, hook or step starts or ends. Code that sets one and sends with it in the same hook or step, through undici's `request()` say, is **not** checked: set it in a `BeforeAll`, or in an earlier step. A `fetch` call is checked either way.

This is checked with the `fetch` of Node 22.21 (undici 6.22), Node 22.23 (undici 6.29) and Node 24 (undici 7.30), and with your own undici 6.29, 7.30 or 8.14, its dispatcher set globally and its redirect interceptor composed onto it. Node 22.19, the oldest Node that Autometa supports, was not run.

The guard changes what your code can do with the global dispatcher:

- `getGlobalDispatcher()` returns the guard. It passes on `dispatch`, `close` and `destroy` only, so the helpers of the dispatcher behind it, such as a `MockAgent`'s `get()`, are not reachable. Set mocks up outside `autometa perf`.
- A `Request`'s own dispatcher (`new Request(url, { dispatcher })`) is not used. Give it to `fetch`'s second argument.
- Undici's redirect interceptor, composed onto the global dispatcher, does not follow: `request()` gets the `3xx` response back.
