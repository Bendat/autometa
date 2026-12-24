---
title: "Measure a processing lag under load"
sidebar_label: "Measure processing lag"
description: "Time how long the service takes to finish work it accepted, with a step that polls, and gate it with a step threshold."
slug: /how-to/running/measure-processing-lag
---

# Measure a processing lag under load

Some work finishes after the request that started it. The café accepts an order at once, answers `202`, and the barista brews it afterwards: the order only becomes `ready` some time later. Under load, that time is often what matters most, more than how fast the café accepted the order.

A load measures it with a step that polls until the work shows up. This page shows how to write that step, how precise its time is, how to set a threshold on it, and how it reads in the summary and the report.

## Before you start

- A load you can already run: see [Run your suite as a load test](./run-a-load-test.md).
- A way to see the result of the work: a status to read, a record to look up, a search that finds it.

## Write the step that waits

The step polls until the result shows, and fails when it does not show in time. The café's example polls the order with the HTTP client's `poll` helper:

```gherkin
Feature: Ordering

  @perf
  Scenario: An order is ready soon after it is placed
    When I place an order for "Flat White"
    Then the order should eventually be "ready"
```

```ts
When("I place an order for {string}", async (item: string, { http, state }) => {
  state.ticket = (await http.route("orders").data({ item }).returns<{ ticket: string }>().post()).data.ticket;
});

Then("the order should eventually be {string}", async (status: string, { http, state, ensure }) => {
  const order = await http
    .route("orders", state.ticket)
    .returns<{ status: string }>()
    .poll({
      until: (response) => response.data.status === status,
      interval: 100,
      timeout: 10_000,
    });
  ensure(order.data.status).toStrictEqual(status);
});
```

The step's time is the lag: from when it starts polling to the first poll that sees the order ready. Write it as a step of its own, after the step that starts the work, so its time is the wait alone.

## Pick the poll interval

The step only sees the result when it polls, so its time is the lag plus up to one interval, and never less than the lag. With a 100 ms interval, an order that was ready after 420 ms is seen at the fifth poll, about 500 ms in.

So the step's percentiles are the lag's, rounded up to the interval. Poll at a tenth of the bound you want to hold, or finer: 500 ms or less for a 5 s bound, 100 ms for a 1 s bound. A finer interval sends more requests, and those requests are load too: at 100 ms, a lag of 2 s costs 20 status reads per order.

Keep the interval in the step's code, beside the poll. The report does not know it, so say it in the step's name or a comment when it is coarse.

## Set a threshold on the lag

A step is named by its definition's expression, so the bound holds wherever the step is used:

```ts
environments: {
  load: {
    perf: {
      targets: ["http://127.0.0.1:4000"],
      model: { kind: "open", rate: 20, duration: "5m", maxVus: 40 },
      thresholds: {
        steps: { "the order should eventually be {string}": { p95: "< 1s" } },
      },
    },
  },
},
```

The poll's own timeout (`timeout: 10_000` above) is not the threshold. Keep it well above the bound, so a slow order is measured as slow. A poll that times out fails the step: it stays in the latency figures, at about the timeout rather than the order's own time, and counts as an error too.

## Read it in the summary and the report

The step's line in the summary shows the lag's percentiles, and the threshold's line says whether it held:

```text
Thresholds
  ✗ step "the order should eventually be {string}" p95 < 1s  (1.55 s)
```

In the report, the step's wall time splits into its status reads and the time between them:

```text
The step's wall time, mean 1,000 ms: getOrder 200 (4 calls) · outside requests 800
```

A lag step spends most of its time between polls, so it is flagged **Outside requests**. For a lag step that is expected: the time outside requests is the wait for the service to finish the work, not slow test code. The status reads (`getOrder` above) are its operations, and their count says how many polls an order needed.

When the lag step fails its bound, the report compares its slowest iterations with its typical ones. If the slow ones make the same number of status reads in the same time, the reads are not the problem; the wait between them is.

## Related

- [Run your suite as a load test](./run-a-load-test.md): declare a load, tag scenarios, set thresholds.
- [Report: the Load tab](../../reference/technical/report.md#the-load-tab): how the report shows a step's time.
