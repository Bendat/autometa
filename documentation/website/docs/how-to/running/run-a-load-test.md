---
title: "Run your suite as a load test"
sidebar_label: "Run a load test"
description: "Run the scenarios you already have as a load against a test environment, and read how each step and call held up."
slug: /how-to/running/run-a-load-test
---

# Run your suite as a load test

A scenario that orders a drink in one run can order a thousand in a minute. `autometa perf` runs the scenarios you tag `@perf` again and again, on many virtual users at once, and reports how long each scenario, each step and each HTTP call took, and how many failed. The steps are the ones your functional suite already runs: there is no second script to keep in step with the first.

This page shows how to declare a load in an environment, tag the scenarios it runs, start it, and read what it prints.

## Before you start

- A suite that runs with `pnpm exec autometa run --standalone`.
- A service to load that is yours to load: a local one, or a test environment sized for it. A load sends many requests a second, so never point it at a service you do not run.

## Declare the load in an environment

A load belongs to an environment of its own, never to `default`: every environment inherits `default`, so a load there would follow every run. Add an environment with a `perf` block:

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
        model: { kind: "closed", vus: 10, iterations: 50 },
      },
    },
  },
});
```

`targets` lists the origins the load may reach: scheme, host and port, and nothing else. A request to any other origin is refused before it is sent, and the load stops ([AM3601](../../reference/technical/error-codes.md#am3601)). A leading `*.` takes in the subdomains of a host: `https://*.staging.example.test`.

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

`model` says how the load runs:

- A **closed** model has a number of virtual users, `vus`. Each runs one iteration after another: `iterations` each, or for a `duration`. Add `pacing` to start each user's iterations at a steady interval, not as soon as the one before ends. A user still behind when the `duration` ends leaves slots unrun: the summary counts them as dropped, and a `dropped` threshold bounds them.
- An **open** model has arrivals: a `rate` a second for a `duration`, or `stages` that ramp it. Each arrival runs on a free virtual user, up to `maxVus`. An open model shows what a slow service does to the users still arriving, which a closed one hides.

```ts
environments: {
  load: {
    perf: {
      targets: ["http://127.0.0.1:4000"],
      model: {
        kind: "open",
        maxVus: 50,
        stages: [
          { duration: "30s", target: 20 },
          { duration: "2m", target: 20 },
          { duration: "15s", target: 0 },
        ],
      },
    },
  },
},
```

A stage moves the rate from the target before it (0 for the first) to its own, so this ramps up to 20 a second over 30 seconds, holds for two minutes and ramps down.

Every time in `perf` is a number of milliseconds or a string such as `"30s"` or `"1m30s"`: see [Durations under `perf`](../../reference/technical/configuration.md#durations-under-perf).

The load must keep within its `limits`: 100 virtual users, 200 arrivals a second and 15 minutes unless the environment raises them. A load above a limit does not start ([AM3602](../../reference/technical/error-codes.md#am3602)).

A closed model that counts `iterations`, with no `duration`, has no length to check before it runs. It is stopped at the duration limit instead: no iteration starts after it, those running finish, and the figures so far are printed and recorded with a line that says so. Since it did not run its course, the command exits with `1`, or `8` when a threshold failed. Raise the limit, or ask for fewer iterations.

```text
The load reached its duration limit, 15m (environments.load.perf.limits.duration), so not every iteration ran.
```

To run several models side by side, each on its own scenarios, declare [groups](#give-groups-of-scenarios-a-model-each) in place of `model`.

All the keys are in the [configuration reference](../../reference/technical/configuration.md#perf).

## Tag the scenarios to load

A scenario is in the load when it, or its feature, carries `@perf` or any tag that starts with `@perf:`. The rest of the suite is left out.

```gherkin title="src/features/ordering.feature"
Feature: Ordering

  @perf:weight=3
  Scenario: Order a drink
    Given the café is open
    When I order an espresso
    Then the order can be looked up

  @perf
  Scenario: Read the menu
    When I read the menu
    Then the menu lists drinks

  Scenario: Refund an order
    When I ask for a refund
    Then the refund is on its way
```

`@perf:weight=3` makes a scenario three times as likely to be picked as one of weight 1, the default. Here three iterations in four order a drink and one reads the menu; the refund is never run. An outline's weight is shared by its rows, so an outline with four rows counts as much as one scenario, not four.

`autometa verify` checks the tags before any load: a `@perf:` tag performance mode does not read is a warning ([AM1028](../../reference/technical/error-codes.md#am1028)), with the tag it likely meant (`@perf:wieght=3` is `@perf:weight=3`), and a weight that is not a number above 0 is an error ([AM3604](../../reference/technical/error-codes.md#am3604)). `autometa run` treats a tagged scenario as any other.

The mix is picked with a fixed seed, so two loads of the same suite run the same sequence. Pass `--seed` to pick another.

## Mark the set-up steps

Every step is timed. A step whose work is getting ready, rather than the thing under load, can say so: `{ perf: "setup" }` on its definition.

```ts title="src/steps/cafe.steps.ts"
Given("the café is open", { perf: "setup" }, async ({ http, ensure }) => {
  ensure((await http.route("menu").get()).status).toBe(200);
});
```

A set-up step still runs in every iteration, and its failures and time still count for the iteration. It is listed quietly under its scenario, kept out of the step rankings, and its HTTP calls are not counted as operations. See [the `perf` step option](../../reference/api/suite-tree-api.md).

## Sign in once per virtual user

What a user does once, such as signing in or opening a basket, is a fixture with the scope `vu`. A set-up step runs in every iteration; a `vu` fixture is built on a user's first read, kept for that user's iterations and torn down when the load ends. Outside a load it behaves as a [`worker` fixture](../../concepts/lifecycle-and-scopes.md#once-for-each-virtual-user).

```ts title="src/suite.ts" file=none reason="a fixture of the page's own, not a file of the example"
import { defineEnv, defineSuite, e, httpClient } from "@autometa/autometa";

export const root = defineSuite({
  env: defineEnv({ CAFE_API_URL: e.url() }),
  fixtures({ fixture, layers }) {
    return layers(
      { http: httpClient(({ env }) => ({ baseUrl: env.CAFE_API_URL }), { scope: "worker" }) },
      {
        // One signed-in session for each virtual user.
        session: fixture(
          async ({ http, unique, ensure, cleanup }) => {
            const signedIn = await http.route("sessions").data({ member: unique.id("maya") }).returns<{ token: string }>().post();
            ensure(signedIn.status).toBe(201);
            const cafe = http.header("authorization", `Bearer ${signedIn.data.token}`);
            cleanup.add("sign out", async () => {
              await cafe.route("sessions", "current").delete();
            });
            return { cafe };
          },
          { scope: "vu" }
        ),
      }
    );
  },
});
```

A scenario reads it as it reads any fixture. Read it first in a set-up step, so that the sign-in is listed as set-up rather than as part of the first step that needs the session:

```ts title="src/steps/session.steps.ts" file=none reason="steps of the page's own, not a file of the example"
import { root } from "../suite";

root.Given("Maya is signed in", { perf: "setup" }, ({ app }) => {
  void app.session;
});

root.When("Maya adds an espresso to the basket", async ({ app, ensure }) => {
  const added = await app.session.cafe.route("basket").data({ drink: "espresso" }).post();
  ensure(added.status).toBe(201);
});
```

- **The sign-in is timed where it happens**, in the step that first reads the fixture, and so in that iteration's latency: it is what a first visit costs. In a set-up step it stays out of the step rankings and the operations. Without one, it is part of the first step that reads it, and can show in that step's highest percentiles.
- **`warmUp` signs users in before the measuring starts.** A user keeps their fixtures from the warm-up into the load.
- **The smoke iteration is a user of its own**, so a closed model of 10 users signs in 11 times.
- **In an open model** a user signs in the first time an arrival is given to them. A free user is used again before a new one is, so only as many sign in as are busy at once.
- **A sign-in that fails fails that iteration**, and the same user tries again in their next one.
- **Each group has users of its own**, and so does [each worker](#carry-more-users-with-workers). A worker that ends early cannot sign its users out.
- **A sign-out that fails does not lose the figures.** They are printed and recorded as usual, and the command exits with `1`, or `8` when a threshold failed as well. A line after them names what failed to tear down, with each different error under it, the report shows the same in red, and the record lists it in `teardownFailures`. The same goes for an `AfterAll` hook and for a `worker` or `feature` fixture. A count is of the load's own users (`vu`) or worker processes (the rest); the untimed run is not one of them, and the line says when it failed too, or alone. A `run` fixture and an `AfterRun` hook end once for the whole load, so their line counts no one (`Teardown failed · fixture "menu" (run) · the figures are complete`), and the record's `count` is `1`. A hook's entry in the record holds its kind as `hook` (`afterRun`, `afterAll`, `afterFeature`, `afterRule`) beside its `name`, so this holds for an `AfterRun` hook with a name of its own:

  ```text
  Teardown failed · fixture "session" (vu) · 10 users · and the smoke pass · the figures are complete
  ```

  A scenario fixture is torn down inside its iteration, so one that fails there fails that iteration and is counted with the load's errors.

## Start the load

Check what it would do first. `--dry-run` loads the config and the features, prints the plan and sends nothing:

```bash
pnpm exec autometa perf -e load --dry-run
```

```text
Load: the "load" environment, against http://127.0.0.1:4000
Model: closed: 10 virtual users, 50 iterations each
Limits: 100 virtual users, 200 a second, 15m
Transport: undici (a client given its own transport keeps it)
Workers: 1 · repeat with --seed 1 --workers 1
Mix (seed 1):
   75.0%  Ordering › Order a drink
   25.0%  Ordering › Read the menu
Dry run: nothing was sent.
```

Then run it:

```bash
pnpm exec autometa perf -e load
```

Before the load, each scenario runs once, untimed. If one fails there, every iteration would fail too, so the load does not start and the command exits with 1. Then the load runs, and the command prints what it measured.

The first seconds of a load are often slow while connection pools fill and caches warm. To leave them out, set `warmUp`: the model runs that long unmeasured first, then the measured load starts from the beginning of the model. The warm-up counts toward the duration limit.

```ts
perf: {
  targets: ["http://127.0.0.1:4000"],
  model: { kind: "closed", vus: 10, duration: "2m" },
  warmUp: "15s",
},
```

`--vus`, `--rate`, `--duration` and `--iterations` override the model for one run, within its limits:

```bash
pnpm exec autometa perf -e load --vus 20 --duration 2m
```

Paths, `-t`, `-g` and `-m` narrow the load as they narrow a run. They can only take scenarios out: what is not tagged `@perf` never joins. Retries and repeats do not apply, since each iteration runs once. Nor does the [quarantine file](../../reference/technical/quarantine.md): a quarantined scenario runs as any other, fails the warm-up as any other, and every failed iteration is an error. The header says which: `quarantine is ignored under load: <scenario>`.

## Read the result

```text
500 iterations in 6.12 s, 81.7 a second (seed 1)

Latency is service time: a closed model without pacing has no schedule (see one suite, two modes).
Scenarios (latency from when each iteration started)
  Ordering › Order a drink
       374  p50 61.2 ms    p95 118 ms     p99 164 ms      4 failed
    Example: worker 1, VU 3, 164 ms · open it in the report
  Ordering › Read the menu
       126  p50 12.4 ms    p95 22.1 ms    p99 30.5 ms

Steps
  Ordering › Order a drink
    Given the café is open  (set-up)
         374  p50 9.8 ms     p95 18.2 ms    p99 25.0 ms
    When I order an espresso
         374  p50 38.1 ms    p95 80.4 ms    p99 121 ms      4 failed
```

A scenario's latency runs from when its iteration was due, not from when it began. With `pacing` or an open model, if the service slows down and the virtual users fall behind, the wait shows up as latency and is not hidden. A closed model without `pacing`, as here, has no schedule: its latency is its service time, and the summary says so. See [one suite, two modes](../../concepts/one-suite-two-modes.md).

Under the scenarios come the steps of each, then the HTTP calls, grouped by operation when the client has a spec and by step otherwise, then the errors, each with how often it happened.

To keep what a load measured, for a CI artifact or to compare two loads, write the summary record as JSON, or the whole Messages stream:

```bash
pnpm exec autometa perf -e load --format json:reports/load.json
pnpm exec autometa perf -e load --format messages:reports/load.ndjson
```

Each path is relative to the folder you run from, as for `autometa run`. `--format messages` with no path writes `reports/run.ndjson` there.

The stream reads as a small functional run: each scenario's warm-up iteration is a test case with its steps, so a scenario that failed there shows like any failed scenario, and the load summary is attached at the end. The iterations of the load are not test cases, though a few are [kept as examples](#read-an-example-iteration). The JSON file holds one record: the load's `groups`, each with its model as run (a load with one `model` is one group, named `default`), the seed, a latency histogram for each scenario, step and HTTP operation, the error groups and each threshold's outcome. Its shape is fixed by a JSON Schema, `LOAD_SUMMARY_SCHEMA` in `@autometa/messages`.

While the load runs, a terminal shows one line, rewritten every second: the virtual users, the iterations a second over the last second, the p95 and error rate so far, and how far the load has got:

```text
VUs 50 · 31.2 it/s · p95 212 ms · errors 0.4% · 4:12 of 10:00
```

It is cleared before the summary, and left out when the output is not a terminal, such as in CI.

During the load, an HTTP client your suite creates without a transport sends with the [undici transport](../../reference/api/http-client.md#transports), which takes about half the CPU a request that `fetch` does, so the generator can carry more virtual users before it is the bottleneck. A client given its own transport keeps it, and the header names which is used. To load with `fetch`, as functional runs send, set `transport: "fetch"` in the environment's `perf`.

The generator measures itself too. If its event loop was held up for 50 ms or more (p99) for five seconds in a row, the latencies it measured include its own queueing, and the summary says so in one line: the load generator may be the bottleneck. Run fewer virtual users, and check before reading the figures as the target's.

With workers, the main process measures itself apart from them. It runs no iteration, so its own delay never reaches the latencies; when it fell behind merging the workers' figures, the summary and the report's Run details say that instead: the live line and the stop checks may lag, and the figures themselves still hold.

## Read it in the report

The Messages stream of a load builds into the same HTML [report](../../reference/technical/report.md) as a functional run, with a **Load** tab beside the others:

```bash
pnpm exec autometa perf -e load --format messages:reports/load.ndjson
pnpm exec autometa-report reports/load.ndjson
```

The tab opens with the verdict. When every threshold held and something is still worth a look, one line says so, and the count is a button that lists the scenarios concerned:

```text
Passed   All 4 thresholds held · 1 scenario flagged
```

When a threshold failed, one card shows the one furthest past its bound, with the evidence for it, and a line such as `and 2 more failed` for the rest.

Open **Scenarios**, then a scenario, to see how long its iterations took and where each step's time goes. A step's line adds up: its HTTP calls by operation, then the time outside requests, which is your test code, fixtures, assertions and waits.

```text
Then the order is ready within 3 minutes
The step's wall time, mean 1,000 ms: getOrder 200 (4 calls) · outside requests 800
getOrder · 400 calls · p95 68 ms · 200 × 400
```

A step with half or more of its time outside requests is flagged, as here: the service is not what that step is waiting on. A step that polls until work finishes is flagged the same way, and there the wait is the point: see [Measure a processing lag under load](./measure-processing-lag.md).

Each level's figures measure something different, and the report says which beside them:

| Level | What is timed |
| --- | --- |
| Scenario | From when the iteration was due. |
| Step | The step's wall time. |
| Operation | The request, as the client timed it. |

Percentiles do not add up. A scenario's p95 is the p95 of its own iterations, not the sum of its steps' p95s.

The chart under a scenario shows how long each iteration took, faster on the left. Its time scale grows: each bar spans more time than the one before. Lines mark p50, p95, p99 and the threshold's bound, if there is one. Hover a bar, or reach the chart with Tab and move with the arrow keys, Home and End, to read it: `95–121 ms · 76 iterations (13%)`. A step's **Distribution** row opens the same chart for that step, on the same scale. The load keeps counts per time range, not each iteration, so a bar cannot filter the list.

A step's bar also says what its iterations spent their time on, on average: `1.32–1.67 s · 11 iterations (11%) · getOrder 200 ms · outside requests 1.27 s`. Under a step's chart, and under any step that failed or is flagged, two bars on one time scale compare the slowest iterations with the typical ones:

- **Typical (around p50)** is the iterations from p40 to p60.
- **Slowest 5%** is those past p95, or **Over the bound** when a threshold bounds the step's time.

Each part has its own colour and is named with its time beside the bar. When the slow iterations spend their time as the typical ones do, with no part's share 10 points apart, the bars are left out: nothing to see. Here the step's own code, not the request, makes the slow iterations slow:

```text
Typical (around p50)   22 iterations · 713 ms mean
  getOrder 571 ms · outside requests 143 ms
Over the bound         20 iterations · 1.35 s mean
  getOrder 200 ms · outside requests 1.15 s
```

The figures are means within the time ranges the load keeps, so they add up to the bar. A percentile is never split into parts: a p95 is not the sum of its parts' p95s.

### Read an example iteration

Figures say how often something was slow or failed, not what happened when it did. For that, a load keeps a few iterations of each scenario in full:

- the **three slowest**, by latency;
- the **first three that failed** with each error, for up to ten errors;
- one **typical** one, close to the median (p50). Each worker holds a few candidates near the median as it runs, and the closest is taken at the end. If that one is already kept as slow or failed, no other is added.

Every iteration is listed once: a failed one that is also among the slowest is shown as both. A scenario has 34 at most, and a load 300 at most, in 2 MB of the record at most. When a load has more, every scenario's slowest one, its first failure of each error and its typical one are kept before anyone's second. While it runs, each process holds 4 MB of candidates at most, giving up the lowest ranked first, so a load of many scenarios with long output takes no more memory than one with few. An example given up is not replaced by a later, lower one. So under heavy failure a scenario may keep fewer examples. With [workers](#carry-more-users-with-workers), they are chosen across all of them.

An example shows its steps and hooks, their times, attachments and errors, but not the list of what each step asserted: only the smoke pass records its assertions. Finding where an assertion was written costs more, over a load, than many steps take, so warm-up and the load itself leave the records out. A failed assertion's error still names what failed.

For debugging, every iteration can record. Set `assertionRecords: "all"` in the environment's `perf`, or pass `--record-assertions` to record them for one run:

```ts title="autometa.config.ts"
environments: {
  load: {
    perf: {
      targets: ["http://127.0.0.1:4000"],
      model: { kind: "closed", vus: 2, iterations: 20 },
      assertionRecords: "all",
    },
  },
},
```

```bash
pnpm exec autometa perf -e load --record-assertions
```

The examples then list what each step asserted. It costs CPU an iteration, and the latencies include it: the load's header says `Assertion records: every iteration` under the transport, and the terminal summary and the report's Run details say so.

Nothing to set: every load keeps them. The terminal summary names one under each scenario that failed, or whose bound did, on the scenario, one of its steps or one of its calls:

```text
  Ordering › Order a drink
       374  p50 61.2 ms    p95 118 ms     p99 164 ms      4 failed
    Example: worker 1, VU 3, 164 ms · open it in the report
```

To open it, write the Messages stream (`--format messages:reports/load.ndjson`) and build the report from it. A run that writes no Messages stream says so on the line instead: `· write the report with --format messages:<path> to open it`. In the report, open **Scenarios**, a scenario and then **Examples**; or **Errors**, and **Examples** under an error. Each row says why the iteration was kept, what went wrong, when it started and how long it took:

```text
Failed  Slowest                                                  2.41 s  Open
ensure(received).toBe(expected)
Started 1:12 in · worker 2, VU 3
```

The card of a failed threshold has **Open an example**:

| The bound | What it opens |
| --- | --- |
| A time, on a scenario | The scenario's slowest example. |
| A time, on a step or an operation | The slowest example that ran the step, or made the call. |
| A time, on the whole run | The slowest example of all. |
| Errors or error rate | The first example that failed there: of the scenario, at the step, having made the call, or of the run. An operation that failed no iteration opens the slowest that called it. |

A bound on the rate or on dropped arrivals is about no one iteration, and has no link. The card of a load that stopped early has a link to a failure too.

**Open** shows the iteration as the report shows any scenario: its steps and hooks with their status and duration, the error on the step that failed, what was logged, and the [HTTP exchanges](../../reference/api/http-client.md#the-exchange-ledger). A line above the steps says when it was due and when it started, its latency and service time, and the worker and virtual user that ran it:

```text
due 72.1 s · started 72.4 s · latency 2.41 s (service 2.11 s) · worker 2, VU 3 · group default
```

To see what was sent and received, not only that a request was made, turn on `capture` for [the client](../../reference/api/http-client.md#the-httpclient-fixture), and [mask by name](../../reference/api/http-client.md#masking-by-name) what must not be written down:

```ts
http: httpClient(({ env }) => ({
  baseUrl: env.CAFE_URL,
  capture: true,
  mask: { headers: ["x-loyalty-pin"], fields: ["loyaltyCard"] },
})),
```

```text
POST http://127.0.0.1:4000/orders
> x-loyalty-pin: ‹masked›

{"drink":"espresso","loyaltyCard":"‹masked›"}

503 Service Unavailable (3 ms)
```

An example is masked like every other output, in the process that ran the iteration, so neither the record nor the report holds a declared secret or a masked header or field. It is still a copy of real requests and responses: treat a load's record and report as you treat a functional run's.

**A load's logs and console output are kept only in its examples.** In the warm-up and the load, a step's `log` and `console.log` calls print nothing: printing would cost the generator time and bury the progress line. The untimed pass before the load, which runs each scenario once, prints its console output as it always did, so you can debug a scenario with `console.log` there. That output is printed as written, without masking.

### Read the load over time

**Over time** shows what a verdict cannot: whether the latency climbed when the feed started, whether the planned rate was reached, and when the errors came. It opens by itself for a load with [groups](#give-groups-of-scenarios-a-model-each) or [periods](#compare-periods); for a load with one model, open it.

It has two charts on one time axis:

- **Completed a second**, a line for each group. An open model also has its planned rate, dashed: where the solid line stays under it, the load was not delivered.
- **p95**, a line for each target a [threshold](#set-thresholds) bounds by a time, with the bound dashed in the text colour, or red when it failed. With no such threshold, the scenarios have the lines: the four slowest of them.

Each period is shaded and named, each group's start is marked, and an amber tick under the axis marks a window with errors or dropped arrivals. Point at the chart, or Tab to it and move with the arrow keys, Home and End, to read one window:

```text
1:40–1:41 · in search under the feed · search 20 users · feed 201/s · searchMenu p95 470 ms
```

A window is one second for a load of up to ten minutes, and wider for a longer one, so there are 600 at most. The width is set before the load starts, from its planned length. A load with none, such as one that counts iterations, takes it from [`limits.duration`](../../reference/technical/configuration.md), 15 minutes by default, so its windows are two seconds or more; one that ends long before a high limit has coarse windows, and **Run details** says how wide they are. Its p95 is of what ended in it, so a window with few iterations is a rough figure: judge the load by the thresholds, which are over the whole run or a period. The chart does not narrow the tables to a time range.

## Set thresholds

A load passes or fails on its thresholds: bounds on the run, a scenario, a step or an HTTP call. Declare them in the environment's `perf` block:

```ts
environments: {
  load: {
    perf: {
      targets: ["http://127.0.0.1:4000"],
      model: { kind: "closed", vus: 10, iterations: 50 },
      thresholds: {
        run: { errorRate: "< 1%", rate: ">= 50" },
        scenarios: { "Ordering › Order a drink": { p95: "< 300ms" } },
        steps: { "I order an {word}": { p99: "< 500ms" } },
        operations: { createOrder: { errorRate: "< 0.5%" } },
      },
    },
  },
},
```

- A scenario is named as the summary shows it, with its feature: `"Ordering › Order a drink"`. When two features have a scenario of that name, the load refuses the bare name ([AM3609](../../reference/technical/error-codes.md#am3609)): name the one you mean with its file, as `"features/kiosk.feature: Ordering › Order a drink"`. That form is always accepted, and the record keeps the file each scenario threshold resolved to.
- A step is named by its definition's expression, so a bound holds wherever the step is used and whatever its arguments.
- An operation is named by its `operationId` when the client has a spec, else by method and path template, else by the step and method, as the summary's HTTP section lists it.

With no thresholds, the run's error rate must stay below 1%. After the figures, the command prints each threshold with what was measured:

```text
Thresholds
  ✓ run errorRate < 1%  (0.4%)
  ✓ run rate >= 50  (81.7 a second)
  ✗ scenario "Ordering › Order a drink" p95 < 300ms  (318 ms)
  ✓ step "I order an {word}" p99 < 500ms  (164 ms)
  ✓ operation "createOrder" errorRate < 0.5%  (0.3%)
1 of 5 thresholds failed.
```

A failed threshold makes the command exit with `8`, so a CI job fails on it. To stop a load that is already failing instead of running it to the end, write the bound as an object with `stopOnFail` (k6 calls it `abortOnFail`):

```ts
thresholds: {
  run: { errorRate: { below: "5%", stopOnFail: { delay: "1m", hold: "15s" } } },
},
```

From a minute in, the bound is checked once a second on the figures so far, the same figures the verdict at the end uses. The load stops only when the bound has failed on every check for 15 seconds, so one slow second (a pause, a p99 over a handful of calls) does not stop it, and a check it passes starts the count again. When it stops, no new iteration starts, the figures so far are printed with a line that names the bound and how long it had been failing, and the command exits with `8`. Every metric is checked this way, `dropped` included: a load that has started dropping arrivals stops once its `dropped` bound has failed for its hold, rather than at the end. `stopOnFail: true` takes a 30 second delay and a 10 second hold. A scenario or step that the load does not have is refused before the load starts ([AM3606](../../reference/technical/error-codes.md#am3606)). The metrics and their units are in the [configuration reference](../../reference/technical/configuration.md#perf).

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

A load with periods has a **Periods** card under the verdict, and under the failed threshold when there is one. With a baseline it has a row for each scenario, for each step and HTTP operation a threshold names, and for the whole run when a bound is on its time. A row past a period's bound comes first, then the largest change:

```text
searchMenu    Request · search alone → search under the feed    p95 120 ms → 480 ms (×4.0)
```

A rise is not a failure by itself: a row is red only when a bound on that period failed. Five rows show, and a line opens the rest. With no baseline, each row says each period's figure and compares nothing. A period's threshold says its period wherever it is listed (`Request · in search under the feed`). The charts and the scenario list stay the whole load's.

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
- **Each worker runs the set-up of its own.** A `BeforeAll` hook and a worker-scope fixture run once in each worker, and once in the main process for the smoke iteration: with `--workers 4`, five times. A [`vu` fixture](#sign-in-once-per-virtual-user) runs once for each virtual user.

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

A load cannot have more workers than virtual users, those of every group together ([AM3607](../../reference/technical/error-codes.md#am3607)). A worker that ends before its share is done stops the load: the others are stopped, the figures so far are printed with a line that names the worker and what it said, the record's `stoppedBy` is `{ worker, error }`, and the command exits with `1`, or `8` when a threshold failed as well ([AM3608](../../reference/technical/error-codes.md#am3608)). A worker sends its figures before it tears down, so one that ends while tearing down is not such a loss: its share is counted, the others carry on, and it is listed with the [failed tear-downs](#sign-in-once-per-virtual-user) as `Teardown failed · worker 2`. The command exits with `1`, or `8` when a threshold failed as well.

## Exit codes

| Code | When |
| --- | --- |
| 0 | The load ran its course and met its thresholds. |
| 1 | A scenario failed its untimed run, or a feature could not be loaded: the load did not start. Or the load did not run its course, and no threshold failed: a worker ended early, or the duration limit stopped it. Or the load ran and something [failed to tear down](#sign-in-once-per-virtual-user) after it. |
| 2 | The command could not run as asked: no `perf` in the environment ([AM3603](../../reference/technical/error-codes.md#am3603)), nothing tagged ([AM3605](../../reference/technical/error-codes.md#am3605)), a limit ([AM3602](../../reference/technical/error-codes.md#am3602)), a threshold on something the load has not ([AM3606](../../reference/technical/error-codes.md#am3606)), a scenario no group or two groups select ([AM3610](../../reference/technical/error-codes.md#am3610)), periods the load cannot keep ([AM3611](../../reference/technical/error-codes.md#am3611)), or a request outside the targets ([AM3601](../../reference/technical/error-codes.md#am3601)). |
| 8 | A threshold failed. |
| 130 | Stopped with Ctrl-C. The figures so far are printed. |

The whole command is in the [CLI reference](../../reference/technical/cli.md#autometa-perf).
