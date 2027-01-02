---
title: "Build a report, with history"
sidebar_label: "Build a report"
description: "Turn a run into one HTML report that shows groups and modules and compares each run with the ones before it."
slug: /how-to/ci-and-reporting/build-a-report
---

# Build a report, with history

This page turns a run into one HTML file you can open in a browser, with the project's groups and modules and a history of earlier runs.

[See a sample report](../../reference/technical/sample-reports.md).

## Before you start

You have a suite that passes or fails under `pnpm exec autometa run --standalone`. The commands below were run on `examples/cafe-guide` in the Autometa repository, the finished project of the [café guide](../../guide/part-1/the-cafe.md).

## 1. Install the report

```bash
pnpm add -D @autometa/report
```

## 2. Run the suite and write the Messages file

```bash
pnpm exec autometa run --standalone --format messages
```

This writes `reports/run.ndjson`, the [Messages stream](./messages-stream.md) the report reads. Carry on when scenarios fail: the report of a failing run is the one you need most.

## 3. Save the project listing

```bash
pnpm exec autometa list --json --groups --modules --features > reports/project.json
```

The stream says which feature file a scenario is in, not which group or module the file belongs to. Without this file the report shows features only. Skip this step, and `--project` below, if your project has no groups.

## 4. Build the report and add the run to a history

```bash
pnpm exec autometa-report reports/run.ndjson --project reports/project.json --history reports/history.jsonl --append
```

`--history` names a file with one line for each run. A file that is not there yet is an empty history. `--append` writes this run into it; a run that is already there is replaced, not repeated. Keep the file from one run to the next, or every report has one run in it. On a CI runner that means storing it somewhere: see [Keep report history on GitHub Pages](./keep-report-history-on-github-pages.md).

For a pull request, leave `--append` out. The report then compares the run with the history and leaves the file as it was.

## Check it worked

The command prints where the report is, its size and its totals, then what it did with the history. The path is printed in full; here the project's folder is written as `.`:

```text title="output" output=howto-report
Wrote ./reports/run.html (301 KB): 26 scenarios, 24 passed, 0 failed, 1 held.
History: wrote reports/history.jsonl, 1 run.
```

Open `reports/run.html`. The café's run passes, and the report says so. The voucher scenario, which [`autometa.quarantine.json`](../running/quarantine-a-scenario.md) holds, is counted as [held](../../reference/technical/report.md#quarantined-scenarios), not as failed: it failed, and the run did not fail for it.

## See where a scenario's time went

Open a scenario and choose **Timeline**, beside **Steps**. The page still opens on the steps. The tab is there when there is something to compare: at least two steps or hooks ran, or one of them made at least two HTTP requests. A scenario that is a single step with a single request has no tab, as its **Steps** tab already says it all.

The view is a chart with one row for each hook and step, in the order they ran, and a time axis across the top that starts at the scenario's start. The hook or step is named on the left, with the same status mark as on the **Steps** tab, a grey bar shows when it ran and for how long, and its duration is on the right. Under a step that made HTTP requests there is one indented row for each: its method, its path and its status, and a blue bar from the moment the request started to the end of its response. Two requests made at the same time have bars that overlap. A key under the chart names the marks it uses.

For example, a `When` step that took 2.3 seconds and asked two services for something has two blue bars inside the stretch of its grey one: one that lasted 1.4 seconds, then one that lasted 700 milliseconds. What is left of the grey bar is time the step spent outside those requests. An error status is amber when the step passed; in a failed step the step's own mark says so.

Three or more requests in a row with the same method and path, such as a step that polls until an order is ready, share one row: `GET /orders/{id} × 40`, with the slowest request's time and, on the right, the time from the start of the first to the end of the last. Its bar is a strip with a tick where each request started. A request that ended with an error status, or with no response, is marked on the strip by a taller amber tick with a diamond, and the row says how many there are. **Show calls** opens the row into one row for each request, and **Hide calls** folds it again. Requests to different paths that take turns are not folded. A path counts as the same when its template is, so give a path parameter its template (`/orders/{id}`); ids written into the path keep their requests apart.

The **Steps** tab folds the same runs in a step's list of exchanges, so a polling step shows one line: `GET /orders/{id} × 40`, the slowest request's time and, only when some ended with an error status or no response, how many are flagged. If a panel has notes under any of those exchanges, the line says how many (`· 2 notes`). **Show calls** opens the line into the 40 exchanges, each where it was, and **Hide calls** folds them again. Here a log entry, a screenshot or any other attachment between two requests ends a run, so that the list keeps the order things happened in. Assertions do not, as they are listed above the step's attachments.

Each assertion a step or hook made is a mark on its grey bar, where the verdict was reached. A passed one is a thin, quiet line. A failed one is red, taller than the bar and topped by a diamond, and a soft failure is the same in outline. Passed assertions that would be drawn over one another, such as one on each turn of a polling loop, are one mark with their number on it, and in a step with 20 or more assertions each unbroken stretch of passed ones is. Failures are never merged. Point at a mark, click it, or move to it with the arrow keys to read its label, its verdict and its time; the values it compared stay on the **Steps** tab. An assertion with no recorded time has no mark.

Point at the chart beside a name, or press Tab to reach the bars and move between them with the arrow keys, Home and End. The line above the chart then reads the bar in words: what it is, how long it took, when it started, and for a request the step that made it and the number of attempts when there was more than one. A folded row reads as the number of requests, the time they span, the slowest, and how many are flagged. A step that did not run keeps its row and says *not run*.

The timeline names only what the **Steps** tab names. It shows no header, body or value of a request, and what is redacted on the **Steps** tab is redacted here. The requests are the ones the **Steps** tab lists as HTTP exchanges.

## Related

- [Autometa Report](../../reference/technical/report.md): every option, the coverage tab, panels and what a history file holds.
- [Keep report history on GitHub Pages](./keep-report-history-on-github-pages.md): keep the history between CI runs and publish the report.
