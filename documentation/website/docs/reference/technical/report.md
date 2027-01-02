---
title: "Autometa Report"
sidebar_label: "autometa-report"
description: "Turn a finished run into one HTML file: options, configuration and what each panel shows."
slug: /reference/technical/report
---

# Autometa Report

`@autometa/report` turns a finished run into one HTML file. You open the file in a browser. There is no server, no network request, and nothing to install on the machine that reads it, so it can be attached to a CI run, mailed, or committed.

The report reads the [Cucumber Messages](./messages.md) stream (`run.ndjson`) that `autometa run --standalone --format messages` writes. It adds nothing to the run itself: build a report from the same file again at any time, with a newer report.

![A failed scenario in the report: why it failed, the Background and steps as Gherkin, the HTTP exchange of the step that made the call, and the assertion's message.](/img/report-failing-scenario.png)

## Build a report

Install the package where you run Autometa:

```bash
pnpm add -D @autometa/report
```

Run the suite and write the Messages file, then build the report from it:

```bash
pnpm exec autometa run --standalone --format messages
pnpm exec autometa-report reports/run.ndjson
```

```text
Wrote /work/cafe/reports/run.html (308 KB): 48 scenarios, 46 passed, 1 failed, 1 held.
```

The line names the file by its full path (`/work/cafe` stands for your project's folder). `held` is there only when a [quarantine](#quarantined-scenarios) entry held a scenario.

`--format messages` with no path writes `reports/run.ndjson`. The report goes next to the run, with `.html` in place of `.ndjson`, unless you pass `--out`.

To show the project's groups and modules (the tree the suite is organised in), save the project listing too and pass it with `--project`:

```bash
pnpm exec autometa list --json --groups --modules --features > reports/project.json
pnpm exec autometa-report reports/run.ndjson --project reports/project.json --out reports/report.html
```

A Messages stream says which feature file a scenario is in. It does not say which group or module the file belongs to, so without `--project` the report shows features only. A project file from `autometa list --json --groups --modules --features` (schema `autometa.list/v1`) or a run manifest (`autometa.project/v1`) are both accepted. Anything else is [AM3403](./error-codes.md#am3403).

### The command

```text
autometa-report <run.ndjson...> [options]
```

| Option | Meaning |
| --- | --- |
| `-o, --out <file>` | Where to write the report. Default: the run's name with `.html`, or, with [several files](#one-report-from-several-shards), `report.html` beside the first. The folder is created, and an existing file is replaced. |
| `-p, --project <file>` | The project listing or manifest above, to show groups and modules. |
| `--panel <file...>` | One or more [panel modules](#panels) that add tabs to the report. They are bundled into the report file. Like `--coverage`, every word after `--panel`, up to the next option, is a panel; you can also repeat `--panel`. Left out, the config's `reporting.report.panels`. |
| `--title <text>` | A title shown beside "Autometa Report" in the header. The title is shown as given and is not parsed; one too long for the header is cut, and the whole title is its tooltip. The groups the run covered are on the overview, from [`--project`](#the-title-and-the-scope-of-the-run). |
| `--coverage <file...>` | One or more `<spec>.coverage.json` files that `autometa coverage openapi` wrote. They give the report a [Coverage tab](#the-coverage-tab). Name the runs first: every word after `--coverage`, up to the next option, is a coverage file. You can also repeat `--coverage`. |
| `--history <file>` | A [history file](#history-and-trends): one JSON line per run. The report gains a History tab and trends, and the file's runs come before this one. A file that is not there yet is an empty history. The file is only read, unless `--append` is given. |
| `--append` | Write this run into the history file. A run already in it is replaced, not repeated. Leave it out for a pull request's report, which compares with main's history and leaves it as it was. |
| `--history-limit <n>` | Keep, and show, the newest `n` runs. Default 30. |
| `--accent <name>` | The [accent colour](#the-accent): `indigo` (default), `blue`, `cyan`, `ink`, `plum`, `magenta` or `orange`. Left out, the config's `reporting.report.accent`, else indigo. |
| `-c, --config <file>` | The Autometa config to read `reporting.report.accent` and `reporting.report.panels` from. Left out, the command looks for `autometa.config.*` from the working folder upwards (and reads `AUTOMETA_CONFIG`), and uses none if there is none. |
| `-e, --environment <name>` | The config's environment (profile), for `reporting.report.accent` and `reporting.report.panels` under that profile. It does not change the environment a run [recorded](#shards-and-environments). |
| `--source-url <url>` | A link template for step and hook locations: `{path}`, `{line}` and `{commit}`. |

A file that cannot be read or is not Messages is [AM3401](./error-codes.md#am3401), and the command exits with `2`. A coverage file that cannot be read or is not a coverage document is [AM3404](./error-codes.md#am3404), one of another version is [AM3405](./error-codes.md#am3405), and an accent that is not one of the seven is [AM3406](./error-codes.md#am3406). A panel module that cannot be built is [AM3410](./error-codes.md#am3410), and one this report cannot run is [AM3411](./error-codes.md#am3411). A history file that cannot be read or is not a history is [AM3407](./error-codes.md#am3407), one of another version is [AM3408](./error-codes.md#am3408), and a history limit that is not a whole number, or `--append` with no `--history`, is [AM3409](./error-codes.md#am3409). Several files that are not one run are [AM3413](./error-codes.md#am3413).

### One report from several shards

A CI job that [splits a suite into shards](./cli.md#shards) writes one Messages file for each. Name them all and the report, and its history point, are of the whole run:

```bash
pnpm exec autometa-report reports/shard-*.ndjson --history reports/history.jsonl --append --out reports/report.html
```

```text
Combined 4 runs.
Wrote /work/cafe/reports/report.html (386 KB): 48 scenarios, 46 passed, 1 failed, 1 held.
History: wrote reports/history.jsonl, 5 runs.
```

The command takes the file names as arguments; it is your shell that expands `*`. Where it does not (Windows `cmd`), name each file. The order of the files changes nothing but the folder of the default `--out`.

| Of the combined run | What it is |
| --- | --- |
| Scenarios, features, run hooks that did not pass | Every one of every file. A feature file that two shards read is shown once. |
| Totals | The shards' totals, added up. |
| Start and duration | From the earliest start to the latest finish, by the runners' clocks: the time the run took, not the time the shards spent. |
| Finished, and succeeded | Only when every shard did. A stream that stops early leaves the run unfinished. |
| Run id | The one the shards share when you give them one (`AUTOMETA_RUN_ID`), else one made from theirs, so building the same files again records the same run. |
| Runtime, operating system, CPU | What the shards say; where they differ, each, as `linux, win32`. A CI link or build number that differs is left out. |
| Environment | The one [the shards share](#shards-and-environments). |
| `run.shards` | Each file's own label, id, start, duration, result, `meta` and totals. A stream carries no shard name, so the label is the file name, with as many folders as tell it apart (`shard-1/run.ndjson`). |

Keys do not depend on the shard, so [history](#history-and-trends) carries on whether a run was split or not.

The command stops with [AM3413](./error-codes.md#am3413), and writes nothing, when the files are not one run:

- **One scenario is in two files** (the same feature file and line, the row's line for an outline, whatever its `@id:`). Retries and repetitions of a scenario are all in the stream of the process that ran it, each stream numbering its attempts from the first, so a second stream holding the scenario is another run of it, not another attempt. Counting it twice, or picking one, would be a guess. For a job that was run again, keep only the newer file.
- **A feature file differs** between two of them: its text as the streams carry it, so a changed step, tag or `Background` counts. Line endings do not.
- **`meta.ci.git.remote` or `meta.ci.git.revision` differ**, or the streams were written by different implementations (`autometa` and another). A stream that does not say is not held against the others.
- **The environments differ** (see below).

#### Shards and environments

A standalone run records [the environment it used](./messages.md#the-run-record) in its stream: the one named with `-e`, `AUTOMETA_ENVIRONMENT` or the config's selector, else `default`. The shards of one run use one environment, so streams of two are refused, even when they share no feature file:

```bash
pnpm exec autometa run --standalone -e domain --format messages:reports/domain.ndjson
pnpm exec autometa run --standalone -e component --format messages:reports/component.ndjson
pnpm exec autometa-report reports/domain.ndjson reports/component.ndjson
```

```text
AM3413 error: These Messages files cannot be one report: the environment is "domain" in "domain.ndjson" and "component" in "component.ndjson".
```

Build one report from each file instead. A stream with no environment and a stream with one differ as well:

```text
AM3413 error: These Messages files cannot be one report: the environment is "ci" in "shard-2.ndjson" and "shard-1.ndjson" records none.
```

A stream has none when an older Autometa, or another tool, wrote it. Streams that all have none combine as they always have. So run every shard of a job with the same version of Autometa.

Autometa's streams name no project or commit, so two runs of one environment that share no feature file cannot be told from two shards of one run. Nor can the command know how many shards there were: a file that is missing is a run without its scenarios, so check the count in the job when that matters. A file that is not a Messages stream is [AM3401](./error-codes.md#am3401).

#### A merge job in GitHub Actions

Each job of a [sharded workflow](./cli.md#shards) writes a file of its own name and uploads it, also when its tests fail:

```yaml
# in the sharded test job
- run: pnpm exec autometa run --standalone --format messages:reports/shard-${{ matrix.shard }}.ndjson ${{ matrix.args }}
- uses: actions/upload-artifact@v4
  if: always()
  with:
    name: messages-${{ matrix.shard }}
    path: reports/shard-${{ matrix.shard }}.ndjson
```

One more job waits for them, puts the files in one folder, and builds the report:

```yaml
report:
  needs: [plan, test]
  if: always() && needs.plan.outputs.any == 'true'
  runs-on: ubuntu-latest
  steps:
    - uses: actions/checkout@v4
    - uses: pnpm/action-setup@v4
    - uses: actions/setup-node@v4
      with:
        node-version: 22
        cache: pnpm
    - run: pnpm install --frozen-lockfile
    - uses: actions/download-artifact@v4
      with:
        pattern: messages-*
        path: reports
        merge-multiple: true
    - run: pnpm exec autometa-report reports/shard-*.ndjson --out reports/report.html
    - uses: actions/upload-artifact@v4
      with:
        name: report
        path: reports/report.html
```

To keep a history, add `--history` and `--append` here, in the one job that has the whole run, and keep the file as [below](#keeping-the-file-between-ci-runs).

### The accent

The report has one accent colour. It marks links, focus and the selected tab, never a status, and it is chosen when the report is built: the page has no picker. A reader can still switch between light and dark, and between comfortable and compact rows, because those are how someone likes to read, not how the report was built.

The accent comes from, in order:

1. `--accent <name>` on the command (or `accent` in `buildReport`);
2. `reporting.report.accent` in the project's `autometa.config.ts`;
3. indigo.

```ts
// autometa.config.ts
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps/root.steps.ts"] },
    reporting: { report: { accent: "orange" } },
  },
  environments: {
    // A profile can pick another: `autometa-report run.ndjson -e nightly` is plum.
    nightly: { reporting: { report: { accent: "plum" } } },
  },
});
```

```bash
pnpm exec autometa-report reports/run.ndjson                 # orange, from the config
pnpm exec autometa-report reports/run.ndjson -e nightly      # plum, from the profile
pnpm exec autometa-report reports/run.ndjson --accent blue   # blue: the flag wins
```

The names are an enum, checked like every other config enum: an unknown name in the config stops with the config's usual error, which lists the seven (see [`reporting.report.accent`](./configuration.md#reportingreportaccent)). A name given to `--accent` or `buildReport` that is not one of them is [AM3406](./error-codes.md#am3406). From code, `REPORT_ACCENTS` and the `ReportAccent` type are exported from `@autometa/report`.

## Groups and modules

A project that is organised in [groups and modules](../../how-to/project/monorepos.md) has a page for each. Open one from the tree, from a group's name on the overview, or from a link in a breadcrumb: its address is `#/f/n:<id>` (`#/f/n:backoffice`, `#/f/n:backoffice/orders`).

The report needs the project's structure to draw them, and the Messages stream does not carry it: the stream says which feature file a scenario is in, not which group or module the file belongs to. So the structure comes from a document the project already writes, and the report adds no record of its own. Save the listing and pass it with `--project` (see [Build a report](#build-a-report)):

```bash
pnpm exec autometa run --standalone --format messages -g brew-buddy -g backoffice
pnpm exec autometa list --json --groups --modules --features > reports/project.json
pnpm exec autometa-report reports/run.ndjson --project reports/project.json
```

The listing (`autometa.list/v1`) names every group, every module (`backoffice/orders/cancellations` is a module of `backoffice/orders`) and the node each feature file runs on, which is how a feature placed by an `@scope(...)` tag lands on its module. A run manifest (`autometa.project/v1`) carries the same nodes. Without `--project` the report shows features only, the tree has no group or module levels, and nothing here appears.

A group or module shows its **title** when the config gives one (see [Display titles](./configuration.md#display-titles-for-groups-and-modules)): the tree, the overview and the page heading say `POS Orders`, and the address is still `#/f/n:pos-orders`. Without a title the name shows as written. The listing carries the title as a `title` field on the group or module, so the report needs no config of its own.

![The page of the backoffice group in a failing run: one of three scenarios not passing and linked, its modules and features, a filter link, and the Summary, Owners and Triage tabs.](/img/report-node-page.png)

A group or module page shows, from the top:

- a **breadcrumb** (`Module in backoffice`) whose parents are links, and the folder the node lives in;
- a **status line**: all its scenarios passed, or how many are not passing, with the number of features;
- the **owner**, when the project file declares one, marked *inherited* when it is the nearest parent's. Nothing in the config or in the manifest declares an owner today, so the line appears only for a project file that has an `owner` on a node (the `nodes` form: `{ "id": "backoffice", "kind": "group", "name": "backoffice", "parent": "root", "owner": "ops-team" }`);
- **Filter the tree to this group** (or module), which narrows the tree on the left to it;
- what is **not passing** in it, each a link to the scenario, and nothing at all when everything passes;
- its **modules**, each with how many scenarios are not passing and a small status bar, and its **features** the same way. A row with nothing wrong is quiet.

Beside the page's **Summary** there is one tab for each [panel](#panels) that applies to a group or module. The report's own **Coverage** tab is one of them, when the report was built with [coverage](#the-coverage-tab). A coverage document counts operations and statuses for the whole run and does not say which scenario called which operation, so the group's tab does not split those figures. It shows what the document does say about the group: the calls its scenarios made that the spec does not describe (the findings that name its scenarios), and a link to the run's Coverage tab for the rest. A group no finding names says so in one sentence.

## The Load tab

A stream from [`autometa perf`](../../how-to/running/run-a-load-test.md) carries the load's summary, and the report then has a **Load** tab. A run with no load has no such tab.

```bash
pnpm exec autometa perf -e load --format messages:reports/load.ndjson
pnpm exec autometa-report reports/load.ndjson
```

A load may attach its summary to a run that has no scenarios. The report's **Overview** is then the Load tab's page. When the run has scenarios too, such as the untimed pass before the load, the Overview adds one line with the load's verdict and a link to the tab.

**Colour says one thing.** Red is for what failed: a threshold that did not hold, its tail and its bound line on a chart, errors when a failed `errors` or `errorRate` threshold targets that scenario or step, and a stop the run exits non-zero for (a lost worker, a `stopOnFail` bound, the duration limit). Amber is a flag, worth a look but not failing: errors that no threshold gates, late starts, a step mostly outside requests, error status codes, an interrupted load. A bound that held is neutral: its line is dashed in the text colour, its tail is drawn in the data blue, and the legend says *which held*. Green appears only on a pass's mark and word.

**Chips** say one fact each, as `Kind · measure figure`: `Failed · step p95 1.55 s`, `Errors · 9`, `Late starts · 31`, `Outside requests · 80%`. A chip never holds a name: step text, operation ids and scenario names stay on the row, and the chip's tooltip says the whole fact. A row shows three chips at most; with more, it shows the two that matter most and `+N`, whose name lists the rest.

From the top, the tab shows:

- the **verdict**: passed, failed, stopped early, or no figures, in one sentence that never quotes a name, so its length is fixed: `1 of 4 thresholds failed: a step's p95.` The line of context under it says the model, or for a load with [groups](../../how-to/running/scale-a-load-test.md#give-groups-of-scenarios-a-model-each) each group in a few words. Then the **gate line**: each failed threshold as a row, worst first (five, then `N more failed`), with its chip (`Failed · step p95 1.55 s`), its name, what it measures, its bound and how far over it is, and `Open the step` or `Open the scenario`. A request that several steps call says `Called by 3 steps` instead, and opens a short list of those steps to pick from. Pressing a row shows its evidence in the card below. The thresholds that held fold to one line, `3 held · scenario p95, request p95, run rate`, which opens them. Last, the flags, in one quiet line: `Worth a look, not failing:` and amber chips (`Errors · 9`, `Late starts · 31`), with `Show in scenarios`. On a passing load that line is all the card adds;
- the **evidence** for the failed threshold the gate line has picked, the one furthest past its bound to start with. For a step, it shows where the step's time goes: the four operations with the most time and outside requests, each named once, and the rest behind `N other requests · x ms`, which opens them. Its failed request thresholds are listed, and the passing ones are behind `N passed`. For a step, the bars that compare its slowest iterations with its typical ones are here too. A load that `stopOnFail` stopped also says which bound stopped it, and after how long failing;
- **Periods**, for a load that declares them: a card [described below](#periods);
- **Over time**, described [below](#over-time): open by itself for a load with several groups or with periods, and closed otherwise. A record with no series, or with a single window, has no such section;
- **Scenarios**, **Errors** and **Run details**, each closed until you open it, and drawn only when it holds something: a dry run has no Scenarios section, and a load with no errors no Errors section. A section's summary takes two lines at most, then ends in an ellipsis; the whole of it shows on hover, on focus and once the section is open. **Run details** holds *All thresholds*, the full table, for anyone who wants the grid. **Scenarios** opens on *Needs attention* when any scenario is flagged, worst first: failed thresholds, then the share of failed iterations, then other flags, then the share of the mix. *All* lists the rest. A scenario row holds its name, on two lines at most (the whole name on hover and when opened), three chips at most, its share of the mix and its p95, with `held < 2.5s` or `over < 2.5s` under the p95 when the scenario has its own time bound. With more than 12 scenarios it has a search and shows a page at a time. A scenario's charts are drawn only when you open it, and a step's only when you open its distribution. When the report has the project's groups and modules (from [`--project`](#groups-and-modules), as for the *Features* tab), a *group or module* picker narrows the list to the scenarios whose feature file is in it. A scenario is its feature's file and its full name, so two scenarios of one name in two features are two rows, each with its file under the name; two of one name in one feature are told apart by their rules, as the report's history key tells them apart.

A **flag** is a fact you can check against the figures: a failed threshold, errors, late starts, or a step with half or more of its time outside requests. A late start is an iteration that started more than 50 ms after it was due, later than a healthy generator's timers explain: an arrival waited for a free user, a paced user fell behind, or the generator was overloaded. Its latency counts from when it was due either way.

### Scenarios and steps

Open **Scenarios**, then a scenario, to see how long its iterations took and where each step's time goes.

In a scenario, each step is the report's own step row, with where its time goes by mean, in figures that add up: its HTTP calls by operation, then the time outside requests, which is your test code, fixtures, assertions and waits.

```text
Then the order is ready within 3 minutes
The step's wall time, mean 1,000 ms: getOrder 200 (4 calls) · outside requests 800
getOrder · 400 calls · p95 68 ms · 200 × 400
```

A step with half or more of its time outside requests is flagged, as here: the service is not what that step is waiting on. A step that polls until work finishes is flagged the same way, and there the wait is the point: see [Measure a processing lag under load](../../how-to/running/measure-processing-lag.md).

Each level's figures measure something different, and the report says which beside them:

| Level | What is timed |
| --- | --- |
| Scenario | From when the iteration was due. |
| Step | The step's wall time. |
| Operation | The request, as the client timed it. |

Percentiles do not add up. A scenario's p95 is the p95 of its own iterations, not the sum of its steps' p95s.

A step that calls more than four operations names the four with the most time and folds the rest: `getOrder 300 · getStatus 120 · getTable 60 · getMenu 40 · 5 other requests 35 · outside requests 445`. The load-summary record itself keeps each step's eight operations with the most time, and any operation a threshold names; it folds the rest into the step's `otherOperations`, so a load whose steps call many operations still makes a small report.

Under it, two rows open the same way as every section: **Operations**, with how many and how much of the step's mean they take (`2 operations · 370 ms of 400 ms`), and **Distribution**, with its p50 and p95. Inside **Operations** is one row per operation, such as `listMenu · 100 calls · p95 92 ms · 200 × 98 · 500 × 2`, which opens to its percentiles. Percentiles and status counts are kept per operation for the whole run, so an operation that several steps call says `over the whole run`. A step that calls three or more operations has a *Rows* / *Table* switch at the top of **Operations**.

The **charts** show how long iterations, or one step, took, on a time scale that grows, faster on the left: each bar spans 27% more time than the one before. Lines mark p50, p95, p99 and the threshold's bound, if there is one. The darker bars are the slowest 5%, past p95, or those over the bound when a threshold sets one. A bar reads as `95–121 ms · 76 iterations (13%)` on hover or focus, and the arrow keys, Home and End move between bars (reach the chart with Tab). The load keeps counts per time range, not each iteration, so a bar cannot filter the list. A step's **Distribution** row opens the same chart for that step, on the same scale. A step's bar adds its iterations' mean time per part: each operation the step called, then the time outside requests (`1.32–1.67 s · 11 iterations (11%) · getOrder 200 ms · outside requests 1.27 s`). Its label says the same.

**Slow against typical.** Under a step's chart, and under a step that failed a threshold or is flagged, two stacked bars on one time scale compare the mean parts of the slowest iterations with the typical ones:

- **Typical (around p50)** is the iterations from p40 to p60.
- **Slowest 5%** is those past p95, or **Over the bound** when a threshold bounds the step's time.

Four operations are named, by time; the rest fold into *N other requests*, and outside requests is hatched. Each part has its own colour, and is written with its time beside its bar. The bars are left out when no part's share differs by 10 points or more between the two. When a step's calls run side by side they can take longer in all than the step: then nothing is outside requests, each share is of the parts' sum (so none passes 100%), the bar is drawn to that sum, and the head says *calls overlap, so the parts add up to …*; the wall line and the lead card say the same. The bars need the record's `bands`, which `autometa perf` writes from this release.

Here the step's own code, not the request, makes the slow iterations slow:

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

Every iteration is listed once: a failed one that is also among the slowest is shown as both. A scenario has 34 at most, and a load 300 at most, in 2 MB of the record at most. When a load has more, every scenario's slowest one, its first failure of each error and its typical one are kept before anyone's second. While it runs, each process holds 4 MB of candidates at most, giving up the lowest ranked first, so a load of many scenarios with long output takes no more memory than one with few. An example given up is not replaced by a later, lower one. So under heavy failure a scenario may keep fewer examples. With [workers](../../how-to/running/scale-a-load-test.md#carry-more-users-with-workers), they are chosen across all of them.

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

To open it, write the Messages stream (`--format messages:reports/load.ndjson`) and build the report from it. A run that writes no Messages stream says so on the line instead: `· write the report with --format messages:<path> to open it`. In the report, open **Scenarios**, a scenario and then **Examples**; or **Errors**, and **Examples** under an error. Each **Examples** section is closed at first, and says how many of each there are (`3 slowest · 4 failed · 1 typical`). It lists them five at a time. Each row has a chip for why the iteration was kept (`Slowest`, `Failed`, `Typical`; `Failed` is red when a failed bound targets the scenario's errors), the first line of its error or `Passed`, when it started, its worker and virtual user, and its latency:

```text
Failed  Slowest                                                  2.41 s  Open
ensure(received).toBe(expected)
Started 1:12 in · worker 2, VU 3
```

The card of a failed threshold has **Open an example**. It opens the scenario, lists its examples and opens that one:

| The bound | What it opens |
| --- | --- |
| A time, on a scenario | The scenario's slowest example. |
| A time, on a step or an operation | The slowest example that ran the step, or made the call. |
| A time, on the whole run | The slowest example of all. |
| Errors or error rate | The first example that failed there: of the scenario, at the step, having made the call, or of the run. An operation that failed no iteration opens the slowest that called it. |

A bound on the rate or on dropped arrivals is about no one iteration, and has no link. The card of a load that stopped early has **Open a failed iteration**, which does the same. A record with no examples draws none of this.

**Open** draws the iteration under its row, as the report shows any scenario: the Before hooks and Background folded, each step and the After hooks with their status and duration, the error on the step that failed, what was logged, and the [HTTP exchanges](../api/http-client.md#the-exchange-ledger). A line above the steps says when it was due and when it started, its latency and service time, and the worker and virtual user that ran it:

```text
due 72.1 s · started 72.4 s · latency 2.41 s (service 2.11 s) · worker 2, VU 3 · group default
```

To see what was sent and received, not only that a request was made, turn on `capture` for [the client](../api/http-client.md#the-httpclient-fixture), and [mask by name](../api/http-client.md#masking-by-name) what must not be written down:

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

### Over time

**Over time** shows what a verdict cannot: whether the latency climbed when the feed started, whether the planned rate was reached, and when the errors came. It opens by itself for a load with [groups](../../how-to/running/scale-a-load-test.md#give-groups-of-scenarios-a-model-each) or [periods](../../how-to/running/scale-a-load-test.md#compare-periods); for a load with one model, open it.

Two panels share one time axis, each with a scale of its own; no panel has two. It draws the record's `series`: windows of one width on the load's clock, a second or wider so there are 600 at most: one second for a load of up to ten minutes, and wider for a longer one. The width is set before the load starts, from its planned length, or from [`limits.duration`](./configuration.md), 15 minutes by default, for a load with none, such as one that counts iterations, so its windows are two seconds or more; **Run details** says it (`1 point per 2 s`), so the coarse windows of a load that ended long before a high limit are visible. A window's p95 is read 5 seconds after the window ends: a time a worker reports later than that is counted and left out of it. What runs past the 600th window is in that window. A window's p95 is of what ended in it, so a window with few iterations is a rough figure: judge the load by the thresholds, which are over the whole run or a period.

| Part | What it shows |
| --- | --- |
| **Completed a second** | A line per group: the iterations that ended in each window, over the part of the window the group was measured in. An open group also has its planned rate, dashed in the same colour: where the solid line stays under it, the load was not delivered. A group draws nothing before it starts or after it ends. |
| **p95** | A line per target that a threshold bounds by a time ([thresholds](../../how-to/running/run-a-load-test.md#set-thresholds) on a scenario, a step, an operation, or the whole load), of what ended in each window. With no such threshold, a line per scenario, the four slowest of the run; above 40 scenarios the record keeps no scenario's p95, and a line says so. |
| Bounds | Each time bound, dashed in the text colour, red when it failed, over the whole load or over its period. A bound far above everything measured is named at the top with an arrow, and draws no line. |
| Periods and starts | Each period shaded across both panels and named; with several groups, a short rule and the group's name at each declared start. |
| Amber ticks | Windows with errors or dropped arrivals, along the time axis. |

Each line is named at its end, so there is no legend. Point at the chart, or Tab to it and use the arrow keys, Home and End, to read a window: its time, the period it is in, if any, each group's rate (an open model) or active users (a closed one) with any errors and dropped arrivals, and each line's p95:

```text
1:40–1:41 · in search under the feed · search 20 users · feed 201/s · searchMenu p95 470 ms
```

The report cannot filter by a time range: the load summary keeps counts and p95s per window, not histograms or each iteration's figures.

### Periods

A load with [periods](../../how-to/running/scale-a-load-test.md#compare-periods) has a **Periods** card under the verdict, and under the failed threshold when there is one. With a baseline it has a row for each scenario, for each step and HTTP operation a threshold names, and for the whole run when a bound is on its time. A row past a period's bound comes first, then the largest change:

```text
searchMenu    Request · search alone → search under the feed    p95 120 ms → 480 ms (×4.0)
```

A rise is not a failure by itself: a row is red only when a bound on that period failed. Five rows show, and a line opens the rest. With no baseline, each row says each period's figure and compares nothing. A period's threshold says its period wherever it is listed (`Request · in search under the feed`). The charts and the scenario list stay the whole load's.

## The Coverage tab

Give the report the documents `autometa coverage openapi` writes, and it gains a **Coverage** tab. With none, there is no such tab: the report never shows an empty one. The report only reads the documents. It counts nothing and evaluates no threshold, so the tab says what the command said.

```bash
# 1. Run the suite, writing the Messages stream.
pnpm exec autometa run --standalone --format messages:reports/run.ndjson
# 2. Measure the specs in the config against the calls in that stream.
pnpm exec autometa coverage openapi --messages reports/run.ndjson --out reports \
  --threshold operations=90 --fail-on undocumented-operation
# 3. Build the report with both.
pnpm exec autometa-report reports/run.ndjson --coverage reports/cafe.coverage.json
```

```text
cafe: operations 3/4 (75%), statuses 5/7 (71.4%), 2 findings
  gate failed: operations 75% < 90%; 1 undocumented exchange (undocumented-operation)
Wrote /work/cafe/reports/run.html (187 KB): 7 scenarios, 7 passed, 0 failed.
```

Step 2 exits with `8` when the gate fails (see [OpenAPI coverage](../../how-to/http-and-apis/openapi-coverage.md)); the document is written either way, so build the report whatever the exit code was. The measures are of the Cafe spec of the example `configs/api-coverage` in the Autometa repository.

![The Coverage tab: the gate that failed, three of four operations called, the declared statuses seen, one operation never called, and the two calls the spec does not describe.](/img/report-coverage.png)

For each spec the tab shows:

- **The gate**, when the document carries one: whether it passed, what it asked for, and each reason it failed, as the command wrote them.
- **Two rings.** Operations called over the operations in the spec, and declared statuses seen over the declared statuses (a class such as `4XX` is one status; `default` is not counted, as in the command). The status ring has a **Statuses** legend: how many were seen, how many not seen, and how many came back that the spec doesn't declare (a link to those findings). Beside them, one ranked list of what the document marks not covered, "Not covered yet": operations never called, and declared statuses never seen, each with a *Show* link that opens the operation (the first five, then *Show N more*). The operations are listed there once and not again in the figure's caption.
- **The operations**, one row each: the method and path, the exchanges and scenarios counted for it, and its statuses as small marks. A filled mark is a declared status that was seen. A dashed, grey mark is declared and was not seen: it is named "404 not seen" in its tooltip and to a screen reader, and the key under the table says it once, so the words are not repeated on every mark. A diamond is a status that came back and the operation does not declare. An operation that was never called has no marks, only *never called*; its declared statuses are in the row, opened. A row opens to the statuses with their exchange counts (for `4XX`, the statuses that were seen), and the scenarios named behind its findings.
- **Seen, but not in the spec.** The three findings the document can hold: a call that matched no operation (with the steps that made it), a status an operation does not declare, and a match that took the tie-break between two templates. A scenario a finding names is a link to that scenario's page in the report, when the run holds it.
- **About this document** (the exchanges and scenarios counted, the spec's hash) and **Not counted**: calls recorded against another version of the spec, or by a client with no spec, which the command never mixes in.

### A large spec

A spec with 20 operations or more (the constant `AREA_THRESHOLD`) is not shown as one list of operations: a list of 240 rows says nothing at a glance. The tab shows it by **area**, ranked by what needs a test. A smaller spec keeps the list and the two rings above. This is the first screen of a synthetic 240-operation spec (a library back office) after a run that exercised some of it, in the light theme (the dark theme and a phone-width screen are in `packages/report/docs/screenshots`):

![The Coverage tab for a large spec: a headline of 37 of the 68 operations in the touched areas called, a trend, a search, a button for each HTTP method, and the first area open with its status classes, a legend and its operations.](/img/report-coverage-at-scale.png)

**The headline** is the ring beside one sentence about the areas the run touched, because a suite that exercises one corner of a big API should not read as 18%:

```text
37 of the 68 operations in the areas this run touched were called
7 areas have gaps · 2 complete · 19 not touched
Whole API: 37 of 240 operations (15%) · statuses 129 of 1,266
```

An area is *touched* when at least one of its operations was called. When the run touched every area, the last line gives the statuses only, since the first line is already the whole API. A run that touched nothing says so: *No operation of the 240 was called*. Beside the ring, a short line shows the figure over the runs in the [history](#history-and-trends), with the change since the last run (`+3 pts since last run`). With no history, or a history written before it kept coverage, or one run, there is no line.

**Areas.** The operations are grouped by the first two segments of the path, a trailing `{parameter}` dropped, so `/lending/loans/{id}/renew` is in `/lending/loans` and `/books/{id}` in `/books`. When the spec's tags mean something, they group instead. They mean something when the spec uses at least three tags, more than half of its operations carry one, and no tag is on more than half of them (constants `MIN_TAGS`, `MIN_TAGGED_SHARE`, `MAX_TAG_SHARE`). A spec where 238 of 240 operations share the tag `library` groups better by path, and the tab does that. The column heading says which grouping is in use: **Area (by path)** or **Area (by tag)**.

```yaml
# Grouped by tag: five tags, each on less than half of the operations.
tags: [books, members, loans, fines, staff]
```

An operation with several tags is under each of its tags, and counts once in the figures. An operation with no tag falls under `(no tag)`. When the spec declares `x-tagGroups`, the coverage document carries them (see [OpenAPI coverage](../../how-to/http-and-apis/openapi-coverage.md#5-read-coveragejson)), and a tag's row names its group (`Loans  Lending`), the groups in the order the spec lists them.

**Ranked by need.** Areas the run touched that still have a gap come first, the least covered at the top, and the biggest of two equally covered ones first. The first of them is open. The areas that are complete (every operation called, every declared status seen) are one line, `Complete: /health (1), /me (1)`, and each name opens its area. The areas the run did not touch are folded under *Not touched by this run: 21 areas, 172 operations*, with the largest first. **Filter** has two switches: show only what is not fully covered, and show all areas as rows instead of folding the complete and untouched ones.

**A collapsed row** is the area, *3 of 20 called*, a bar and the gap in words (`17 never called · 9 statuses not seen`). The statuses of an operation that was never called are not "not seen": its row says only that it was never called. Pointing at a row, or opening it, shows a **heat strip** with one cell for each operation: solid when every declared status was seen, half when some were, empty when it was never called. The cells differ by fill and not only by colour.

**An open row** gives the **status classes**, declared statuses seen over declared for each class the area declares (`2xx 3/20  4xx 6/81  5xx 0/3 · none seen`), a legend, and its operations, the ones that need a test first (partly seen, then never called, then complete), each with its chips and the **calls** it got (the exchanges counted for it, as a small bar and `7 calls`). One call among a hundred stands out. An operation opens to its statuses, as in the list of a small spec, and a finding's link to an operation opens its area and the operation, wherever the area was folded.

**Search and methods.** The search box matches the method, the path, the operation id and the tags (`loans`, `PATCH`, `loans renew`; every word must match). Under it is a button for each HTTP method the spec uses, with a bar and *called/total* for the operations of the touched areas: the bar is the chart and the button is the filter. A method button is a toggle (`aria-pressed`); press several to see, say, every write. *reads 56% · writes 54% called* sums it up, because the untested writes are the usual gap. A search and a method combine; while one is on, every area with a match is a row, open, and the line under the buttons counts them (`8 operations match`, *Clear*). The filters live in the page, not in its address.

On a phone, the area rows stack (the bar and the strip are dropped, the gap in words stays), the tab row of the page wraps onto its own line and scrolls inside it when there are more tabs than fit, and the rows of a small spec's list stack and drop the calls and scenarios columns, which are in the opened row.

### Several specs

Pass several documents (several specs, or the same spec from different runs) and the tab leads with an index: one line, a link for each spec with its headline figure, so it is plain on a large report that there are other specs.

```text
api 9/16 · catalogue 2/5 · back-office not exercised · shipping not exercised
```

The cards follow the index. A spec the run exercised, one with exchanges counted in its document, is a card, the one with the most exchanges first and ties by name (the order of the arguments does not matter, so `--coverage reports/*.coverage.json` reads the same whatever the files are called). A spec with no exchange in this run is not a card: it is named at the end in one quiet line, and a click on its name, or on its link in the index, opens its card.

```text
Not exercised by this run: back-office, shipping
```

When no spec was exercised (a smoke run), every spec is a card, in the order given, and the line is left out. A document with the same spec name as another is told apart by its file name. With one spec there is no index.

### The title and the scope of the run

The header holds the title you passed to `--title`, exactly as you wrote it, and nothing that grows with the run. A title too long for the header is cut with an ellipsis, and the whole title is its tooltip.

What the run covered is read from the project, not from the title. Built with `--project` (the `autometa list --json --groups --modules --features` listing or a run manifest), the overview names, under its headline, the groups that had at least one scenario in this run (the modules, when the project has no groups): `In scope: catalogue, api`. A group of the project that the run did not touch is left out. Past three names the line shows three and a count, and the rest is one click away, so a run of thirty stays one line:

```text
In scope (30): group-01, group-02, group-03 +27 more
```

Built without `--project`, the report has no groups to name and shows no such line.

The header's mark is the Autometa mark, inline, in indigo and amber on the light theme and white and amber on the dark one. The same mark is the report's favicon.

What the report cannot show, because the document does not hold it: **which scenarios called an operation.** A document counts the scenarios for an operation and names only those behind a finding. The tab says so on the row, instead of listing scenarios it does not have. When the command learns to name them, the tab will link them.

Parameters, enum values and body fields are not in version 1 of the document, so they are not in the tab either. A document of another version is [AM3405](./error-codes.md#am3405); fields a later version adds are ignored.

### From code

```ts
import { buildReport } from "@autometa/report";

const { out, bytes, run, warnings } = await buildReport({
  messages: "reports/run.ndjson", // a path, several paths (shards), or the envelopes themselves
  out: "reports/report.html",
  project: "reports/project.json", // optional: a path, or the object
  coverage: ["reports/cafe.coverage.json"], // optional: paths of coverage documents, or the parsed documents
  history: "reports/history.jsonl", // optional: a history file; a path, read when it is there
  append: true, // optional: write this run into it (leave it out for a pull request)
  historyLimit: 30, // optional: the newest runs kept and shown
  accent: "indigo", // optional: one of REPORT_ACCENTS
  panels: ["report/owners.panel.ts"], // optional: panel modules, bundled into the file
  config: { title: "Cafe, nightly" },
});

console.log(`${run.scenarios.length} scenarios, ${run.totals.failed} failed`);
for (const warning of warnings) {
  console.warn(`${warning.code}: ${warning.message}`);
}
```

`buildReport` takes the accent as `accent` and the panels as `panels`, and never reads a config: `autometa-report` is what reads `reporting.report.accent` and `reporting.report.panels` (`readReportSettings` is exported if you want the same from code, with the panel paths made absolute against the config's folder; `readReportAccent` returns only the accent). `buildReport` returns the absolute path written, its size, and the parsed run, and with a history, the points it shows (`history`) and the file it wrote (`historyWritten`, with `append`). `warnings` lists what it did that you may not have meant ([AM3414](./error-codes.md#am3414)); it is empty when there is nothing to say. `readReport` returns only the run, and `readRun(envelopes)` parses envelopes you already hold.

## History and trends

A single run says what is wrong now. A history says whether it is new, whether it has been wrong for a while, and which scenarios flip between pass and fail. Give the report a history file and it gains a **History** tab, a trend beside the overview's hero, and a note on each failing scenario. Without one, none of that is there: the report never shows an empty chart.

```bash
# The run that was just made, added to the history, once per run:
pnpm exec autometa run --standalone --format messages
pnpm exec autometa-report reports/run.ndjson --history reports/history.jsonl --append
```

```text
Wrote /work/cafe/reports/run.html (353 KB): 48 scenarios, 45 passed, 2 failed.
History: wrote reports/history.jsonl, 5 runs.
```

A history file is one JSON line per run. The first run starts the file; a file that is not there yet is an empty history. With `--append` the file is rewritten whole with this run added (to a temporary file first, then renamed, so an interrupted build does not leave half a history), and cut to the newest `--history-limit` runs. A run is in a history once: building the same report again does not add a second point, because a point with the same run id and start time replaces the one that is there.

![The History tab after five real runs of the cafe suite: a column for each run, and for each scenario the statuses it had, how often it flipped, how often it failed, and its average time. Two scenarios that fail now are first.](/img/report-history.png)

### A history and environments

Each point records [the environment of its run](#shards-and-environments). Scenarios are matched from run to run by their feature file and name, whatever the environment, so two kinds of test that run the same features would be compared with each other. Keep a history file for each kind:

```bash
pnpm exec autometa-report reports/domain.ndjson --history reports/domain.history.jsonl --append
pnpm exec autometa-report reports/component.ndjson --history reports/component.history.jsonl --append
```

An environment is also a profile, and two profiles (`ci` and `nightly`, say) may well share a history. So a run of another environment is appended all the same, with the warning [AM3414](./error-codes.md#am3414) when it differs from the latest run in the file:

```text
History: wrote reports/history.jsonl, 6 runs.
AM3414 warning: This run was in the environment "nightly", and the latest run in the history file "reports/history.jsonl" was in "ci". It is appended all the same, and their scenarios are compared. For two kinds of test, keep a history file for each.
```

There is no warning when the run or the latest point records no environment, nor when the file is only read (no `--append`). `buildReport` returns the warning in `warnings`. A history written before points recorded an environment reads and appends as before.

### Builds that append at once

Two builds that append to the same history file (two CI jobs that finish together, or two `buildReport` calls in one process) take turns. An append reads the file, adds its run and writes the file while it holds a lock next to it, so each build finds what the other wrote and no run is lost. The lock is a series of small files next to the history, `history.jsonl.lock.1`, `.lock.2`, and so on, and **the build that made the highest number holds the lock**, unless that file says it is released. Each is made so that it fails if it is already there, and only the build that made a file ever writes it. A build that wants the lock lists the files; if the highest is held by a build that is running (on the same machine) and has touched its file within two minutes, it waits, with a short back-off, for up to 30 seconds, and then stops with [AM3407](./error-codes.md#am3407), naming the file. Otherwise it makes the next number. If it is late (it had judged an older lock stale, and another build has taken the lock since), the file it would make is already there, so it cannot displace the holder; and if it makes a number that was cleaned away, it lists again, finds a higher one, gives its own up, and waits. While it works, the owner touches its file, so a slow build is never taken for a dead one; when it ends, whether it worked or not, it rewrites its own file as released. The holder removes the files two or more numbers below its own, so a history folder keeps at most two of them (they are a few bytes each; leave them out of what you cache or commit). A lock whose process is gone, or that was not touched for two minutes, is taken over by the next build. A build that only reads the history takes no lock, and reads the file as it was last written whole.

### A pull request's report

The report for a pull request should be compared with the history of the main branch, and should not add to it: the pull request's run is not a run of main. Give it the same `--history` and leave `--append` out. The file is only read, and this run is shown last, as the newest point.

```bash
pnpm exec autometa-report reports/run.ndjson --history reports/history.jsonl      # a pull request: reads
pnpm exec autometa-report reports/run.ndjson --history reports/history.jsonl --append   # main: reads and writes
```

```text
History: read reports/history.jsonl (not changed), 31 runs with this one.
```

### Keeping the file between CI runs

The report only needs the file to be there on the next run. How you keep it is up to your CI. The default for GitHub is a `report-history` branch that keeps the history and the released reports, with the site deployed by GitHub Pages: [Keep report history on GitHub Pages](../../how-to/ci-and-reporting/keep-report-history-on-github-pages.md) has the workflow. The cache below is the fallback when you cannot publish a branch: main restores the newest history and saves a new one after each run, failing or not, and a pull request restores main's and saves nothing.

```yaml
# main: build the report, add the run, keep the file, then pass or fail the job as the tests did
- uses: actions/cache/restore@v4
  with:
    path: reports/history.jsonl
    key: autometa-history-none
    restore-keys: autometa-history-
- id: tests
  run: pnpm exec autometa run --standalone --format messages
  continue-on-error: true # a failing run must still reach the report and the history
- run: pnpm exec autometa-report reports/run.ndjson --history reports/history.jsonl --append
- uses: actions/cache/save@v4
  with:
    path: reports/history.jsonl
    # A cache entry cannot be changed, so each run saves a new one; restore-keys finds the newest.
    key: autometa-history-${{ github.run_id }}
- if: steps.tests.outcome == 'failure'
  run: exit 1
```

```yaml
# a pull request: read main's history, change nothing
- uses: actions/cache/restore@v4
  with:
    path: reports/history.jsonl
    key: autometa-history-none
    restore-keys: autometa-history-
- id: tests
  run: pnpm exec autometa run --standalone --format messages
  continue-on-error: true
- run: pnpm exec autometa-report reports/run.ndjson --history reports/history.jsonl
- if: steps.tests.outcome == 'failure'
  run: exit 1
```

The tests step goes on when it fails (`continue-on-error`), so the report is built for a failing run too, and the last step fails the job afterwards. On main the history is saved with `actions/cache/save` as its own step: `actions/cache` saves only when every step before it passed, which would keep the passing runs alone and hide the failures that make a scenario flaky or a failure streak.

A cache can be evicted (GitHub removes entries that have not been used for a week), and a pull request can only read the caches of its own branch and of its base branch. When the file is gone the report starts a new history, and says so: "1 run with this one". If that matters to you, keep the file in a branch or in storage you own instead (commit `history.jsonl` to a branch such as `autometa-history` after each run on main, and check it out before the report is built). It is a text file of about 30 bytes for each scenario in each run (the 48-scenario cafe suite is 1.3 KB a run), and git keeps it well.

- **The History tab.** The runs as thin columns, oldest to newest (the height is the pass rate; a run with a CI link opens it). Under them, a row for each scenario of this run: its status now, its name, a strip of one cell for each run, how many times it **flipped** between pass and fail, how many times it **failed**, and its average time. The default order puts what fails now first, then the flakiest; the sort box also offers most flaky, failing longest, slowest, and name. *Flaky only* and a name filter narrow the list.
- **A hero trend.** In a run with problems, a small line of the pass rate over the runs sits beside the hero. It opens **Trends** under *About this run*: the pass rate over the runs, and the failed scenarios with the duration, as two charts. In a run where everything passed there is no line, only a quiet note if some scenarios that passed are flaky.
- **Notes.** A failing scenario that passed in the run before is marked *new since last run* in *Needs attention*. One that has been failing for more than one run says *failing for 3 runs* on hover, and in its callout, with its strip of statuses and when it last passed.
- **The flaky mark.** A scenario is **flaky** when it flipped between pass and fail twice or more in the history. A run in which it failed an attempt and then passed counts as a fail and a pass (two flips). The mark is drawn in the tree and on the scenario, and passed scenarios that are flaky are listed under *Flaky lately* at the end of *Needs attention*.
- **One run.** With a history of one run the tab and the Trends row say so, and draw nothing: a chart of one point is not a trend.

**The report compares with the runs before it.** What the History tab and the notes use is the runs in the file that started before this one (the newest of them, so that with this run there are at most `--history-limit`), then this run, always last. A run that started later is not shown, and this run is never the one that is cut. So rebuilding the report of an older run, or of one that finished after a newer one (overlapping CI runs), still says "failing for 3 runs" about *that* run. The file itself keeps the newest runs by their start, whatever the order the builds ran in.

A scenario that was not in a run (the suite was filtered, or the scenario is new) is a gap in its strip, and is not a pass or a failure. A scenario that was pending or skipped does not count as a run for flips or failures.

### What a history file holds

A line looks like this (broken up to read; the file has it on one line):

```json
{
  "version": 1,
  "id": "62cf16c4-fd82-4d4d-8e12-c24398fc7377",
  "at": 1797179203333,
  "label": "7b5848c",
  "branch": "main",
  "url": "https://ci.example.com/runs/412",
  "environment": "ci",
  "durationMs": 222,
  "totals": { "passed": 47, "pending": 1 },
  "coverage": { "library": [37, 68] },
  "scenarios": {
    "452d73cb494c2d": ["p", 7],
    "8d7b71b7105566": ["f", 36],
    "7f1c0a9be3d210.1059bcad": ["p", 41, 2]
  }
}
```

| Field | Meaning |
| --- | --- |
| `version` | `1`. A line of another version is [AM3408](./error-codes.md#am3408); a reader ignores a field it does not know. |
| `id`, `at` | The run's id (`testRunStarted.id`) and its start, in epoch milliseconds. Points are ordered by `at`; a point with the same `id` and `at` replaces the one already there. |
| `label`, `branch`, `url` | From the run's CI details when it has them: the first seven characters of the revision (else the build number), the branch, and the link to the CI run. |
| `environment` | Optional. The [environment](#a-history-and-environments) the run used. Absent when its stream records none, and in a line written before the history kept it. |
| `durationMs`, `totals` | The run's duration, and the scenarios of each status (a status with none is left out). |
| `coverage` | Optional. For each coverage document the report was built with, under its label (the spec's name, with its file when two share a name, and with the last folder or folders of its path when two files of one name share a basename too: `library (run-a/library.coverage.json)`): `[called, total]`, the operations called over the operations of the areas the run touched (a small spec's whole figure). It is what the [Coverage tab](#a-large-spec) draws its trend from. A line without it still reads; a point without a figure for a spec is left out of that spec's line. |
| `scenarios` | One entry for each scenario that finished, under its key: `[status, durationMs]`, or `[status, durationMs, attempts]` when it ran more than once. The status is one letter: `p` passed, `f` failed, `n` pending, `s` skipped, `i` inconclusive, `j` judge-error, `b` budget-exceeded, `h` held by quarantine. A report older than the `h` letter does not read a line that has one ([AM3408](./error-codes.md#am3408)). |

There is no scenario name, step text, tag, file path or error message in it, only keys and numbers (and, with coverage, the spec names you gave). A history is written only from the run after it was redacted (see [What is in the stream](#what-is-in-the-stream-and-what-the-report-infers)), and the report masks secret-shaped values in the file again as it reads it, so a secret cannot get into it, and cannot get back into a report from it.

### How a scenario is told from one run to the next

The key of a scenario is made so that the same scenario has the same key in every run, and a different one has a different key:

- It is a hash of **the feature file and the scenario's name**: the first 14 hex digits of the SHA-1 of `<feature file>#<name>`, with the file as the Messages stream has it (relative to the project root, with forward slashes). For an outline, the name is the outline's.
- When **another scenario of the feature has the same name**, the name of the scenario's `Rule:` joins the key: the SHA-1 is of `<feature file>#<rule name>`, a line break, then `<name>`. This is when a [quarantine entry](./quarantine.md#which-scenario-an-entry-names) needs `rule`, and every scenario of the feature counts, whether the run selected it or not. A scenario outside every `Rule:` has no rule to add, so its key is the one without it.
- An **Examples row** adds a dot and a hash of the row's cells: 8 hex digits of the SHA-1 of the sorted `name=value` pairs joined with `&`. A row is told by what is in it, not by where it is, so rows can be added, removed or reordered without moving the history of the others.
- A tag **`@id:<value>`** replaces the file and the name: `@id:orders-pay` is the same scenario in any file and under any name, so a scenario can be renamed or moved to another file and keep its history. Each value belongs to one scenario: the same value on two is an error ([AM2115](./error-codes.md#am2115)).
- Two scenarios that still have the same key (the same file, `Rule:` and name, and the same row) take `~2`, `~3` after the first, in the order they are in the file. Nothing tells them apart, so moving one swaps their histories: `autometa verify` warns about them ([AM2114](./error-codes.md#am2114)).

It does **not** depend on the line the scenario is on, on its steps, on its tags (other than `@id:`), or on any id in the Messages stream, which differ from run to run and between the shards of one run. Move a scenario within its file, edit its steps, or run the suite in shards, and its history carries on. One exception: a scenario whose name another scenario of the feature shares is keyed by its `Rule:` as well.

Take this feature:

```gherkin title="features/pay.feature"
Feature: Pay

  Scenario: Refund
    Given a paid order

  Rule: Cards
    Scenario: Pay
      Given a card

  Rule: Vouchers
    Scenario: Pay
      Given a voucher
```

| Scenario | What its key is made of |
| --- | --- |
| `Refund` | `features/pay.feature#Refund` |
| `Pay` under `Cards` | `features/pay.feature#Cards`, a line break, `Pay` |
| `Pay` under `Vouchers` | `features/pay.feature#Vouchers`, a line break, `Pay` |

Swapping the two Rules changes no key. Adding a second `Refund` under a Rule changes the key of the new one only, because the first is in no Rule. Renaming a `Rule:`, or adding the first namesake of a scenario that is in a `Rule:`, starts that scenario's history again; tag it `@id:` to keep it through either.

**A history written by an earlier release** is read as it is, and every key whose name is unique in its feature is unchanged. Scenarios in a `Rule:` that shared a name were keyed `<key>` and `<key>~2` by their order, and they take new keys: the old points are left in the file and are given to neither, because the order does not say for certain which was which. A scenario outside every `Rule:` keeps its key and its history.

**A rename starts a new history.** Rename the scenario, move its file, or change the values or the column names of an Examples row, and it is a new scenario with no past (use `@id:` to keep it). The old key stays in the file, ages out with the limit, and is left out of the report, which only shows the scenarios of the run it was built from.

The report makes one point from the files it is given. If the suite is cut into shards and you give it only one shard's file, the point holds only that shard's scenarios, and the others are gaps in their strips. Give it [every shard's file](#one-report-from-several-shards) when you want the history to be of the whole suite.

## Panels

A **panel** adds a tab to the report. It is a small module of your own that reads the run (the already-redacted model the report itself shows) and draws what it wants: who owns what, a link to your issue tracker's view of the failures, a table from a tag convention of yours. A panel can be a tab of the report's header, of a group or module page, of a feature page, or of a scenario page. The report's own Coverage tab is registered through the same API, so what it needs, a panel can have.

The report stays **one file**. The panels named in the config are bundled when the report is built, and embedded; opening the report fetches nothing and needs no file beside it.

### Add a panel

Name the module in the config, relative to the config's folder:

```ts
// autometa.config.ts
import { defineConfig } from "@autometa/autometa";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps/root.steps.ts"] },
    reporting: { report: { panels: ["report/owners.panel.ts"] } },
  },
});
```

```bash
pnpm exec autometa-report reports/run.ndjson --project reports/project.json
```

`autometa-report` reads `reporting.report.panels` under the profile that applies (`-e`); an environment that lists panels gives the whole list. `--panel <file...>` names panels on the command line instead (relative to the working folder), and `panels` does the same for `buildReport`. A module can be `.js`, `.mjs`, `.ts`, `.tsx` or `.jsx`; it is built with esbuild together with whatever it imports (a helper, a JSON file), for a browser, so it cannot import Node's modules.

### The panel API

A panel module's default export is an object with the API version it was written for, and a `register` function that is handed the API:

```ts
// report/owners.panel.ts
import type { PanelModule, Scenario } from "@autometa/report";

const notPassing = (scenario: Scenario): boolean =>
  scenario.done && scenario.status !== "passed" && scenario.status !== "skipped";

const panel: PanelModule = {
  apiVersion: 1,
  register(api) {
    const { h } = api; // createElement
    api.registerPanel({
      id: "owners",
      level: "run", // "run", "node", "feature" or "scenario"
      title: "Owners",
      // Shown only when this is true. Left out, the panel is always shown.
      when: (context) => context.scenarios.length > 0,
      // A small figure beside the title.
      badge: (context) => new Set(context.scenarios.map((s) => s.labels.owner)).size,
      render: (context) =>
        h(
          "ul",
          null,
          [...new Set(context.scenarios.map((s) => s.labels.owner ?? "nobody"))].map((owner) => {
            const theirs = context.scenarios.filter((s) => (s.labels.owner ?? "nobody") === owner);
            return h("li", { key: owner }, `${owner}: ${theirs.length} scenarios, ${theirs.filter(notPassing).length} not passing`);
          })
        ),
    });
  },
};

export default panel;
```

![The Owners panel of the example project, at the top of the report: each owner, their scenarios, and the ones that are not passing as links.](/img/report-panel-owners.png)

That is a complete panel. The example project `examples/modules-examples` in the Autometa repository has a larger one, `report/owners.panel.ts`, that reads the `@owner:` tags, with a table and links to the scenarios that are not passing, on the run and on every group and module page; its test builds it into a report.

**`registerPanel({ id, level, title, when, badge, render, order })`**

| Field | Meaning |
| --- | --- |
| `id` | Unique among the panels of its level. A panel registered again under the same `id` and `level` replaces the first. A run-level panel's address is `#/x/<id>`. |
| `level` | `run` is a tab of the report's header. `node` is a tab of a group or module page, `feature` of a feature page, `scenario` of a scenario page; each follows the page's own tabs (Summary, or Steps and Details). |
| `title` | The tab's name. |
| `when(context)` | The tab is shown only when it returns true. If it throws, the tab is shown, with the error card below. |
| `badge(context)` | A short figure after the title. If it throws, there is no badge. |
| `render(context)` | The body: text, numbers, elements made with `api.h`, or lists of them. It runs as part of a component, so `api.hooks` can be used in it. |
| `order` | Where the tab sits among the panels of its level: lower first, default 100, then in the order registered. |

**The context** every one of those functions is given is read-only data. Do not change it.

| Field | Holds |
| --- | --- |
| `run` | The run: scenarios, features, steps, attachments, the project's `nodes` when the report has them. This is the model the report draws, after redaction: a value the report masks is masked here too. |
| `scenarios` | The scenarios the panel is about: the whole run's, those under the group or module, the feature's, or the one scenario. |
| `node` | At `node` level, the group or module (`id`, `kind`, `name`, `parent`, `dir`, `owner`). |
| `feature` | At `feature` and `scenario` level, the feature. |
| `scenario` | At `scenario` level, the scenario. |
| `history`, `coverage`, `config` | The history points, the coverage documents and the title and link templates the report was built with. |
| `navigate(hash)` | Go to a place: `navigate("#/s/<scenario key>")`. A link (`h("a", { href: "#/s/..." })`) does the same. |

**`api.h` and `api.hooks`** are what the report draws with. `h(type, props, ...children)` makes an element (`h("p", { class: "note" }, "text")`), and a function of props is a component. `api.hooks` has `useState`, `useMemo`, `useEffect`, `useRef` and `useCallback`, for a panel that keeps state (a sort order, an open row). They are called in the same order on every render, as in any component. The report's own classes (`t` for a table, `note`, `muted`, `mono`) are available; a panel that wants its own look adds a `style` attribute or a `<style>` element.

**`registerExchangeNote(note)`** adds a line under one HTTP exchange in a scenario's steps: `note(attachmentId, exchange)` is given the exchange record as the run holds it (`method`, `status`, `operationId`, and the rest of what [`application/vnd.autometa.http-exchange+json`](./messages.md#attachments) carries), and returns what to show, or `null` for an exchange it has nothing to say about.

```ts
api.registerExchangeNote((id, exchange) =>
  exchange.operationId === undefined ? api.h("span", null, "not in the spec") : null
);
```

### The API version

`apiVersion` is the version of this API the module was written for. This report offers version **1**. A module that declares another version, none, or no `register` function is refused with a message that says why ([AM3411](./error-codes.md#am3411)): when the report is built, if the module can be loaded without a browser, else when the report opens, where a quiet strip under the header names the module and the panel is not added. The API is versioned so a panel written for this one is never run by a report that changed what it means.

### A panel that fails

A panel that throws while it draws shows a quiet card in its own tab and nothing else changes: the other tabs, the tree and the overview are as they were. The card is [AM3412](./error-codes.md#am3412). One line says which panel, which module registered it, and what it was drawn for (the run, a group or module, a feature, or a scenario), and under it is the message the panel threw, with the stack behind a *Stack* disclosure. The same goes for a `when` that throws, and for a note under an exchange. The error is also written to the browser's console, with its stack. A module that fails while it registers adds the panels it had registered before it failed, and a strip under the header names it ([AM3410](./error-codes.md#am3410), or [AM3411](./error-codes.md#am3411) when it is refused). A panel that throws from a click handler or a timer, outside a render, is not caught by the report: handle it in the panel.

### What a panel is given

A panel is given the redacted model: the run is read with secret-shaped values masked, and so are the coverage documents, before anything is embedded. A panel's own source is embedded as you wrote it. It runs in the reader's browser with the page's full power, as any script in an HTML file does, so a panel is code you review like any other code in the project. Build the report only from panels you trust.

## What the report shows

**The overview** answers one question: does anything need attention? A run where nothing fails says so in one line, and stops there. A run with problems lists them under *Needs attention*, by cause (many scenarios failing for one reason are one row), by feature, or by group. A feature that failed before its scenarios ran (such as [AM2506](./error-codes.md#am2506)) is listed there as well, so a run that did not run never looks green. *About this run* holds the environment, the slowest scenarios and the step totals, collapsed. Its *Autometa* line names the release the run used (the project's installed `@autometa/autometa`) and the CLI beside it, as *autometa 1.0.0, cli 1.0.1*: [the run record](./messages.md#the-run-record) carries the second. A project that installs the CLI alone shows the CLI's version once.

**The tree** has the groups and modules (with `--project`; each has [a page of its own](#groups-and-modules)), the features, their Rules, outlines with their Examples and rows, and the scenarios. It starts with what did not pass; *Show all* lists everything. Search, status, tag and group or module filters narrow it (see [Filters on the Features tab](#filters-on-the-features-tab)), and the arrow keys move through it.

**On a phone** (a window 760 px wide or less), the overview stacks: the pass-rate ring, then the headline, then the trend. A row under *Needs attention* gives its name the full width, with the count and the bar under it. The tree leaves out each feature's tags and its small bar and keeps the counts, so a name stays readable. The *Features* tab is one column: tap a scenario (or a group, module or feature, for its page) to open it in place of the tree, and *Back to features*, or the browser's back gesture, returns to the tree where you left it; the chevron opens and closes a folder without leaving the list. With a keyboard there, the arrows move a highlight, Enter opens the row's page, and Space, → and ← open and close folders. The header's tabs scroll sideways, with the current one kept in view.

**A scenario** is shown as Gherkin: the Background (a feature's or a Rule's) and the steps with their keywords, parameters, data tables and doc strings, then the hooks that ran before and after. A failed step shows its error, the stack trace, and where its step definition is. Attachments sit under the step that made them, and an HTTP exchange is shown as a request line (method, route, status, duration) that opens to its record and the transcript Autometa attached after it. What a step or hook attached is a line under it that opens; a log entry is titled **Log**, or **Console** for what was written to the console, with its level when it is not info (`Console · warn`), and its media type shows on hover.

An attachment with no file name is called by its type (*Log*, *Console* for console output, *Text*, *JSON*, *PNG image*), and hovering the name shows its media type.

**A step's log** is what it wrote with `log(...)` and what was captured from its console. Entries that follow one another are one row, in the order they were written. A single line under 100 characters is shown beside the name, with nothing to open:

```text
Log · the app answered 200 true: applied
```

Anything longer is one row that names its length, such as *Log · 3 lines*, closed on a step that passed and open on one that did not. A row that is all console output is called *Console*; in a row that has both, each console line is marked. An HTTP exchange or any other attachment made between two entries stays between them, so a log, an exchange and a log are three rows. Hovering an entry shows its media type, with its level. For a step that wrote this:

```ts
log("looking up the order");
console.log("GET /orders/7");
log("the order is open");
```

the row reads *Log · 3 lines* and opens to:

```text
looking up the order
[console] GET /orders/7
the order is open
```

**Assertions** of a step or hook are listed in the order they ran, directly under their count, before its log and attachments. An assertion made between two log entries does not part them. A step that passed shows only the count, *3 assertions*, which opens to the rows; a step that did not pass shows them open. A row reads as a sentence, such as *status is 201* or *total is '10.00' (got '9.5')*, with where it is written; soft failures are listed where they happened. A failed row that carries an expected and an actual value is open, with its diff under its message; one without opens on a click. *compared* opens to the value, or a table's rows, a row compared. A row says *values withheld* when its record holds no value, and *values masked* when a mask hid something in one. A table check whose record carries its compared cells draws them as a table under *compared*. [What is recorded](../api/assertions.md#what-is-recorded) says what a row can and cannot hold.

### Filters on the Features tab

The filter button beside the search box opens the filter bar: a chip for each status in the run, **Add a tag…**, and, when the report has [groups and modules](#groups-and-modules), **Any group or module**. The last two open a list with its own search box.

**Add a tag…** lists each tag not yet chosen, the most used first, with the number of scenarios that carry it. Typing keeps the tags that contain what you typed, in any case: `smo` finds `@smoke`, and `owner:` finds `@owner:loans` and `@owner:members`. A chosen tag becomes a chip in the bar; press it to remove it. With several tags chosen, a scenario with any one of them is shown.

**Any group or module** lists the project as a tree: each group, then its modules, one level in, and a module's own modules under it. A node shows its title, and its id beside it when the two differ:

```text
Any group or module
City Library      library
  Lending         library/loans
    renewals      library/loans/renewals
  members         library/members
shop
  basket          shop/basket
```

The search matches titles and ids, so `lend` and `library/lo` both find *Lending*. A match keeps the group or module it is under in the list, and the first match is the one Enter takes: for `renew`,

```text
City Library      library
  Lending         library/loans
    renewals      library/loans/renewals
```

Choosing a group or module shows its scenarios and those of everything under it. The button then says which one, by title, or by id when two share a title (`shop/orders` and `bakery/orders` are both `orders`). Open the list and choose **Any group or module** to lift the filter.

With a keyboard, Enter, Space, ↓ or ↑ on either button opens its list with the search box focused. ↓ and ↑ move, Enter chooses, and Escape closes without a change; after Enter or Escape the focus is back on the button. Tab closes the list and moves on. A screen reader hears the number of matches as you type, and what a module is under.

### The seven statuses

| Status | Mark | Fails the run |
| --- | --- | --- |
| Passed | green check | no |
| Failed | red cross | yes |
| Pending | amber clock | no |
| Skipped | dashed circle | no |
| Inconclusive | purple `?` | yes |
| Judge error | purple `!` | yes |
| Budget exceeded | purple, three quarters filled | yes |

The three purple statuses are the ones that end without a verdict: the evidence did not decide (inconclusive), the judge could not be used, or the budget ran out. They are neither green nor "failed": nothing says the product is wrong, and nothing says it is right. They share one colour and differ by shape, so they are told apart without it. The scenario page says in words why the scenario ended, with the reason it recorded.

A scenario that failed and passed on a retry is shown as passed, with a *passed on retry* mark. Flaky is told from the [history](#history-and-trends), which a single run does not have, and is drawn in the same place.
### Scenarios the tag filter left out

A scenario the run did not select (`--tags`, `test.tagFilter` or `test.exclude` left it out) is not a skipped scenario. As in the [terminal](./terminal-output.md), it is counted as *not selected* and is in no other count: not in the total, the ring, the tree, the filters or the history. The overview has one line, `2 not selected by the tag filter`, and opening it names each one with its file and line. `autometa-report` says it at the end of its line too: `7 scenarios, 7 passed, 0 failed, 12 not selected.` A scenario that [`test.skipTag`](./configuration.md) skips (`@skip` by default) was selected, so it is *Skipped*.

### Quarantined scenarios

A scenario a [quarantine](./quarantine.md) entry holds is **Held**, the word the terminal summary uses: a cyan diamond, the colour and mark of the terminal's `◇`. It failed, or ended with no verdict, and the run did not fail for it, so it is counted apart from *Failed* and from *Passed*: in the ring and its totals, the bars of groups, modules and features, the tree and its status filter, the history, and on a phone. It does not fail the run, so a run whose only failures are held reads *Run passed*, with a line under the headline that counts them.

The scenario page says it is held, shows the step that failed and its error, and has a *quarantined* mark whose tooltip gives the entry's reason, owner and date. The step itself stays red, as it is `FAILED` in the Messages stream; the step totals under *About this run* count it as held. A held scenario is still in the tree's default view, with what did not pass, so it is not lost.

A quarantined scenario that passed is *Passed*. When its entry holds nothing it has the mark *quarantine entry can go* (AM7005). In the history a held run is a failed run of that scenario when flips, failures and failure streaks are worked out: a quarantined scenario that is flaky is still flagged as flaky.

A scenario that was [run many times](../../how-to/running/repeat-runs.md) (`test.repeat`) is **one scenario**, however many repetitions it had, with a mark that says how many of them passed (*5 of 5 passed*, *3 of 20 failed*). Every repetition must pass, so one that failed makes the scenario failed even when the last one passed. The page shows the steps and the error of the first repetition that did not pass (the last one, when all passed), and the *Details* tab says so. In the history it is one point, with the attempts of every repetition. A run that was interrupted between repetitions has no verdict to give: the scenario is not passed and not finished, its mark says *1 of 3 ran*, and it is left out of the history (a failure already seen stays failed). A repetition that ended `skipped` or `pending` ends the scenario on purpose, and that is complete.

## What is in the stream, and what the report infers

The report reads these from the Messages stream as written:

- the features, Backgrounds, Rules, outlines, Examples, steps, tables and doc strings (Cucumber's own `gherkinDocument` and `pickle` messages);
- each step's and hook's status, duration and error, and where each step definition and hook is defined;
- the scenario's status when it carries one: `skipped`, `pending` and the no-verdict statuses come from a `scenario-outcome` record, with its reason, and so does the quarantine entry that held it;
- attachments, including the HTTP exchange record and its transcript;
- the runtime, operating system, CPU and CI details, from `meta`;
- the environment (profile) the run used, from the [run record](./messages.md#the-run-record).

It works out the rest:

- **Groups and modules**: from `--project`, because the stream does not carry them.
- **Run-level failures**: a hook outside any scenario that did not pass, and a feature that failed before it ran, become problems of the run.
- **Retries**: the last attempt of a scenario is the one shown.
- **Repetitions**: a scenario's test cases, one for each repetition and all with its pickle, are read as one scenario: a new repetition starts where the attempt number goes back to `0`, and the scenario's status is `failed` when any repetition failed, else the first that did not pass, else `passed` (the same rule the executor applies). The scenario-outcome record of each repetition says which it is, and how many were planned.
- **The expected and actual of a failed assertion** are drawn as a diff only when the run carries an assertion record with them. `ensure` writes one for each assertion. The diff is drawn once, in the assertion's row, with the keys of objects in one order; the step's error message and stack are shown without their own text diff, and without the `Expected:` and `Received:` lines the diff already shows. They are kept when the record says it was cut at a limit (`lossy`), since its two values may read the same where the real ones differ, and two sides that read the same are not drawn as a diff. Only a record of the failure the step ended with takes anything out of its error: after a caught assertion, a different error is shown as it was thrown. A `Matcher: check` line in a message names the record's matcher instead, or is left out when there is none to name. A run made with an older Autometa has no records and shows the message alone, text diff included.
- **The HTTP exchange** shows what the record holds: method, route, operation, status, duration, attempts, and the names of the query and header parameters. The record carries no headers or bodies, and the only URLs it holds are those of redirect hops, which the report does not invent. The transcript attachment shows what Autometa chose to write.
- **Redirects** an exchange followed show under it as one quiet line, *2 redirects*, collapsed. It opens to the list: each hop's status and where it went, with a signed URL's signature and any query parameter a [`mask`](./configuration.md#reportingmask) names shown as `‹masked›`. An exchange that was not redirected shows nothing.
- **Shown by rule.** A value that a wider scope masks and a narrower one revealed is listed in a *Shown by rule* row of the exchange, by name and never by value, so a value that is visible on purpose is visibly on purpose.

Secret-shaped values (API keys, bearer tokens, JWTs) are masked in every line as the file is read, before anything is parsed, and masked again where they are shown.

## What comes later

A report needs only a run; a coverage document is optional. Later versions add:

- a *group by suite module* lens on the Coverage tab, showing which modules exercised which operations (the gaps stay per API area, since modules need not follow the spec);
- a live view of a run in progress;
- an export for agents, and insights across scenarios;
- `autometa run` building the report itself, instead of a second command.
