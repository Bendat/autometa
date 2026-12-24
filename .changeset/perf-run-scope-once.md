---
"@autometa/cli": patch
"@autometa/messages": patch
"@autometa/suite-tree": patch
---

`autometa perf` with workers builds a `run` fixture once for the whole load and runs `BeforeRun` and `AfterRun` once, in
the command's process, as `autometa run --standalone --workers` does. Before, the command's process and each worker built
and ran their own. A `run` fixture or `AfterRun` hook that fails to tear down is listed once, with a count of 1.

A hook in the load-summary record's `teardownFailures` also says its kind, as `hook`.

Load workers speak protocol 7.
