---
title: "Run your suite as a load test"
sidebar_label: "Run a load test"
description: "Run the scenarios you already have as a load against a test environment, and read how each step and call held up."
slug: /how-to/running/run-a-load-test
---

# Run your suite as a load test

A scenario that orders a drink in one run can order a thousand in a minute. `autometa perf` runs the scenarios you tag `@perf` again and again, on many virtual users at once, and reports how long each scenario, each step and each HTTP call took, and how many failed. The steps are the ones your functional suite already runs: there is no second script to keep in step with the first.

This page shows how to declare a load in an environment, tag the scenarios it runs, start it, and read what it prints. [Flags](#flags) and [default limits](#default-limits) are listed in tables. [Shape a load](./scale-a-load-test.md) covers groups, periods and workers.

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

`targets` lists the origins the load may reach: scheme, host and port, and nothing else. A request to any other origin is refused before it is sent, and the load stops ([AM3601](../../reference/technical/error-codes.md#am3601)). The check is on before the support and step files are imported, in the command and in each worker, so a request one of them sends as it loads is refused too, and the load does not start. A leading `*.` takes in the subdomains of a host: `https://*.staging.example.test`.

The guard checks HTTP requests through `fetch` and Autometa's HTTP clients, redirects included, so a load refuses other hosts. It does not see everything: read [what the target guard covers](./scale-a-load-test.md#what-the-target-guard-covers) before you load with a client or dispatcher of your own.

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

The load must keep within its [limits](#default-limits). A load above a limit does not start.

A closed model that counts `iterations`, with no `duration`, has no length to check before it runs. It is stopped at the duration limit instead: no iteration starts after it, those running finish, and the figures so far are printed and recorded with a line that says so. Since it did not run its course, the command exits with `1`, or `8` when a threshold failed. Raise the limit, or ask for fewer iterations.

```text
The load reached its duration limit, 15m (environments.load.perf.limits.duration), so not every iteration ran.
```

To run several models side by side, each on its own scenarios, declare [groups](./scale-a-load-test.md#give-groups-of-scenarios-a-model-each) in place of `model`.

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
- **Each group has users of its own**, and so does [each worker](./scale-a-load-test.md#carry-more-users-with-workers). A worker that ends early cannot sign its users out.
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

### Flags

`autometa perf -e <environment> [paths...]` takes these. Paths narrow the load to the feature files, folders or globs you give.

| Flag | What it does |
| --- | --- |
| `-e, --environment <environment>` | The environment whose `perf` block declares the load. |
| `-c, --config <path>` | The path to the Autometa config file. |
| `-t, --tags <expression>` | Narrows the load with a tag expression. `@perf` still decides what is in it. |
| `-g, --group <group>` | Includes the module groups you name. Repeat it for more. These are not the load's `perf.groups`. |
| `-m, --module <module>` | Includes the modules you name. Repeat it for more. |
| `--vus <n>` | A closed model's virtual users, or an open model's most (`maxVus`). |
| `--rate <n>` | An open model's arrivals a second, held steady. |
| `--duration <duration>` | How long the load runs: `30s`, `5m`. |
| `--iterations <n>` | A closed model's iterations for each virtual user. |
| `--seed <n>` | The seed the mix is picked with. Default `1`. |
| `--workers <n>` | How many [processes](./scale-a-load-test.md#carry-more-users-with-workers) carry the load, each with its share of the model. Overrides `perf.workers`. Default `1`. |
| `--record-assertions` | Records the assertions of every iteration, not only the untimed run's. Latencies include the cost. |
| `--format <format>` | `json:<path>` writes the load-summary record. `messages[:path]` writes the Messages stream, by default to `reports/run.ndjson`. Repeat it for both. |
| `--dry-run` | Prints the environment, model and mix, and sends nothing. |

`--vus`, `--rate`, `--duration` and `--iterations` are refused for a load with [groups](./scale-a-load-test.md#give-groups-of-scenarios-a-model-each).

### Default limits

An environment raises or lowers them in `perf.limits`.

| Key | Default | When a load goes over |
| --- | --- | --- |
| `limits.vus` | 100 virtual users | It does not start ([AM3602](../../reference/technical/error-codes.md#am3602), exit code 2). |
| `limits.rate` | 200 arrivals a second | It does not start (AM3602, exit code 2). |
| `limits.duration` | 15 minutes, warm-up included | It does not start when its length is known (AM3602, exit code 2). A closed model that only counts `iterations` starts, and is stopped at the limit: it exits with `1`, or `8` when a threshold failed. |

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

The stream reads as a small functional run: each scenario's warm-up iteration is a test case with its steps, so a scenario that failed there shows like any failed scenario, and the load summary is attached at the end. The iterations of the load are not test cases, though a few are [kept as examples](../../reference/technical/report.md#read-an-example-iteration). The JSON file holds one record: the load's `groups`, each with its model as run (a load with one `model` is one group, named `default`), the seed, a latency histogram for each scenario, step and HTTP operation, the error groups and each threshold's outcome. Its shape is fixed by a JSON Schema, `LOAD_SUMMARY_SCHEMA` in `@autometa/messages`.

While the load runs, a terminal shows one line, rewritten every second: the virtual users, the iterations a second over the last second, the p95 and error rate so far, and how far the load has got:

```text
VUs 50 · 31.2 it/s · p95 212 ms · errors 0.4% · 4:12 of 10:00
```

It is cleared before the summary, and left out when the output is not a terminal, such as in CI.

During the load, an HTTP client your suite creates without a transport sends with the [undici transport](../../reference/api/http-client.md#transports), which takes about half the CPU a request that `fetch` does, so the generator can carry more virtual users before it is the bottleneck. A client given its own transport keeps it, and the header names which is used. A client a support or step file creates as it is imported takes the load's transport too: the transport is in place before the files load. To load with `fetch`, as functional runs send, set `transport: "fetch"` in the environment's `perf`.

The generator measures itself too. If its event loop was held up for 50 ms or more (p99) for five seconds in a row, the latencies it measured include its own queueing, and the summary says so in one line: the load generator may be the bottleneck. Run fewer virtual users, and check before reading the figures as the target's.

A scenario whose iterations started more than 50 ms after they were due says how many, as `12 iterations started more than 50 ms late`, and the report flags them as late starts. A start a few milliseconds late is timer jitter, the same delay the event loop gives anything, and is not counted. Later than 50 ms, the schedule itself slipped: an arrival waited for a free user (raise `maxVus`), a paced user's iterations took longer than its pacing, or the generator was overloaded. Either way, the latency counts from when the iteration was due.

With workers, the main process measures itself apart from them. It runs no iteration, so its own delay never reaches the latencies; when it fell behind merging the workers' figures, the summary and the report's Run details say that instead: the live line and the stop checks may lag, and the figures themselves still hold.

## Read it in the report

The Messages stream of a load builds into the same HTML report as a functional run, with a **Load** tab: run `pnpm exec autometa-report reports/load.ndjson`. The tab opens with the verdict, then shows where each step's time goes, the load over time and iterations kept as examples. [The Load tab](../../reference/technical/report.md#the-load-tab) says how to read each part.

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

## When a load ends with iterations still running

A load ends when it is stopped (Ctrl-C, a [`stopOnFail`](#set-thresholds) bound, a worker that ends early, the duration
limit), when something fails it, or when its schedule is over. It starts no more iterations then, and waits for those
still running for at most its grace, `perf.grace`: 30 seconds unless the environment says otherwise.

```ts title="autometa.config.ts"
environments: {
  load: {
    perf: {
      targets: ["http://127.0.0.1:4000"],
      model: { kind: "closed", vus: 10, duration: "5m" },
      grace: "10s",
    },
  },
},
```

- **An iteration still running when the grace runs out is abandoned.** The figures are of the iterations that ended,
  and the summary says how many were left, as the report does under its verdict. The record counts them in
  `abandoned`, and keeps the grace in `graceMs`:

  ```text
  2 iterations were still running when the 10 s grace ran out, and were abandoned.
  ```

  A request an abandoned iteration was still waiting on is cancelled once the grace and the tear-down are over,
  whether it went through a client or through `fetch`, so a response that never ends does not keep the command
  running.

- **The tear-down has the grace too.** One still running when it runs out is a teardown failure, named by the fixture
  or hook it was still in when that is known, and the load goes on to its summary:

  ```text
  Teardown timed out after the 10 s grace · fixture "session" · 1 worker · the figures are complete
    the tear-down was still running fixture "session" when the 10 s grace ran out
  ```

- **A failed load says why first.** The error that failed it is printed as any error is, with its exit code, and the
  iterations its grace abandoned on the line after it.

- **The set-up and the smoke pass have it too.** Interrupted before the load starts, a `BeforeFeature` hook or smoke
  iteration still running when the grace from the interrupt runs out is abandoned, and cancelled as an iteration's
  requests are. The tear-down then runs with its own grace, and the command exits with `130`, having measured nothing:

  ```text
  The load did not start: it was interrupted, and its set-up was still running when the 10 s grace ran out, and was abandoned.
  ```

With [workers](./scale-a-load-test.md#carry-more-users-with-workers), each worker has the grace, and a second more to
report. One still waiting then, on its iterations or its tear-down, is ended, and the record lists it in
`endedWorkers`. One still waiting on its iterations had not sent its last figures: its iterations are counted as its
last report saw them, so the count is at least that many, and what it measured since then is lost:

```text
At least 3 iterations were still running when the 10 s grace ran out, and were abandoned.
Worker 2 was ended after the 10 s grace with iterations still running: its figures since its last report are lost, and its teardown did not run.
```

One ended in its tear-down had sent its figures, so only its tear-down is said:

```text
Worker 2 was ended after the 10 s grace; its teardown did not finish.
```

A worker ended this way fails the load: the command exits with `1`, or `8` when a threshold failed, or `130` when it
was stopped with Ctrl-C. The report's verdict says `Failed` with the line above.

A short grace ends a stopped load sooner, and abandons more. `grace: 0` abandons whatever is running at once.

## Exit codes

| Code | When |
| --- | --- |
| 0 | The load ran its course and met its thresholds. |
| 1 | A scenario failed its untimed run, or a feature could not be loaded: the load did not start. Or the load did not run its course, and no threshold failed: a worker ended early, the grace ended a worker, or the duration limit stopped it. Or the load ran and something [failed to tear down](#sign-in-once-per-virtual-user) after it. |
| 2 | The command could not run as asked: no `perf` in the environment ([AM3603](../../reference/technical/error-codes.md#am3603)), nothing tagged ([AM3605](../../reference/technical/error-codes.md#am3605)), a limit ([AM3602](../../reference/technical/error-codes.md#am3602)), a threshold on something the load has not ([AM3606](../../reference/technical/error-codes.md#am3606)), a scenario no group or two groups select ([AM3610](../../reference/technical/error-codes.md#am3610)), periods the load cannot keep ([AM3611](../../reference/technical/error-codes.md#am3611)), or a request outside the targets ([AM3601](../../reference/technical/error-codes.md#am3601)). |
| 8 | A threshold failed. |
| 130 | Stopped with Ctrl-C. The figures so far are printed, once the [grace](#when-a-load-ends-with-iterations-still-running) is over. Ctrl-C while the config or the features are still loading ends the process at once, as any Node process ends, with nothing sent. |

The whole command is in the [CLI reference](../../reference/technical/cli.md#autometa-perf).

## Next

- [Shape a load: groups, periods and workers](./scale-a-load-test.md): give groups of scenarios a model each, compare periods, and carry more users.
- [The Load tab](../../reference/technical/report.md#the-load-tab): read the load's report.
