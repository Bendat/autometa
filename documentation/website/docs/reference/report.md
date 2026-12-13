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
| `--accent <name>` | The [accent colour](#the-accent): `indigo` (default), `blue`, `cyan`, `ink`, `plum`, `magenta` or `orange`. Left out, the config's `reporting.report.accent`, else indigo. |
| `-c, --config <file>` | The Autometa config to read `reporting.report.accent` from. Left out, the command looks for `autometa.config.*` from the working folder upwards (and reads `AUTOMETA_CONFIG`), and uses none if there is none. |
| `-e, --environment <name>` | The config's environment (profile), for `reporting.report.accent` under that profile. |
| `--source-url <url>` | A link template for step and hook locations: `{path}`, `{line}` and `{commit}`. |

A file that cannot be read or is not Messages is [AM3401](./error-codes.md#am3401), and the command exits with `2`. A coverage file that cannot be read or is not a coverage document is [AM3404](./error-codes.md#am3404), one of another version is [AM3405](./error-codes.md#am3405), and an accent that is not one of the seven is [AM3406](./error-codes.md#am3406).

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
  accent: "indigo", // optional: one of REPORT_ACCENTS
  config: { title: "Cafe, nightly" },
});

console.log(`${run.scenarios.length} scenarios, ${run.totals.failed} failed`);
```

`buildReport` takes the accent as `accent`, and never reads a config: `autometa-report` is what reads `reporting.report.accent` (`readReportAccent` is exported if you want the same from code). `buildReport` returns the absolute path written, its size, and the parsed run. `readReport` returns only the run, and `readRun(envelopes)` parses envelopes you already hold.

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

A scenario that failed and passed on a retry is shown as passed, with a *passed on retry* mark. Flaky and quarantined scenarios need history, which a single run does not have. They arrive with a later slice, in the place the retry mark already uses.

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
- **The expected and actual of a failed assertion** are drawn as a diff only when the run carries an assertion record with them. Autometa does not write that record yet, so today a failed step shows its error message, which is the assertion's own text.
- **The HTTP exchange** shows what the record holds: method, route, operation, status, duration, attempts, and the names of the query and header parameters. The record does not carry URLs, headers or bodies, and the report does not invent them. The transcript attachment shows what Autometa chose to write.

Secret-shaped values (API keys, bearer tokens, JWTs) are masked in every line as the file is read, before anything is parsed, and masked again where they are shown.

## What comes later

A report needs only a run; a coverage document is optional. Later versions add:

- history and trends across runs, and with them the *flaky* and *quarantined* marks, and the coverage trend;
- a live view of a run in progress;
- an export for agents, and insights across scenarios;
- `autometa run` building the report itself, instead of a second command.
