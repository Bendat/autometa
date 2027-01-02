---
"@autometa/messages": minor
"@autometa/cli": patch
---

Performance mode: a load's tear-down is bounded by its grace, after a stop, a failure or the end of its schedule. A
tear-down still running when the grace runs out is a teardown failure of kind `timeout` in the load-summary record,
with its `graceMs` and, when it is known, the fixture or hook it was still in, and the load goes on to its summary.
