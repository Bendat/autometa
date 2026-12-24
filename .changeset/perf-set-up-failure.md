---
"@autometa/cli": patch
---

A `BeforeRun` or `BeforeAll` hook that throws under `autometa perf` no longer skips the tear-down: `AfterAll`, `AfterRun`
and the fixtures' cleanups of what was set up run, as in a standalone run, in the command's process and in a worker.
