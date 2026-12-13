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
| `--accent <name>` | The accent colour: `indigo` (default), `blue`, `cyan`, `ink`, `plum`, `magenta` or `orange`. A reader can change it in the page. |
| `--source-url <url>` | A link template for step and hook locations: `{path}`, `{line}` and `{commit}`. |

A file that cannot be read or is not Messages is [AM3401](./error-codes.md#am3401), and the command exits with `2`.

### From code

```ts
import { buildReport } from "@autometa/report";

const { out, bytes, run } = await buildReport({
  messages: "reports/run.ndjson", // a path, or the envelopes themselves
  out: "reports/report.html",
  project: "reports/project.json", // optional: a path, or the object
  config: { title: "Cafe, nightly", accent: "indigo" },
});

console.log(`${run.scenarios.length} scenarios, ${run.totals.failed} failed`);
```

`buildReport` returns the absolute path written, its size, and the parsed run. `readReport` returns only the run, and `readRun(envelopes)` parses envelopes you already hold.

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

This first version needs only a run. Later versions add:

- history and trends across runs, and with them the *flaky* and *quarantined* marks;
- the OpenAPI coverage view ([openapi-coverage](./openapi-coverage.md));
- a live view of a run in progress;
- an export for agents, and insights across scenarios;
- `autometa run` building the report itself, instead of a second command.
