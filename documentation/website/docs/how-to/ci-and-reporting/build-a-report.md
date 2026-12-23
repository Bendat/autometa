---
title: "Build a report, with history"
sidebar_label: "Build a report"
description: "Turn a run into one HTML report that shows groups and modules and compares each run with the ones before it."
slug: /how-to/ci-and-reporting/build-a-report
---

# Build a report, with history

This page turns a run into one HTML file you can open in a browser, with the project's groups and modules and a history of earlier runs.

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
Wrote ./reports/run.html (301 KB): 23 scenarios, 21 passed, 0 failed, 1 held.
History: wrote reports/history.jsonl, 1 run.
```

Open `reports/run.html`. The café's run passes, and the report says so. The voucher scenario, which [`autometa.quarantine.json`](../running/quarantine-a-scenario.md) holds, is counted as [held](../../reference/technical/report.md#quarantined-scenarios), not as failed: it failed, and the run did not fail for it.

## Related

- [Autometa Report](../../reference/technical/report.md): every option, the coverage tab, panels and what a history file holds.
- [Keep report history on GitHub Pages](./keep-report-history-on-github-pages.md): keep the history between CI runs and publish the report.
