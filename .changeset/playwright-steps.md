---
"@autometa/executor": minor
"@autometa/playwright-executor": major
"@autometa/playwright-loader": major
---

Under Playwright a scenario is a tree of steps, not one opaque test. The executor's runtime gains two optional members, `step(host, body)` and `skippedStep(host)`, and runs each Gherkin step (with its `BeforeStep` and `AfterStep` hooks), each hook of any kind and each retry after the first inside them; a runtime without them runs as before. The Playwright runtime shows a step as a `test.step` located at its line in the feature, a hook as a `test.step` at its source, and a step that did not run as a skipped one, so the HTML report and the trace viewer show the Gherkin. A step that ends the scenario pending is skipped, not failed. A user attachment is filed under its step, a step's `log` entries are one `log` attachment, and the scenario's view travels with the test as an attachment named `_autometa-scenario`, which Playwright's own reports leave out.

Breaking: `@autometa/playwright-executor` and `@autometa/playwright-loader` need `@playwright/test` `^1.51.0` (was `^1.40.0`), for `location` on `test.step`, `test.step.skip` and the step's own `skip`.
