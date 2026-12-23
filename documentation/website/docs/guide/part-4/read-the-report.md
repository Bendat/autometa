---
title: "Read the report"
sidebar_label: "17 Read the report"
description: "Build one HTML page from a run, with its features, its API coverage and its history."
slug: /guide/read-the-report
---

# Read the report

By the end of this chapter you have one HTML file that shows the café's run, which operations of its API the run called, and how it compares with the run before.

## Install the report

Autometa Report is a package of its own:

```bash
pnpm add --save-dev @autometa/report
```

## Write the run down

The report is built from the run's Messages file:

```bash
pnpm exec autometa run --standalone --format messages
```

```text title="The last lines" output=run-messages
Environment: default | Total: 25 | Passed: 23 | Held: 1 | Pending: 1 | Duration: 300 ms
quarantined: 1 held, 0 passing
  ◇ Vouchers › Paying with a voucher (The café does not accept vouchers: it answers 501; payments-team, since 2026-12-14)
```

This writes `reports/run.ndjson`. Build a report from a failing run too: that is when you want one.

## Ask which operations the run called

The café's config names its OpenAPI document, and the client says which one it calls, with `spec: "cafe"`. So the run knows which operation each call was:

```bash
pnpm exec autometa coverage openapi --messages reports/run.ndjson
```

```text title="Output" output=coverage
cafe: operations 3/3 (100%), statuses 5/6 (83.3%), 0 findings
  reports/cafe.coverage.json
  reports/cafe.coverage.md
```

Every operation was called, and five of the six statuses the document declares were seen. [OpenAPI coverage](../../how-to/http-and-apis/openapi-coverage.md) says what counts, and how to fail a run that covers too little.

## Build the report

The Messages file says which feature a scenario is in, not which group. A listing of the project says that:

```bash
pnpm exec autometa list --json --groups --modules --features > reports/project.json
```

Then build the report, with the listing, the coverage, and a history to add this run to:

```bash
pnpm exec autometa-report reports/run.ndjson --project reports/project.json --coverage reports/cafe.coverage.json --history reports/history.jsonl --append
```

```text title="Output" output=report-guide
Wrote ./reports/run.html (301 KB): 25 scenarios, 23 passed, 0 failed, 1 held.
History: wrote reports/history.jsonl, 1 run.
```

The path is printed in full; here the project's folder is written as `.`.

## Read it

Open `reports/run.html`. It is one file that needs no server.

![The overview of the café's report: run passed, 23 of 25 scenarios, nothing needs your attention, with lines for one held scenario, one pending and one that passed only after a failed attempt, and the groups loyalty and orders.](/img/report-cafe-overview.png)

The **Overview** answers one question first: does anything need you? Here nothing does. The held voucher scenario, the pending gift card and the flaky loyalty scenario are each a line with a link. What failed would be above them.

- **Features** is the suite as you wrote it: groups, modules, features and scenarios. It opens on what did not pass. A scenario's page has its steps, its HTTP exchanges and, when it failed, why.
- **Coverage** lists the operations of the café's API with the scenarios that called each. The status not seen is a `404` from `GET /orders/{orderId}`: no scenario looks up an order that does not exist.
- **History** has a column for each run and a row for each scenario, with how often it flipped between pass and fail. After one run there is nothing to compare, and the tab says so.

The [report reference](../../reference/technical/report.md) describes each of them.

## Add it to the workflow

In CI, add this step to the `features` job, between the run and the upload:

```yaml title=".github/workflows/features.yml" file=examples/cafe-guide/.github/workflows/features.yml region=ci-report
# A step of the `features` job, between the run and the upload.
      # Build the report even when the run failed: that is when it is wanted.
      - if: always()
        run: pnpm exec autometa-report reports/run.ndjson --title "shard ${{ matrix.shard }}" --out reports/report.html
```

The artefact then holds `report.html` beside `run.ndjson`. Each shard reports its own part of the suite. For one report of all of them, add [a job that reads every shard's file](../../how-to/ci-and-reporting/github-actions.md#one-report-for-all-the-shards). A history should be of the whole suite too, and needs a place that outlives the job: [Keep report history on GitHub Pages](../../how-to/ci-and-reporting/keep-report-history-on-github-pages.md) shows where to keep it.

## Run it

Run the suite again, then build the report without `--append`, as a pull request does:

```bash
pnpm exec autometa run --standalone --format messages
pnpm exec autometa-report reports/run.ndjson --project reports/project.json --coverage reports/cafe.coverage.json --history reports/history.jsonl
```

```text title="What the second command prints" output=report-again
Wrote ./reports/run.html (301 KB): 25 scenarios, 23 passed, 0 failed, 1 held.
History: read reports/history.jsonl (not changed), 2 runs with this one.
```

The history is read and left as it was, and this run is its newest point. Open the report again: **History** now has two columns.

## What you have now

A page you can hand to someone who has never run the suite: what passed, what is known to fail and why, what the run touched of the API, and what changed since the run before.

## Next

[Where next](./where-next.md) points to what the café did not need.
