---
"@autometa/report": minor
---

New package `@autometa/report`: Autometa Report, the default report for a run. `buildReport({ messages, out })` (and the `autometa-report` command) turns the Cucumber Messages file `autometa run --standalone --format messages` writes into one self-contained HTML file with no server and no network: an overview that says whether anything needs attention, the project tree, and every scenario as Gherkin (Background, Rules, outlines with their rows, tables, doc strings, hooks) with the failure, the step definition's location, and the attachments, including the HTTP exchange records. It shows all seven scenario statuses (passed, failed, pending, skipped, inconclusive, judge-error, budget-exceeded); the three that carry no verdict have their own mark and are never drawn as green or as failed. Groups and modules come from an optional project file (the output of `autometa list --json --groups --modules --features`).
