---
sidebar_position: 14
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
Wrote reports/run.html (308 KB): 48 scenarios, 46 passed, 1 failed.
```

`--format messages` with no path writes `reports/run.ndjson`. The report goes next to the run, with `.html` in place of `.ndjson`, unless you pass `--out`.

To show the project's groups and modules (the tree the suite is organised in), save the project listing too and pass it with `--project`:

```bash
pnpm exec autometa list --json --groups --modules --features > reports/project.json
pnpm exec autometa-report reports/run.ndjson --project reports/project.json --out reports/report.html
```

A Messages stream says which feature file a scenario is in. It does not say which group or module the file belongs to, so without `--project` the report shows features only. A project file from `autometa list --json --groups --modules --features` (schema `autometa.list/v1`) or a run manifest (`autometa.project/v1`) are both accepted. Anything else is [AM3403](./error-codes.md#am3403).

### The command

```text
autometa-report <run.ndjson> [options]
```

| Option | Meaning |
| --- | --- |
| `-o, --out <file>` | Where to write the report. Default: the run's name with `.html`. The folder is created, and an existing file is replaced. |
| `-p, --project <file>` | The project listing or manifest above, to show groups and modules. |
| `--title <text>` | A title shown beside "Autometa Report" in the header. |
| `--coverage <file...>` | One or more `<spec>.coverage.json` files that `autometa coverage openapi` wrote. They give the report a [Coverage tab](#the-coverage-tab). Name the run first: every word after `--coverage`, up to the next option, is a coverage file. You can also repeat `--coverage`. |
| `--history <file>` | A [history file](#history-and-trends): one JSON line per run. The report gains a History tab and trends, and the file's runs come before this one. A file that is not there yet is an empty history. The file is only read, unless `--append` is given. |
| `--append` | Write this run into the history file. A run already in it is replaced, not repeated. Leave it out for a pull request's report, which compares with main's history and leaves it as it was. |
| `--history-limit <n>` | Keep, and show, the newest `n` runs. Default 30. |
| `--accent <name>` | The [accent colour](#the-accent): `indigo` (default), `blue`, `cyan`, `ink`, `plum`, `magenta` or `orange`. Left out, the config's `reporting.report.accent`, else indigo. |
| `-c, --config <file>` | The Autometa config to read `reporting.report.accent` from. Left out, the command looks for `autometa.config.*` from the working folder upwards (and reads `AUTOMETA_CONFIG`), and uses none if there is none. |
| `-e, --environment <name>` | The config's environment (profile), for `reporting.report.accent` under that profile. |
| `--source-url <url>` | A link template for step and hook locations: `{path}`, `{line}` and `{commit}`. |

A file that cannot be read or is not Messages is [AM3401](./error-codes.md#am3401), and the command exits with `2`. A coverage file that cannot be read or is not a coverage document is [AM3404](./error-codes.md#am3404), one of another version is [AM3405](./error-codes.md#am3405), and an accent that is not one of the seven is [AM3406](./error-codes.md#am3406). A history file that cannot be read or is not a history is [AM3407](./error-codes.md#am3407), one of another version is [AM3408](./error-codes.md#am3408), and a history limit that is not a whole number, or `--append` with no `--history`, is [AM3409](./error-codes.md#am3409).

### The accent

The report has one accent colour. It marks links, focus and the selected tab, never a status, and it is chosen when the report is built: the page has no picker. A reader can still switch between light and dark, and between comfortable and compact rows, because those are how someone likes to read, not how the report was built.

The accent comes from, in order:

1. `--accent <name>` on the command (or `accent` in `buildReport`);
2. `reporting.report.accent` in the project's `autometa.config.ts`;
3. indigo.

```ts
// autometa.config.ts
import { defineConfig } from "@autometa/config";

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
Wrote reports/run.html (187 KB): 7 scenarios, 7 passed, 0 failed.
```

Step 2 exits with `8` when the gate fails (see [OpenAPI coverage](./openapi-coverage.md)); the document is written either way, so build the report whatever the exit code was. The measures are of the Cafe spec of the example `configs/api-coverage` in the Autometa repository.

![The Coverage tab: the gate that failed, three of four operations called, the declared statuses seen, one operation never called, and the two calls the spec does not describe.](/img/report-coverage.png)

For each spec the tab shows:

- **The gate**, when the document carries one: whether it passed, what it asked for, and each reason it failed, as the command wrote them.
- **Two rings.** Operations called over the operations in the spec, and declared statuses seen over the declared statuses (a class such as `4XX` is one status; `default` is not counted, as in the command). Beside them, what the document marks not covered: operations never called, and declared statuses never seen, each with a *Show* link that opens the operation.
- **The operations**, one row each: the method and path, the exchanges and scenarios counted for it, and its statuses as small marks. A filled mark is a declared status that was seen, an outlined one is declared and not seen, and a diamond is a status that came back and the operation does not declare. A row opens to the statuses with their exchange counts (for `4XX`, the statuses that were seen), and the scenarios named behind its findings.
- **Seen, but not in the spec.** The three findings the document can hold: a call that matched no operation (with the steps that made it), a status an operation does not declare, and a match that took the tie-break between two templates. A scenario a finding names is a link to that scenario's page in the report, when the run holds it.
- **About this document** (the exchanges and scenarios counted, the spec's hash) and **Not counted**: calls recorded against another version of the spec, or by a client with no spec, which the command never mixes in.

Pass several documents (several specs, or the same spec from different runs) and each gets its own section, in the order given.

What the report cannot show, because the document does not hold it: **which scenarios called an operation.** A document counts the scenarios for an operation and names only those behind a finding. The tab says so on the row, instead of listing scenarios it does not have. When the command learns to name them, the tab will link them.

Parameters, enum values and body fields are not in version 1 of the document, so they are not in the tab either. A document of another version is [AM3405](./error-codes.md#am3405); fields a later version adds are ignored.

### From code

```ts
import { buildReport } from "@autometa/report";

const { out, bytes, run } = await buildReport({
  messages: "reports/run.ndjson", // a path, or the envelopes themselves
  out: "reports/report.html",
  project: "reports/project.json", // optional: a path, or the object
  coverage: ["reports/cafe.coverage.json"], // optional: paths of coverage documents, or the parsed documents
  history: "reports/history.jsonl", // optional: a history file; a path, read when it is there
  append: true, // optional: write this run into it (leave it out for a pull request)
  historyLimit: 30, // optional: the newest runs kept and shown
  accent: "indigo", // optional: one of REPORT_ACCENTS
  config: { title: "Cafe, nightly" },
});

console.log(`${run.scenarios.length} scenarios, ${run.totals.failed} failed`);
```

`buildReport` takes the accent as `accent`, and never reads a config: `autometa-report` is what reads `reporting.report.accent` (`readReportAccent` is exported if you want the same from code). `buildReport` returns the absolute path written, its size, and the parsed run, and with a history, the points it shows (`history`) and the file it wrote (`historyWritten`, with `append`). `readReport` returns only the run, and `readRun(envelopes)` parses envelopes you already hold.

## History and trends

A single run says what is wrong now. A history says whether it is new, whether it has been wrong for a while, and which scenarios flip between pass and fail. Give the report a history file and it gains a **History** tab, a trend beside the overview's hero, and a note on each failing scenario. Without one, none of that is there: the report never shows an empty chart.

```bash
# The run that was just made, added to the history, once per run:
pnpm exec autometa run --standalone --format messages
pnpm exec autometa-report reports/run.ndjson --history reports/history.jsonl --append
```

```text
Wrote reports/run.html (353 KB): 48 scenarios, 45 passed, 2 failed.
History: wrote reports/history.jsonl, 5 runs.
```

A history file is one JSON line per run. The first run starts the file; a file that is not there yet is an empty history. With `--append` the file is rewritten whole with this run added (to a temporary file first, then renamed, so an interrupted build does not leave half a history), and cut to the newest `--history-limit` runs. A run is in a history once: building the same report again does not add a second point, because a point with the same run id and start time replaces the one that is there.

![The History tab after five real runs of the cafe suite: a column for each run, and for each scenario the statuses it had, how often it flipped, how often it failed, and its average time. Two scenarios that fail now are first.](/img/report-history.png)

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

The report only needs the file to be there on the next run. How you keep it is up to your CI. One option, for GitHub Actions, is its cache: main restores the newest history and saves a new one after each run, failing or not, and a pull request restores main's and saves nothing.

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

### What the report shows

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
  "durationMs": 222,
  "totals": { "passed": 47, "pending": 1 },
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
| `durationMs`, `totals` | The run's duration, and the scenarios of each status (a status with none is left out). |
| `scenarios` | One entry for each scenario that finished, under its key: `[status, durationMs]`, or `[status, durationMs, attempts]` when it ran more than once. The status is one letter: `p` passed, `f` failed, `n` pending, `s` skipped, `i` inconclusive, `j` judge-error, `b` budget-exceeded. |

There is no scenario name, step text, tag, file path or error message in it, only keys and numbers. A history is written only from the run after it was redacted (see [What is in the stream](#what-is-in-the-stream-and-what-the-report-infers)), and the report masks secret-shaped values in the file again as it reads it, so a secret cannot get into it, and cannot get back into a report from it.

### How a scenario is told from one run to the next

The key of a scenario is made so that the same scenario has the same key in every run, and a different one has a different key:

- It is a hash of **the feature file and the scenario's name**: the first 14 hex digits of the SHA-1 of `<feature file>#<name>`, with the file as the Messages stream has it (relative to the project root, with forward slashes). For an outline, the name is the outline's.
- An **Examples row** adds a dot and a hash of the row's cells: 8 hex digits of the SHA-1 of the sorted `name=value` pairs joined with `&`. A row is told by what is in it, not by where it is, so rows can be added, removed or reordered without moving the history of the others.
- A tag **`@id:<value>`** replaces the file and the name: `@id:orders-pay` is the same scenario in any file and under any name, so a scenario can be renamed or moved to another file and keep its history.
- Two scenarios in one file with the same name (and the same row) take `~2`, `~3` after the first, in the order they are in the file.

It does **not** depend on the line the scenario is on, on its steps, on its tags (other than `@id:`), or on any id in the Messages stream, which differ from run to run and between the shards of one run. Move a scenario within its file, edit its steps, or run the suite in shards, and its history carries on.

**A rename starts a new history.** Rename the scenario, move its file, or change the values or the column names of an Examples row, and it is a new scenario with no past (use `@id:` to keep it). The old key stays in the file, ages out with the limit, and is left out of the report, which only shows the scenarios of the run it was built from.

The report makes one point from the one Messages file it is given. If the suite is cut into shards and a file holds only one shard's scenarios, the point holds only those, and the others are gaps in their strips. Give it a file that holds the whole run when you want the history to be of the whole suite.

## What the report shows

**The overview** answers one question: does anything need attention? A run where nothing fails says so in one line, and stops there. A run with problems lists them under *Needs attention*, by cause (many scenarios failing for one reason are one row), by feature, or by group. A feature that failed before its scenarios ran (such as [AM2506](./error-codes.md#am2506)) is listed there as well, so a run that did not run never looks green. *About this run* holds the environment, the slowest scenarios and the step totals, collapsed.

**The tree** has the groups and modules (with `--project`), the features, their Rules, outlines with their Examples and rows, and the scenarios. It starts with what did not pass; *Show all* lists everything. Search, status and tag filters narrow it, and the arrow keys move through it.

**A scenario** is shown as Gherkin: the Background (a feature's or a Rule's) and the steps with their keywords, parameters, data tables and doc strings, then the hooks that ran before and after. A failed step shows its error, the stack trace, and where its step definition is. Attachments sit under the step that made them, and an HTTP exchange is shown as a request line (method, route, status, duration) that opens to its record and the transcript Autometa attached after it.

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

A scenario that failed and passed on a retry is shown as passed, with a *passed on retry* mark. Flaky is told from the [history](#history-and-trends), which a single run does not have, and is drawn in the same place. Quarantined scenarios arrive with a later slice.

A scenario that was [run many times](../getting-started/repeat-runs.md) (`test.repeat`) is **one scenario**, however many repetitions it had, with a mark that says how many of them passed (*5 of 5 passed*, *3 of 20 failed*). Every repetition must pass, so one that failed makes the scenario failed even when the last one passed. The page shows the steps and the error of the first repetition that did not pass (the last one, when all passed), and the *Details* tab says so. In the history it is one point, with the attempts of every repetition. A run that was interrupted between repetitions has no verdict to give: the scenario is not passed and not finished, its mark says *1 of 3 ran*, and it is left out of the history (a failure already seen stays failed). A repetition that ended `skipped` or `pending` ends the scenario on purpose, and that is complete.

## What is in the stream, and what the report infers

The report reads these from the Messages stream as written:

- the features, Backgrounds, Rules, outlines, Examples, steps, tables and doc strings (Cucumber's own `gherkinDocument` and `pickle` messages);
- each step's and hook's status, duration and error, and where each step definition and hook is defined;
- the scenario's status when it carries one: `skipped`, `pending` and the no-verdict statuses come from a `scenario-outcome` record, with its reason;
- attachments, including the HTTP exchange record and its transcript;
- the run's environment, from `meta`.

It works out the rest:

- **Groups and modules**: from `--project`, because the stream does not carry them.
- **Run-level failures**: a hook outside any scenario that did not pass, and a feature that failed before it ran, become problems of the run.
- **Retries**: the last attempt of a scenario is the one shown.
- **Repetitions**: a scenario's test cases, one for each repetition and all with its pickle, are read as one scenario: a new repetition starts where the attempt number goes back to `0`, and the scenario's status is `failed` when any repetition failed, else the first that did not pass, else `passed` (the same rule the executor applies). The scenario-outcome record of each repetition says which it is, and how many were planned.
- **The expected and actual of a failed assertion** are drawn as a diff only when the run carries an assertion record with them. Autometa does not write that record yet, so today a failed step shows its error message, which is the assertion's own text.
- **The HTTP exchange** shows what the record holds: method, route, operation, status, duration, attempts, and the names of the query and header parameters. The record does not carry URLs, headers or bodies, and the report does not invent them. The transcript attachment shows what Autometa chose to write.

Secret-shaped values (API keys, bearer tokens, JWTs) are masked in every line as the file is read, before anything is parsed, and masked again where they are shown.

## What comes later

A report needs only a run; a coverage document is optional. Later versions add:

- the *quarantined* mark, and the coverage trend;
- a live view of a run in progress;
- an export for agents, and insights across scenarios;
- `autometa run` building the report itself, instead of a second command.
