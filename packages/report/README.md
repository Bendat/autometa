# @autometa/report

Autometa Report: turns a [Cucumber Messages](https://github.com/cucumber/messages) run into one self-contained HTML file. Open it in a browser. No server, no network.

```bash
pnpm exec autometa run --standalone --format messages
pnpm exec autometa-report reports/run.ndjson
```

To show the project's groups and modules, pass the project listing too:

```bash
pnpm exec autometa list --json --groups --modules --features > reports/project.json
pnpm exec autometa-report reports/run.ndjson --project reports/project.json --out reports/report.html
```

From code:

```ts
import { buildReport } from "@autometa/report";

await buildReport({ messages: "reports/run.ndjson", out: "reports/report.html" });
```

The report shows an overview (does anything need attention?), the project tree, and each scenario as Gherkin with its failure, step definition locations and attachments. All seven scenario statuses are shown: passed, failed, pending, skipped, inconclusive, judge-error and budget-exceeded.

The reference page has the options, what the report reads from the stream and what it infers, and what later versions add: [Autometa Report](https://bendat.github.io/autometa/docs/reference/report).

## Working on the app

The report app is Preact, built by Vite into one HTML file (`dist/app/index.html`) that `buildReport` puts the run into.

```bash
pnpm --filter @autometa/report run build   # the app, then the library and the command
pnpm --filter @autometa/report run test    # builds the app first when it is out of date
```

`docs/screenshots` has screenshots of the report on real runs. They are not published with the package.
