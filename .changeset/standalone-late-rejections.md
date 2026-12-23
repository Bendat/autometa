---
"@autometa/cli": patch
"@autometa/suite-tree": patch
"@autometa/messages": patch
"@autometa/executor": patch
"@autometa/project": patch
---

A standalone run now takes a promise nobody awaited that rejects, and an error thrown in a callback, instead of ending
with a raw stack after a passing summary. It fails the run with the new `AM5003`, which says what was rejected or
thrown, where, and which scenario was running when it surfaced. The summary line counts them (`Errors: 1`), the Messages
stream ends with `success: false`, and it works with `--workers` too. `RuntimeSummary` gains `lateFailures`.

A `BeforeRun` hook that throws is written once, under its name, and each scenario it reaches says which hook stopped it;
before, one process printed the whole error under every scenario. A run in one process now goes the way a run with workers
does, so the report and the Messages stream are the same whatever the worker count: every `BeforeRun` runs before the
first feature, and `BeforeRun` and `AfterRun` each raise their hook events once, not once for each feature. A
`BeforeAll` hook that throws is named in each scenario it fails. A value either hook throws that is not an `Error`, such
as a string, now fails the scenarios as what it says.

`behaviour/standalone-run-data`, of `standaloneConformanceProjects`, also has a `BeforeRun` hook that fails.
