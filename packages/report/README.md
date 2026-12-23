# @autometa/report

Autometa Report: turns a [Cucumber Messages](https://github.com/cucumber/messages) run into one self-contained HTML file. Open it in a browser. No server, no network.

```bash
pnpm exec autometa run --standalone --format messages
pnpm exec autometa-report reports/run.ndjson
```

A suite that ran in shards writes a file for each. Name them all to get one report, and one history point, for the whole run:

```bash
pnpm exec autometa-report reports/shard-*.ndjson --out reports/report.html
```

The shards of one run use one environment (`-e`), which each stream records: streams of two environments are refused, so build a report for each. A history file takes a run of another environment, with a warning.

To show the project's groups and modules, pass the project listing too:

```bash
pnpm exec autometa list --json --groups --modules --features > reports/project.json
pnpm exec autometa-report reports/run.ndjson --project reports/project.json --out reports/report.html
```

To add a Coverage tab, measure the OpenAPI specs in the config against the run and pass the documents it writes:

```bash
pnpm exec autometa coverage openapi --messages reports/run.ndjson
pnpm exec autometa-report reports/run.ndjson --coverage reports/cafe.coverage.json
```

To add a History tab and trends, keep a history file between runs: one JSON line per run. Pass `--append` on the runs that belong to the history (main), and leave it out for a pull request's report, which then compares with the history and leaves it unchanged:

```bash
pnpm exec autometa-report reports/run.ndjson --history reports/history.jsonl --append   # main
pnpm exec autometa-report reports/run.ndjson --history reports/history.jsonl            # a pull request
```

Each group and module then has a page of its own, with a breadcrumb, what is not passing in it, its modules and its features.

To add tabs of your own, write a panel: a module with `{ apiVersion: 1, register(api) { api.registerPanel({ id, level, title, render }) } }`, and name it in the config (`reporting.report.panels`) or with `--panel`. It is bundled into the report file, which stays one file. The reference page has the whole API, and `examples/modules-examples/report/owners.panel.ts` is a working one.

The accent colour is chosen when the report is built: `--accent <name>`, else `reporting.report.accent` in the project's config, else indigo.

From code:

```ts
import { buildReport } from "@autometa/report";

await buildReport({
  messages: "reports/run.ndjson",
  out: "reports/report.html",
  coverage: ["reports/cafe.coverage.json"], // optional
  history: "reports/history.jsonl", // optional; with `append: true` the run is written into it
  accent: "indigo", // optional
  panels: ["report/owners.panel.ts"], // optional: panel modules, bundled into the file
});
```

The report shows an overview (does anything need attention?), the project tree, and each scenario as Gherkin with its failure, step definition locations and attachments. All seven scenario statuses are shown: passed, failed, pending, skipped, inconclusive, judge-error and budget-exceeded.

The Coverage tab shows, per spec, the operations and declared statuses seen, the operations with their statuses, the findings (a call the spec does not describe, an undeclared status, an ambiguous match) with links to their scenarios, and the gate result when the document carries one. The report only reads the documents.

The reference page has the options, what the report reads from the stream and what it infers, and what later versions add: [Autometa Report](https://bendat.github.io/autometa/docs/reference/technical/report).

## Working on the app

The report app is Preact, built by Vite into one HTML file (`dist/app/index.html`) that `buildReport` puts the run into.

```bash
pnpm --filter @autometa/report run build   # the app, then the library and the command
pnpm --filter @autometa/report run test    # builds the app first when it is out of date
```

`docs/screenshots` has screenshots of the report on real runs (`coverage-two-specs-orange-*` adds a second Coverage document written by the real `computeCoverage` over hand-made observations; `coverage-at-scale-*` is the Coverage tab for a synthetic 240-operation spec, with illustrative calls, at 1440 and 375 pixels in both themes). They are not published with the package.
