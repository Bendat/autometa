---
"@autometa/cli": patch
"@autometa/suite-tree": patch
"@autometa/messages": patch
---

A standalone run now takes a promise nobody awaited that rejects, and an error thrown in a callback, instead of ending
with a raw stack after a passing summary. It fails the run with the new `AM5003`, which says what was rejected or
thrown, where, and which scenario was running when it surfaced. The summary line counts them (`Errors: 1`), the Messages
stream ends with `success: false`, and it works with `--workers` too. `RuntimeSummary` gains `lateFailures`.

A `BeforeRun` hook that throws is written once, under its name, and each scenario it reaches says which hook stopped it,
in the same words with and without `--workers`; before, one process printed the whole error under every scenario.
`createScenarioViews` takes `reportBeforeRun` for that. A `BeforeAll` hook that throws is named in each scenario it
fails, in the report and in the Messages stream. A value either hook throws that is not an `Error`, such as a string,
now fails the scenarios as what it says.
