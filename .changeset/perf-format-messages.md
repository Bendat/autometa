---
"@autometa/cli": patch
---

`autometa perf --format messages[:path]` writes the load's Messages stream (default `reports/run.ndjson`, relative
to the project): the head and the run record as any run writes them, the warm-up iteration of each scenario as the
stream's test cases with their ordinary results, the load-summary record as an attachment of the test run, then
`testRunFinished`, `success: false` when a threshold failed or the load was stopped. The load's iterations are
never test cases.
