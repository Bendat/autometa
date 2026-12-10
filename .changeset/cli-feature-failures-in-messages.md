---
"@autometa/cli": minor
---

`autometa run --standalone --format messages` now writes a feature that fails before any scenario runs (a feature that cannot be placed, `AM2108`, or one with no suite tree to run on, `AM2506`) to `run.ndjson`. It is a failed `BEFORE_TEST_RUN` hook after `testRunStarted` (`testRunHookStarted`, then a `FAILED` `testRunHookFinished` with the exception) plus an `application/vnd.autometa.feature-failure+json` attachment with the code, the feature and the node, so Cucumber's HTML, pretty and JUnit formatters show it. Before, only the console report and the exit code showed it. The console report and the exit code are unchanged, and no test case is invented for the feature.
