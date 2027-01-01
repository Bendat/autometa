---
title: "One suite, two modes"
sidebar_label: "One suite, two modes"
description: "How the same scenarios run as a functional run and as a load, what a load times, and how far to trust its figures."
slug: /concepts/one-suite-two-modes
---

# One suite, two modes

The café's suite says that an order can be placed and the menu can be searched. Does that still hold when orders arrive all at once, how long does each one take, and how far can you trust the answer?

`autometa run` and `autometa perf` read the same features, steps, environments, fixtures and HTTP client. The first asks whether each scenario passes. The second runs the scenarios you choose again and again, on many virtual users, and measures them.

```mermaid
flowchart TD
    Suite["One suite: features, steps, fixtures, env, HTTP client"]
    Suite --> Run["autometa run"]
    Suite --> Perf["autometa perf"]
    Run --> Functional["each selected scenario: passed or failed"]
    Perf --> Load["@perf scenarios, over and over: timings, errors, thresholds"]
```

## What changes and what stays

An **iteration** is one run of one scenario in a load: its Background, hooks and steps, with a world and `state` of its own, as in a functional run.

| | `autometa run` | `autometa perf` |
| --- | --- | --- |
| Which scenarios | every one you select | those tagged `@perf`, or with a tag that starts `@perf:` |
| How often | once, plus any retries and repeats | as often as the model asks; retries, repeats and the quarantine file do not apply |
| The mix | each scenario | picked by weight, in a sequence fixed by a seed |
| Who runs it | the host the config names | the standalone runtime, whatever `runner` says |
| Where requests may go | wherever the suite sends them | checked against the origins the environment lists |
| What fails it | a failed scenario | a failed threshold, or a load that could not start or finish |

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
```

To `autometa run`, these are two ordinary scenarios: the tags mean something to `autometa perf` alone. The features stay about behaviour. Rates, users and bounds live in the environment, because they differ from one target to the next.

What the suite sets up once, it sets up once in each process: a `BeforeAll` hook or a worker-scoped fixture is shared by every virtual user in that process. Only the features and rules with a scenario in the load are set up: a `BeforeFeature` or `BeforeRule` hook of a feature that has no `@perf` scenario does not run, nor does its `AfterFeature` or `AfterRule`. The hooks outside every feature run as they always do.

### A Given is timed like any other step

Every step is timed, a `Given` included: when a scenario creates, reads and confirms, the write in its `Given` may be the very thing you are loading. A step that only gets ready says so on its definition, with [`{ perf: "setup" }`](../how-to/running/run-a-load-test.md#mark-the-set-up-steps). It still runs in every iteration, and its time and failures still count against the iteration, but it is listed quietly and its HTTP calls are not tabled.

### A load is never on by default

Four things have to be true before a request is sent under load:

1. You run `autometa perf`. No other command and no host starts a load.
2. The environment you name declares `perf`. `default` cannot, because every environment inherits it.
3. The request goes to an origin `perf.targets` lists. The list has no default.
4. The model keeps within the environment's [limits](#ceilings).

### Outcomes and timings are separate answers

An iteration that fails, on a step, an assertion or a hook, is counted as an error and the load goes on. Its time stays in the latency figures, so a service that starts to refuse orders quickly can look faster than one that serves them. Read latency beside the error rate, and bound both.

The load as a whole is judged by its [thresholds](../how-to/running/run-a-load-test.md#set-thresholds). With none declared, the run's error rate must stay below 1%. One check comes before all of that: each scenario runs once, untimed, and if one fails there the load does not start, since every iteration would fail with it.

## What is timed

| What | From and to | What is inside it |
| --- | --- | --- |
| **Iteration latency** | from when it was due to its end | any wait to start, hooks, fixtures and every step |
| **Iteration service time** | from its start to its end | the same, without the wait to start |
| **Step** | the step's own run | reading its table or doc string, and its code; not `BeforeStep` or `AfterStep` hooks |
| **Operation** | from the client sending a call to the call being over | any retries of that call, and the waits between them |
| **Outside requests** | a step's time less the time of its calls | test code, fixtures, assertions and waits |

All of these are read from the monotonic clock of the process that runs the iteration, so a change to the machine's time of day does not move them.

An **operation** is a call made with a client that `httpClient()` builds. A step that calls `fetch` itself has that time under outside requests. A step's time splits into one part for each operation it called, then outside requests, which shows whether a slow step is waiting on the service or on itself. Calls made in parallel can add up to more than the step took.

The smoke pass, the warm-up and the `BeforeAll` and `AfterAll` hooks are in none of these figures. Percentiles are read from histograms, within about 1% of the recorded time, and they do not add up: a scenario's p95 is not the sum of its steps' p95s.

## Coordinated omission

A **closed** loop sends its next request when the last one is answered. When the service stalls, the loop stops asking: the requests that would have been slow are never sent, and the figures describe a service that was asked less at its worst moment. The generator has coordinated with the target and omitted the bad news.

The way out is a schedule. In an open model, each arrival is due at a time the model fixes. In a closed model with `pacing`, so is each user's next iteration. Autometa measures an iteration's latency from that **due** time, however late it starts, so the wait a caller would have felt is in the figure. A closed model **without** pacing has no schedule: an iteration is due when the one before it ends, its latency is its service time (the terminal summary says so), and a stall shows only in the iterations that were in flight.

```mermaid
gantt
    title An arrival due while the service is stalled, with maxVus 5
    dateFormat ss.SSS
    axisFormat %S.%Ls
    section Service
    stalled                      :crit, 10.000, 12.000
    section The iteration
    waits for a free user        :10.500, 12.100
    runs                         :active, 12.100, 12.200
    section Its figures
    latency 1.7 s, from due      :done, 10.500, 12.200
    service time 0.1 s           :done, 12.100, 12.200
```

### A worked example

The café answers a menu search in 100 ms. A load sends 10 a second for a minute. At 10 seconds the service stalls for 2 seconds, and everything waiting on it is answered at 12.1 seconds. Here is the same stall, seen by four models:

| Model | Iterations | Over 150 ms | p99 latency |
| --- | --- | --- | --- |
| Closed, 1 user, no pacing | 580 | 1 | 100 ms |
| Closed, 10 users, `pacing: "1s"` | 600 | 30 | 2.1 s |
| Open, 10 a second, `maxVus: 30` | 600 | 20 | 1.5 s |
| Open, 10 a second, `maxVus: 5` | 589, and 11 dropped | 11 | 1.7 s |

The first row is coordinated omission: twenty searches that should have been sent never were, and one slow sample in 580 does not reach the p99. The p95 is 100 ms in every row, because the stall is a thirtieth of the minute: read the p99 and the maximum when a stall is what you are looking for.

### Late and dropped arrivals

In an open model, each arrival takes a free virtual user, and `maxVus` is the most there are.

- **None free:** the arrival waits, and starts **late**. Its wait is part of its latency.
- **Too many already waiting:** once as many arrivals wait as there are users, the next is **dropped** and counted. It never runs, so it has no latency and is not an error.

A closed model with `pacing` and a `duration` drops too. A user that falls behind runs its slots late, one after another. Those due before the duration ended that it never got to are dropped: it starts nothing after the end.

The last row of the table shows the cost: drops remove the worst samples, and the percentiles look better than the callers' experience was. Bound them with a threshold, `run: { dropped: "= 0" }`, and set `maxVus` above the arrival rate times the seconds an iteration takes when the service is slow. Here that is 10 a second for 2.1 seconds, or 21 users.

## Open and closed models

| | Closed | Open |
| --- | --- | --- |
| You set | users, then iterations or a duration, and optional pacing | arrivals a second, or stages that ramp them, and `maxVus` |
| A slower service gets | fewer requests | the same arrivals, which queue |
| It answers | How long does each take with N callers at work, and how much do they get through? | Does it keep up with R a second, and what happens to the callers still arriving when it does not? |
| Choose it when | each caller waits for an answer before asking again, as a till or a batch job does | callers arrive whether or not earlier ones were served, as customers on a website or a menu feed do |

With `pacing`, a closed model's users all start together, so their requests arrive in bursts. For an even stream, use an open model.

## Groups and periods

Some questions need two models at once: how does menu search hold up while the menu feed publishes new prices? [Groups](../how-to/running/scale-a-load-test.md#give-groups-of-scenarios-a-model-each) run side by side on one clock, each with its own scenarios, model, start and warm-up. [Periods](../how-to/running/scale-a-load-test.md#compare-periods) name stretches of that clock, keep figures for each, and compare them with the one you mark as the baseline.

```mermaid
gantt
    title One clock: a search group, a feed group and two periods
    dateFormat mm.ss
    axisFormat %M:%S
    section search group
    closed, 20 users              :00.00, 06.00
    section feed group
    warm-up                       :00.45, 01.00
    open, 200 a second            :active, 01.00, 06.00
    section Periods
    search alone (baseline)       :done, 00.00, 00.45
    search under the feed         :done, 01.30, 06.00
```

An iteration belongs to the period that the time it was **due** falls in. The gap between the two periods leaves the feed's arrival and settling out of the comparison. A load has no periods unless you declare them.

## The generator's limits

A load generator is a program on a machine, and it can run out before the service does. A response that has arrived then waits for the generator to get to it, and that wait is inside the time measured: the figures describe the generator, not the target.

### What one process drives

Virtual users are not threads or processes: one process runs them all on one event loop. A user waiting on the network costs little, so one process carries many. What costs is the work around each request: your step code, your fixtures, the HTTP client and the measuring. How far that goes depends on the suite and the machine. To cut the client's share, a load sends with the [undici transport](../reference/api/http-client.md#transports) unless told otherwise, which takes about half the CPU a request that `fetch` does.

### What Autometa watches

Each second of the measured load, the generator reads how long its event loop was held up. When that is 50 ms or more (p99) for five seconds in a row, the summary and the report say the load generator may be the bottleneck. It is a warning, not a verdict, and its absence proves nothing about the network in between or a short spike.

### Workers

[`--workers`](../how-to/running/scale-a-load-test.md#carry-more-users-with-workers) splits the model between processes on the same machine. Each drives its share by its own clock, and the main process adds up what they measured, so a percentile is one of the whole load and not an average of the workers'. Set-up runs once in each. A load has at least one virtual user for each worker, and it runs from one machine.

### Ceilings

A load above its [limits](../reference/technical/configuration.md#perf) does not start: 100 virtual users, 200 arrivals a second and 15 minutes, until the environment raises them. They are there so that a mistyped number is an error and not a flood. A closed model that only counts iterations has no length to check in advance, so it is stopped at the duration limit.

### Only the hosts you list

A load multiplies whatever the suite does: one wrong base URL becomes thousands of requests to a service that is not yours, or to a payment provider. So `perf.targets` lists where a load may go, with no default, not even the local machine. Each request is checked before it is sent, whether it comes from an Autometa HTTP client or a direct call to `fetch`, and so is each redirect it follows, hop by hop. One refusal [stops the load](../reference/technical/error-codes.md#am3601).

The check covers requests through `fetch` and Autometa's HTTP clients, redirects included. It does not cover `node:http`, `node:https` or other clients that open sockets themselves, such as a database driver or a message broker's client. A client given a transport of your own that follows redirects itself is checked before it sends, not at the redirects it follows.

## What a load leaves behind

The **load-summary record** is what to build on. It is JSON of a [fixed shape](../reference/technical/messages.md#autometa-media-types), written with `--format json:<path>` and attached to the Messages stream: the groups and periods, a histogram for each scenario, step and operation, the error groups, each threshold's outcome, the load over time and what the generator measured of itself. The terminal summary and the report's [Load tab](../reference/technical/report.md#the-load-tab) are readings of it for people, and their words and layout may change in any release. A script reads the record and the exit code.

## Where this shows up

- [Run your suite as a load test](../how-to/running/run-a-load-test.md): declare a load, set thresholds and read the results.
- [Measure a processing lag under load](../how-to/running/measure-processing-lag.md): time work the service finishes later.
- [`autometa perf`](../reference/technical/cli.md#autometa-perf): the options and exit codes.
- [The `perf` keys](../reference/technical/configuration.md#perf): every setting, its type and default.
- [Lifecycle and scopes](./lifecycle-and-scopes.md) and [Hosts](./hosts.md): what a world, a scope and the standalone runtime are.
